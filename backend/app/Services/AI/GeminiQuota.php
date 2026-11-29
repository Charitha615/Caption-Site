<?php

namespace App\Services\AI;

use App\Models\User;
use App\Services\Usage\UsageService;
use App\Support\AppLog;
use Illuminate\Http\Client\Events\ResponseReceived;
use Illuminate\Http\Client\RequestException;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;

/**
 * Google's own view of a Gemini key's quota.
 *
 * - Every generation call to Gemini (retries and fallback models included — Google counts each one)
 *   is counted per key and model, per Google's day (midnight Pacific time).
 * - A 429 whose quota id ends in "-FreeTier" proves the key is on Google's free tier; the user who
 *   saved that key is marked `free` (their limits then fit the free tier, see UsageService).
 *
 * Keys are only ever handled as sha256 hashes here; they are never logged or stored in the cache.
 */
class GeminiQuota
{
    /** Google resets free-tier daily quotas at midnight Pacific time. */
    public const GOOGLE_TIMEZONE = 'America/Los_Angeles';

    public static function hashKey(string $apiKey): string
    {
        return hash('sha256', $apiKey);
    }

    /** Start of Google's current quota day, in the app's timezone. */
    public static function googleDayStart(): Carbon
    {
        return Carbon::now(self::GOOGLE_TIMEZONE)->startOfDay()->setTimezone(config('app.timezone'));
    }

    public static function googleDayEnd(): Carbon
    {
        return self::googleDayStart()->addDay();
    }

    /**
     * The quota ids Google names in a 429 (e.g. "GenerateRequestsPerDayPerProjectPerModel-FreeTier").
     *
     * @return list<string>
     */
    public static function quotaIds(Response $response): array
    {
        $ids = [];
        foreach ((array) $response->json('error.details', []) as $detail) {
            foreach ((array) ($detail['violations'] ?? []) as $violation) {
                $ids[] = (string) ($violation['quotaId'] ?? '').' '.(string) ($violation['quotaMetric'] ?? '');
            }
        }

        return array_values(array_filter(array_map('trim', $ids)));
    }

    /** The 429 came from a free-tier quota (the key's project has no billing). */
    public static function isFreeTier(Response $response): bool
    {
        if ($response->status() !== 429) {
            return false;
        }
        foreach (self::quotaIds($response) as $id) {
            if (stripos($id, 'FreeTier') !== false || stripos($id, 'free_tier') !== false) {
                return true;
            }
        }

        return stripos((string) $response->json('error.message'), 'free_tier') !== false;
    }

    /** The 429 is a used-up daily quota: retrying today only burns more calls. */
    public static function isDailyLimit(Response $response): bool
    {
        if ($response->status() !== 429) {
            return false;
        }
        foreach (self::quotaIds($response) as $id) {
            if (stripos($id, 'PerDay') !== false) {
                return true;
            }
        }

        return (bool) preg_match('/per day|daily|PerDay/i', (string) $response->json('error.message'));
    }

    /**
     * Retry condition for Gemini calls: busy or short-term limits are worth retrying; a used-up
     * daily quota is not.
     *
     * @param  list<int>  $statuses
     */
    public static function shouldRetry(\Throwable $e, array $statuses = [429, 500, 503]): bool
    {
        return $e instanceof RequestException
            && in_array($e->response->status(), $statuses, true)
            && ! self::isDailyLimit($e->response);
    }

    /** Gemini calls made today (Google's day) with this key, for one model or all of them. */
    public static function callsToday(string $apiKey, ?string $model = null): int
    {
        return (int) Cache::get(self::counterKey(self::hashKey($apiKey), $model), 0);
    }

    /** Listener for every HTTP response the app receives. */
    public static function onResponse(ResponseReceived $event): void
    {
        $url = $event->request->url();
        if (! self::isGenerationCall($event->request->method(), $url)) {
            return;
        }
        $key = $event->request->header('x-goog-api-key')[0] ?? null;
        if (! is_string($key) || $key === '') {
            return;
        }
        $hash = self::hashKey($key);
        $model = self::modelOf($url, fn () => $event->request->data());

        $ttl = self::googleDayEnd();
        foreach ([null, $model] as $counted) {
            $counter = self::counterKey($hash, $counted);
            Cache::add($counter, 0, $ttl);
            Cache::increment($counter);
        }

        if (self::isFreeTier($event->response)) {
            self::markFree($hash, $model);
        }
    }

    /** Marks the user(s) who saved this key as being on Google's free tier. */
    private static function markFree(string $hash, ?string $model): void
    {
        $users = User::query()->where('gemini_key_hash', $hash)
            ->where(fn ($q) => $q->whereNull('gemini_key_tier')->orWhere('gemini_key_tier', '!=', User::AI_KEY_TIER_FREE))
            ->get(['id']);
        foreach ($users as $user) {
            User::query()->whereKey($user->id)->update(['gemini_key_tier' => User::AI_KEY_TIER_FREE, 'gemini_key_tier_checked_at' => now()]);
            app(UsageService::class)->forget($user->id);
            AppLog::info('ai.key_tier_detected', ['user' => $user->id, 'tier' => User::AI_KEY_TIER_FREE, 'model' => $model, 'source' => '429']);
        }
    }

    /** generateContent or an Interactions POST (transcription, speech) — not uploads, polls or model lookups. */
    private static function isGenerationCall(string $method, string $url): bool
    {
        $host = (string) parse_url($url, PHP_URL_HOST);
        $geminiHost = (string) parse_url((string) config('ai.gemini.base_url'), PHP_URL_HOST);
        if ($method !== 'POST' || ! in_array($host, ['generativelanguage.googleapis.com', $geminiHost], true) || str_contains($url, '/upload/')) {
            return false;
        }
        $path = (string) parse_url($url, PHP_URL_PATH);

        return str_contains($path, ':generateContent') || str_contains($path, ':streamGenerateContent') || str_ends_with($path, '/interactions');
    }

    /**
     * The model from the URL, else from the (Interactions) request body — read only then, because
     * generateContent bodies can carry megabytes of inline audio.
     *
     * @param  callable(): array<string, mixed>  $body
     */
    private static function modelOf(string $url, callable $body): ?string
    {
        if (preg_match('#/models/([^/:]+):#', (string) parse_url($url, PHP_URL_PATH), $m)) {
            return $m[1];
        }
        $model = $body()['model'] ?? null;

        return is_string($model) ? preg_replace('#^models/#', '', $model) : null;
    }

    private static function counterKey(string $hash, ?string $model): string
    {
        return 'gemini:calls:'.$hash.':'.Carbon::now(self::GOOGLE_TIMEZONE)->toDateString().':'.($model ?? 'all');
    }
}
