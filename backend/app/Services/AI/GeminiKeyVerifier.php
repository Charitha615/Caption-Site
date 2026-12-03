<?php

namespace App\Services\AI;

use App\Models\User;
use App\Support\AppLog;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;

/**
 * Checks a Google AI (Gemini) key by fetching the configured model's metadata —
 * a free call that proves the key works *and* can use the model we need.
 * The key travels only in the `x-goog-api-key` header and is never logged.
 */
class GeminiKeyVerifier
{
    public const VALID = 'valid';

    public const INVALID = 'invalid';

    public const UNREACHABLE = 'unreachable';

    /** @return array{result: string, message: string} */
    public function verify(string $apiKey): array
    {
        $base = rtrim((string) config('ai.gemini.base_url'), '/');
        $model = (string) config('ai.gemini.model');

        try {
            $response = Http::acceptJson()
                ->withHeaders(['x-goog-api-key' => $apiKey])
                ->timeout(15)
                ->get("{$base}/models/{$model}");
        } catch (ConnectionException $e) {
            AppLog::warning('ai.key_verify_unreachable', ['error' => $e->getMessage()]);

            return ['result' => self::UNREACHABLE, 'message' => 'Could not reach Google to check the key. It was saved — try Verify again in a moment.'];
        }

        $status = $response->status();
        if ($response->successful()) {
            return ['result' => self::VALID, 'message' => 'Key verified. '.$this->transcribeModelNote($apiKey, $base)];
        }
        if ($status === 429) {
            // Google recognised the key; it is only out of quota right now.
            return ['result' => self::VALID, 'message' => 'Key accepted, but its quota is exhausted right now. Check your limits in Google AI Studio.'];
        }

        [$googleMessage, $googleStatus, $reasons] = self::errorDetails($response->json());
        $blockedServer = false;
        if ($googleMessage === '') {
            // Not Google's JSON error but a web page: Google refusing this server (its IP address),
            // whatever key is sent. Keep only the page's words, without its <style>.
            $body = (string) preg_replace('#<(style|script)\b.*?</\1>#is', ' ', $response->body());
            $googleMessage = mb_substr(trim((string) preg_replace('/\s+/', ' ', strip_tags($body))), 0, 200);
            $blockedServer = self::isServerBlocked($response);
        }
        // Logged without the key, so the real cause can be read from the server log.
        AppLog::warning('ai.key_verify_failed', ['status' => $status, 'google_status' => $googleStatus, 'reasons' => $reasons, 'google_message' => mb_substr($googleMessage, 0, 300), 'model' => $model]);

        // Only Google saying the key itself is bad counts as a rejection. (AIza… keys get a 400
        // API_KEY_INVALID; the newer AQ.… keys a 401 — both with "API key not valid".)
        if (self::isInvalidKeyError($googleMessage, $reasons)) {
            return ['result' => self::INVALID, 'message' => 'Google rejected this key. Copy it again from Google AI Studio and make sure the Gemini API is enabled.'];
        }
        if (array_intersect($reasons, ['API_KEY_SERVICE_BLOCKED', 'SERVICE_DISABLED', 'API_KEY_HTTP_REFERRER_BLOCKED', 'API_KEY_IP_ADDRESS_BLOCKED', 'API_KEY_ANDROID_APP_BLOCKED', 'API_KEY_IOS_APP_BLOCKED'])) {
            return ['result' => self::INVALID, 'message' => 'This key is restricted and Google won\'t let our server use it. In Google Cloud Console → Credentials, set the key\'s Application restrictions to None and allow the Generative Language API, then try again.'];
        }

        // Anything else (the model is missing, Google refuses this server's location, …) says
        // nothing about the key. If the key can list models it works: keep it.
        // (A 5xx is Google being down: no second call, check again later.)
        if ($status < 500 && $this->keyCanListModels($apiKey, $base)) {
            $note = $status === 404
                ? "Key verified, but it can't use {$model} yet; another model will be used."
                : 'Key verified.';

            return ['result' => self::VALID, 'message' => $note];
        }

        if ($blockedServer) {
            AppLog::error('ai.server_blocked_by_google', ['status' => $status, 'page' => $googleMessage]);

            return ['result' => self::UNREACHABLE, 'message' => 'Your key was saved. '.self::SERVER_BLOCKED_MESSAGE];
        }

        $detail = " (HTTP {$status})".($googleMessage !== '' ? ' Google said: "'.mb_substr($googleMessage, 0, 200).'"' : '');

        return ['result' => self::UNREACHABLE, 'message' => 'The key was saved, but Google could not confirm it right now.'.$detail.' Try Verify again in a moment.'];
    }

    /** A free call that works for any usable key, whatever models it may use. */
    protected function keyCanListModels(string $apiKey, string $base): bool
    {
        try {
            return Http::acceptJson()->withHeaders(['x-goog-api-key' => $apiKey])->timeout(10)
                ->get("{$base}/models", ['pageSize' => 1])->successful();
        } catch (\Throwable) {
            return false;
        }
    }

    /**
     * Google's error message, status and ErrorInfo reasons.
     *
     * @return array{0: string, 1: string, 2: list<string>}
     */
    public static function errorDetails(mixed $json): array
    {
        $error = is_array($json) && is_array($json['error'] ?? null) ? $json['error'] : [];
        $reasons = [];
        foreach ((array) ($error['details'] ?? []) as $detail) {
            if (is_array($detail) && is_string($detail['reason'] ?? null)) {
                $reasons[] = $detail['reason'];
            }
        }

        return [(string) ($error['message'] ?? ''), (string) ($error['status'] ?? ''), $reasons];
    }

    /** @param  list<string>  $reasons */
    public static function isInvalidKeyError(?string $message, array $reasons): bool
    {
        return str_contains((string) $message, 'API key not valid')
            || str_contains((string) $message, 'API key expired')
            || (bool) array_intersect($reasons, ['API_KEY_INVALID', 'API_KEY_EXPIRED']);
    }

    /** Whether the key can also use the speech model (otherwise the text model transcribes). */
    protected function transcribeModelNote(string $apiKey, string $base): string
    {
        $model = (string) config('ai.gemini.transcribe_model');
        if ($model === '') {
            return 'Captions will be generated with your Google API key.';
        }
        try {
            $ok = Http::acceptJson()->withHeaders(['x-goog-api-key' => $apiKey])->timeout(10)->get("{$base}/models/{$model}")->successful();
        } catch (\Throwable) {
            $ok = true; // unknown — don't alarm the user
        }

        return $ok
            ? "Speech will be transcribed with {$model}."
            : "This key can't use {$model} yet, so speech will be transcribed with ".config('ai.gemini.model').' instead.';
    }

    /**
     * Whether the key's project has billing on. Google has no API that says so, so this sends one
     * tiny request to a model with no free-tier quota (ai.gemini.tier_probe_model):
     * an answer → `paid` (it costs a fraction of a cent on the key owner's bill); a 429 naming a
     * "-FreeTier" quota → `free`; anything else (model missing, Google busy) → null, unknown.
     *
     * @return 'free'|'paid'|null
     */
    public function detectTier(string $apiKey): ?string
    {
        $model = trim((string) config('ai.gemini.tier_probe_model'));
        if ($model === '') {
            return null;
        }
        $base = rtrim((string) config('ai.gemini.base_url'), '/');

        try {
            $response = Http::acceptJson()
                ->withHeaders(['x-goog-api-key' => $apiKey])
                ->timeout(20)
                ->post("{$base}/models/{$model}:generateContent", [
                    'contents' => [['role' => 'user', 'parts' => [['text' => 'Hi']]]],
                    'generationConfig' => ['maxOutputTokens' => 1],
                ]);
        } catch (ConnectionException) {
            return null;
        }

        $tier = match (true) {
            $response->successful() => User::AI_KEY_TIER_PAID,
            GeminiQuota::isFreeTier($response) => User::AI_KEY_TIER_FREE,
            default => null,
        };
        AppLog::info('ai.key_tier_probe', ['model' => $model, 'status' => $response->status(), 'tier' => $tier]);

        return $tier;
    }

    /** User-facing text when Google refuses this server rather than the key. */
    public const SERVER_BLOCKED_MESSAGE = 'Google AI can\'t be reached from our server right now. This is a problem on our side, not with your API key — please try again later.';

    /**
     * Google answered with its "403 Forbidden" web page instead of an API error: it refuses this
     * server (its IP address), whatever key is sent. Never the user's key's fault.
     */
    public static function isServerBlocked(Response $response): bool
    {
        return $response->status() === 403 && ! is_array($response->json('error'));
    }

    /** True when Google refused the key itself (not this server, not the request). */
    public static function rejectsKey(Response $response): bool
    {
        if (self::isServerBlocked($response)) {
            return false;
        }
        [$message, , $reasons] = self::errorDetails($response->json());

        return in_array($response->status(), [401, 403], true)
            || ($response->status() === 400 && self::isInvalidKeyError($message, $reasons));
    }
}
