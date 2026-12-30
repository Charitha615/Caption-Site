<?php

namespace App\Services\Usage;

use App\Exceptions\UsageLimitExceededException;
use App\Models\Export;
use App\Models\MediaFile;
use App\Models\Project;
use App\Models\UsageRecord;
use App\Models\User;
use App\Services\AI\GeminiQuota;
use App\Services\Billing\TrialService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;

/**
 * Usage ledger + plan limits (AI cost control).
 *
 * Every billable action is appended to usage_records. Limits come from
 * config/plans.php for the user's plan. Summaries are cached briefly and
 * invalidated on every write, so checks stay cheap under load.
 */
class UsageService
{
    private const CACHE_TTL = 300;

    /** @return array<string, int|string|null> */
    public function limits(User $user): array
    {
        return config('plans.plans.'.$user->planKey());
    }

    public const KEY_PLATFORM = 'platform';

    public const KEY_OWN_PAID = 'own_paid';

    public const KEY_OWN_FREE = 'own_free';

    /** No key can run AI for this user (they must add one first). The plan's limits apply. */
    public const KEY_NONE = 'none';

    /**
     * Whose Gemini key runs this user's AI (mirrors AIProviderFactory::keyFor): the platform's
     * (plans with `server_ai_key`), the user's own with billing on, or their own on the free tier.
     * A key whose tier isn't known yet counts as free.
     */
    public function aiKeySource(User $user): string
    {
        if ($user->aiIncludedWithPlan()) {
            return self::KEY_PLATFORM;
        }

        return $this->ownKeySource($user) ?? (config('ai.allow_server_key') && ! empty(config('ai.gemini.api_key')) ? self::KEY_PLATFORM : self::KEY_NONE);
    }

    /** The user's own key: own_paid, own_free, or null when they have none. */
    public function ownKeySource(User $user): ?string
    {
        if (! $user->hasAiKey()) {
            return null;
        }

        return $user->gemini_key_tier === User::AI_KEY_TIER_PAID ? self::KEY_OWN_PAID : self::KEY_OWN_FREE;
    }

    /** Captioning on a free-tier key uses one Gemini call per audio part (config ai.free_key.economy). */
    public function economyCaptions(User $user): bool
    {
        return (bool) config('ai.free_key.economy', true) && $this->aiKeySource($user) === self::KEY_OWN_FREE;
    }

    /**
     * Gemini calls captioning `$seconds` of speech is expected to make (before retries): one per
     * ~30 s part to transcribe, plus one to improve its text unless that is skipped (economy, or
     * `$improveText` false when the user's own script supplies the words).
     */
    public function estimatedCaptionCalls(User $user, float $seconds, bool $improveText = true): int
    {
        $part = max(20, (int) config('ai.gemini.transcribe_chunk_seconds', 30));
        $perPart = $improveText && ! $this->economyCaptions($user) ? 2 : 1;

        return max(1, (int) ceil($seconds / $part)) * $perPart;
    }

    /** Where "today" starts for AI limits: Google's day on the user's own key, else ours. */
    private function aiDayStart(User $user): Carbon
    {
        return in_array($this->aiKeySource($user), [self::KEY_OWN_FREE, self::KEY_OWN_PAID], true)
            ? GeminiQuota::googleDayStart()
            : Carbon::now()->startOfDay();
    }

    public function record(User|int $user, string $action, float $quantity, string $unit, ?Project $project = null, array $metadata = []): UsageRecord
    {
        $userId = $user instanceof User ? $user->id : $user;
        $record = UsageRecord::create([
            'user_id' => $userId,
            'project_id' => $project?->id,
            'action' => $action,
            'quantity' => $quantity,
            'unit' => $unit,
            'metadata' => $metadata ?: null,
        ]);
        $this->forget($userId);

        return $record;
    }

    /**
     * @return array{
     *     plan: array{key: string, label: string, expires_at: ?string},
     *     features: array{max_export_height: int, watermark: bool, premium_styles: bool, editor_ai: bool, priority_support: bool, acoustic_cover: bool},
     *     period: array{start: string, end: string, resets_at: string},
     *     caption_minutes: array{used: float, limit: ?int},
     *     ai_requests_today: array{used: int, limit: ?int},
     *     exports: array{used: int, limit: ?int},
     *     renders: array{used: int, limit: ?int},
     *     storage_mb: array{used: float, limit: ?int},
     *     max_upload_mb: ?int,
     *     max_video_minutes: ?int,
     *     trial: array{days: int, eligible: bool, active: bool, used: bool, ends_at: ?string}
     * }
     */
    public function summary(User $user): array
    {
        // Limits run in 30-day cycles from registration or from when the plan was switched on.
        $cycleStart = $user->usageCycleStart();
        $cycleEnd = $cycleStart->copy()->addDays(User::USAGE_CYCLE_DAYS);
        // Never serve a cached summary past the moment the cycle resets.
        $ttl = max(1, min(self::CACHE_TTL, (int) Carbon::now()->diffInSeconds($cycleEnd, true)));

        return Cache::remember($this->cacheKey($user->id), $ttl, function () use ($user, $cycleStart, $cycleEnd) {
            $limits = $this->limits($user);
            // An admin "fresh month" reset: only usage after it counts.
            $resetAt = $user->usage_reset_at;
            $countFrom = fn (Carbon $start): Carbon => $resetAt && $resetAt->greaterThan($start) ? $resetAt : $start;

            $monthly = UsageRecord::query()
                ->where('user_id', $user->id)
                ->where('created_at', '>=', $countFrom($cycleStart))
                ->selectRaw('action, SUM(quantity) as total, COUNT(*) as events')
                ->groupBy('action')
                ->get()
                ->keyBy('action');

            $aiToday = UsageRecord::query()
                ->where('user_id', $user->id)
                ->where('action', UsageRecord::ACTION_AI_REQUEST)
                ->where('created_at', '>=', $countFrom($this->aiDayStart($user)))
                ->count();
            $keySource = $this->aiKeySource($user);

            return [
                'plan' => [
                    'key' => $user->planKey(),
                    'label' => $limits['label'],
                    'expires_at' => $user->planKey() !== config('plans.default') ? $user->plan_expires_at?->toISOString() : null,
                ],
                'features' => $limits['features'],
                'period' => ['start' => $cycleStart->toDateString(), 'end' => $cycleEnd->toDateString(), 'resets_at' => $cycleEnd->toISOString()],
                'caption_minutes' => [
                    'used' => round(((float) ($monthly[UsageRecord::ACTION_CAPTION_GENERATION]->total ?? 0)) / 60, 1),
                    'limit' => $limits['caption_minutes_per_month'],
                ],
                'ai_requests_today' => ['used' => $aiToday, 'limit' => $keySource === self::KEY_OWN_PAID ? null : $limits['ai_requests_per_day']],
                'ai_key' => $this->keySummary($user, $keySource),
                'exports' => ['used' => (int) ($monthly[UsageRecord::ACTION_EXPORT]->events ?? 0), 'limit' => $limits['exports_per_month']],
                'renders' => ['used' => (int) ($monthly[UsageRecord::ACTION_VIDEO_RENDER]->events ?? 0), 'limit' => $limits['renders_per_month']],
                'storage_mb' => ['used' => round($this->storageBytes($user) / 1048576, 1), 'limit' => $limits['storage_mb']],
                'max_upload_mb' => $limits['max_upload_mb'],
                'max_video_minutes' => $limits['max_video_minutes'],
                'trial' => $this->trialSummary($user),
                'ai_voices' => $this->voiceSummary($user),
            ];
        });
    }

    /**
     * Whose key runs the user's AI and what that means for today's limits.
     *
     * @return array{source: string, tier: ?string, economy: bool, caption_minutes_today: array{used: float, limit: ?int}, resets_at: ?string}
     */
    private function keySummary(User $user, string $source): array
    {
        $own = in_array($source, [self::KEY_OWN_FREE, self::KEY_OWN_PAID], true);

        return [
            'source' => $source,
            'tier' => $user->hasAiKey() ? $user->gemini_key_tier : null,
            'economy' => $this->economyCaptions($user),
            'caption_minutes_today' => [
                'used' => round($this->captionSecondsToday($user) / 60, 1),
                'limit' => $this->freeKeyDailyMinutes($user),
            ],
            // Google's day on the user's own key (midnight Pacific).
            'resets_at' => $own ? GeminiQuota::googleDayEnd()->toISOString() : null,
        ];
    }

    /** "2.8 minutes", "1 minute", "less than a minute". */
    private static function minutesText(float $minutes): string
    {
        if ($minutes < 0.95) {
            return 'less than a minute';
        }
        $rounded = round($minutes, 1);

        return $rounded == 1.0 ? '1 minute' : rtrim(rtrim(number_format($rounded, 1), '0'), '.').' minutes';
    }

    /**
     * Captioning per Google day allowed on a free-tier own key; null = no such cap. Plans that include
     * AI never have it, even when the platform's key is missing and their own key has to stand in.
     */
    private function freeKeyDailyMinutes(User $user): ?int
    {
        if ($user->hasFeature('server_ai_key')) {
            return null;
        }
        $cap = config('ai.free_key.caption_minutes_per_day');

        return $cap !== null && $this->aiKeySource($user) === self::KEY_OWN_FREE ? (int) $cap : null;
    }

    /** Seconds captioned since the start of the AI day (an admin reset counts too). */
    private function captionSecondsToday(User $user): float
    {
        $start = $this->aiDayStart($user);
        $resetAt = $user->usage_reset_at;

        return (float) UsageRecord::query()
            ->where('user_id', $user->id)
            ->where('action', UsageRecord::ACTION_CAPTION_GENERATION)
            ->where('created_at', '>=', $resetAt && $resetAt->greaterThan($start) ? $resetAt : $start)
            ->sum('quantity');
    }

    /**
     * AI voice-overs made today, and whether Google's limit on the user's own Gemini key is
     * blocking them (remembered from the last refused request until Google said to retry).
     *
     * `included`: on a plan whose AI runs on the platform's key, with today's characters on it
     * (`characters_limit` null = no cap).
     *
     * @return array{used_today: int, free_daily_limit: int, limited_until: ?string, message: ?string, included: bool, characters_today: int, characters_limit: ?int}
     */
    private function voiceSummary(User $user): array
    {
        $limit = $this->voiceLimit($user);
        $included = $user->aiIncludedWithPlan();

        return [
            'used_today' => UsageRecord::query()
                ->where('user_id', $user->id)
                ->where('action', UsageRecord::ACTION_AI_REQUEST)
                ->whereIn('metadata->provider', ['editor-speech', 'editor-dialogue'])
                ->where('created_at', '>=', Carbon::now()->startOfDay())
                ->count(),
            'free_daily_limit' => (int) config('ai.gemini.tts_free_daily_limit', 10),
            'limited_until' => $limit['until'] ?? null,
            'message' => $limit['message'] ?? null,
            'included' => $included,
            'characters_today' => $included ? $this->serverVoiceCharactersToday($user) : 0,
            'characters_limit' => $included ? $this->limits($user)['server_voice_characters_per_day'] : null,
        ];
    }

    /** Characters of AI voice made on the platform's key today (since an admin reset, if later). */
    public function serverVoiceCharactersToday(User $user): int
    {
        $start = Carbon::now()->startOfDay();
        $resetAt = $user->usage_reset_at;

        return (int) UsageRecord::query()
            ->where('user_id', $user->id)
            ->where('action', UsageRecord::ACTION_SERVER_VOICE)
            ->where('created_at', '>=', $resetAt && $resetAt->greaterThan($start) ? $resetAt : $start)
            ->sum('quantity');
    }

    /** Characters of AI voice the plan still allows on the platform's key today; null = no cap. */
    public function serverVoiceCharactersLeft(User $user): ?int
    {
        $cap = $this->limits($user)['server_voice_characters_per_day'] ?? 0;

        return $cap === null ? null : max(0, (int) $cap - $this->serverVoiceCharactersToday($user));
    }

    /**
     * Records one AI voice request: an AI request, plus its characters toward the daily cap when it
     * ran on the platform's key.
     */
    public function recordVoice(User $user, string $provider, ?string $model, int $characters, bool $onServerKey, array $metadata = []): void
    {
        $this->record($user, UsageRecord::ACTION_AI_REQUEST, 1, 'requests', null, ['provider' => $provider, 'model' => $model, 'characters' => $characters, 'key' => $onServerKey ? 'platform' : 'own'] + $metadata);
        if ($onServerKey) {
            $this->record($user, UsageRecord::ACTION_SERVER_VOICE, $characters, 'characters', null, ['provider' => $provider]);
        }
    }

    /** @return array{until: string, message: string}|null */
    public function voiceLimit(User $user): ?array
    {
        $limit = Cache::get($this->voiceLimitKey($user->id));

        return is_array($limit) && Carbon::parse($limit['until'])->isFuture() ? $limit : null;
    }

    /**
     * Remembers that Google refused AI voices for this user's key: until its "retry in" time, or a
     * day when it gave none. Shown on Plan & usage.
     */
    public function rememberVoiceLimit(User $user, string $message, ?int $retryAfterSeconds): void
    {
        $until = Carbon::now()->addSeconds($retryAfterSeconds ?? 86400);
        Cache::put($this->voiceLimitKey($user->id), ['until' => $until->toISOString(), 'message' => $message], $until);
        $this->forget($user->id);
    }

    public function clearVoiceLimit(User $user): void
    {
        if (Cache::pull($this->voiceLimitKey($user->id)) !== null) {
            $this->forget($user->id);
        }
    }

    private function voiceLimitKey(int $userId): string
    {
        return "ai:voice-limit:{$userId}";
    }

    /**
     * The free Pro trial: whether the account can start one, is on one now, or has used it.
     *
     * @return array{days: int, eligible: bool, active: bool, used: bool, ends_at: ?string}
     */
    private function trialSummary(User $user): array
    {
        $trials = app(TrialService::class);
        $active = $trials->isOnTrial($user);

        return [
            'days' => $trials->days(),
            'eligible' => $trials->isEligible($user),
            'active' => $active,
            'used' => $user->trial_started_at !== null,
            'ends_at' => $user->trial_started_at ? $trials->trialEnd($user)->toISOString() : null,
        ];
    }

    /** Bytes currently stored for the user (source videos + exported files). */
    public function storageBytes(User $user): int
    {
        $media = (int) MediaFile::query()
            ->whereHas('project', fn ($q) => $q->where('user_id', $user->id))
            ->sum('file_size');
        $exports = (int) Export::query()->where('user_id', $user->id)->sum('file_size');

        return $media + $exports;
    }

    public function ensureCanUpload(User $user, int $bytes): void
    {
        $limits = $this->limits($user);
        if ($limits['max_upload_mb'] !== null && $bytes > $limits['max_upload_mb'] * 1048576) {
            throw new UsageLimitExceededException("Videos on your plan can be up to {$limits['max_upload_mb']} MB.", 'max_upload_mb');
        }
        $this->ensureCanStore($user, $bytes);
        $this->ensureCaptionMinutesRemain($user, 0);
    }

    public function ensureCanStore(User $user, int $bytes): void
    {
        $limit = $this->limits($user)['storage_mb'];
        if ($limit !== null && $this->storageBytes($user) + $bytes > $limit * 1048576) {
            throw new UsageLimitExceededException('You are out of storage. Delete old projects or exports to free up space.', 'storage_mb');
        }
    }

    /** @param float $seconds media duration about to be captioned (0 when not known yet) */
    public function ensureCaptionMinutesRemain(User $user, float $seconds): void
    {
        $limits = $this->limits($user);
        if ($limits['max_video_minutes'] !== null && $seconds > $limits['max_video_minutes'] * 60) {
            throw new UsageLimitExceededException("Videos on your plan can be up to {$limits['max_video_minutes']} minutes long.", 'max_video_minutes');
        }

        $daily = $this->freeKeyDailyMinutes($user);
        if ($daily !== null) {
            $usedToday = $this->captionSecondsToday($user) / 60;
            if ($usedToday >= $daily || $usedToday + $seconds / 60 > $daily) {
                $resets = GeminiQuota::googleDayEnd()->setTimezone('Asia/Colombo')->format('g:i A');
                $left = max(0, $daily - $usedToday);
                $needed = $seconds / 60;
                $why = $usedToday >= $daily || $left < 0.1
                    ? "You have used all {$daily} free caption minutes for today."
                    : 'This needs about '.self::minutesText($needed).', but only '.self::minutesText($left)." of today's {$daily} free caption minutes are left.";
                throw new UsageLimitExceededException(
                    $why." You get {$daily} more at {$resets} (Sri Lanka time). "
                    .'To caption now, turn on billing for your Google API key in Google AI Studio and press Verify in your account, or upgrade to Pro.',
                    'free_key_caption_minutes_per_day',
                );
            }
        }

        $limit = $limits['caption_minutes_per_month'];
        if ($limit === null) {
            return;
        }
        $used = $this->summary($user)['caption_minutes']['used'];
        if ($used >= $limit || $used + $seconds / 60 > $limit) {
            throw new UsageLimitExceededException("This would exceed your {$limit} caption minutes for this month.", 'caption_minutes_per_month');
        }
    }

    /**
     * Pro features. Each throws a 402 the app shows as "available on Pro".
     *
     * @param  array<int, string>  $animations  caption animations used by the export
     * @param  array<int, string>  $presets  built-in caption presets used by the export
     * @param  bool  $behindSubject  captions drawn behind the person
     */
    /** @param  list<string>  $effects  Pro style effects in use, as "key:value" (ExportService::premiumEffectsUsed) */
    public function ensureCanUseStyles(User $user, array $animations, array $presets = [], bool $behindSubject = false, array $effects = []): void
    {
        if ($user->hasFeature('premium_styles')) {
            return;
        }
        if ($behindSubject) {
            throw new UsageLimitExceededException('Captions behind the person are part of Pro. Turn the effect off in Styles, or upgrade to Pro.', 'premium_styles');
        }
        if (array_intersect($animations, ['tilt', 'wipe'])) {
            throw new UsageLimitExceededException('The Tilt and Wipe animations are part of Pro. Pick another animation, or upgrade to Pro.', 'premium_styles');
        }
        if (array_intersect($animations, config('plans.premium_animations'))) {
            throw new UsageLimitExceededException('Word-by-word highlight styles (Spotlight, Hormozi, Word Box, TikTok) are part of Pro. Pick another style, or upgrade to Pro.', 'premium_styles');
        }
        if (array_filter($effects, fn ($e) => str_starts_with($e, 'hook:'))) {
            throw new UsageLimitExceededException('Hook captions (words stacked like a poster) are part of Pro. Pick another style, or upgrade to Pro.', 'premium_styles');
        }
        if (array_filter($effects, fn ($e) => str_starts_with($e, 'emphasis:'))) {
            throw new UsageLimitExceededException('Big key words are part of Pro. Turn off "Key word" in Styles, or upgrade to Pro.', 'premium_styles');
        }
        if ($effects !== []) {
            throw new UsageLimitExceededException('Words appearing as they are spoken ("Word reveal") is part of Pro. Pick another line in / out, or upgrade to Pro.', 'premium_styles');
        }
        if (array_intersect($presets, config('plans.premium_presets'))) {
            throw new UsageLimitExceededException('This caption style is part of Pro. Free includes Bold, Modern, Minimal, Classic and the glow and pill styles — pick one of those, or upgrade to Pro.', 'premium_styles');
        }
    }

    public function ensureCanUseEditorAi(User $user): void
    {
        if (! $user->hasFeature('editor_ai')) {
            throw new UsageLimitExceededException('AI tools in the video editor are part of Pro.', 'editor_ai');
        }
    }

    /** Tallest MP4 the plan may export (short side in px). */
    public function maxExportHeight(User $user): int
    {
        return (int) $user->planFeatures()['max_export_height'];
    }

    /**
     * Checks today's AI request cap has room for `$calls` more requests. A request on the user's own
     * key with billing on is never capped (Google bills them).
     *
     * @param  string|null  $keySource  whose key runs the request (default: aiKeySource)
     */
    public function ensureCanRequestAI(User $user, int $calls = 1, ?string $keySource = null): void
    {
        if (($keySource ?? $this->aiKeySource($user)) === self::KEY_OWN_PAID) {
            return;
        }
        $summary = $this->summary($user)['ai_requests_today'];
        $limit = $this->limits($user)['ai_requests_per_day'];
        if ($limit === null) {
            return;
        }
        if ($summary['used'] >= $limit) {
            throw new UsageLimitExceededException('You have reached today\'s AI limit. Please try again tomorrow.', 'ai_requests_per_day');
        }
        if ($limit < $summary['used'] + $calls) {
            throw new UsageLimitExceededException(
                'This video needs about '.$calls.' AI requests, but only '.($limit - $summary['used']).' of today\'s '.$limit.' are left. '
                .'Try a shorter video, or try again tomorrow.',
                'ai_requests_per_day',
            );
        }
    }

    public function ensureCanExport(User $user, string $type): void
    {
        $summary = $this->summary($user);
        $key = $type === 'mp4' ? 'renders' : 'exports';
        if ($summary[$key]['limit'] !== null && $summary[$key]['used'] >= $summary[$key]['limit']) {
            throw new UsageLimitExceededException(
                $type === 'mp4' ? 'You have used all video renders for this month.' : 'You have used all exports for this month.',
                $key === 'renders' ? 'renders_per_month' : 'exports_per_month',
            );
        }
    }

    public function maxConcurrentRenders(User $user): int
    {
        return (int) ($this->limits($user)['concurrent_renders'] ?? 2);
    }

    public function forget(int $userId): void
    {
        Cache::forget($this->cacheKey($userId));
    }

    private function cacheKey(int $userId): string
    {
        return "usage:summary:{$userId}:".Carbon::now()->format('Y-m-d');
    }
}
