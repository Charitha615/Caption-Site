<?php

namespace App\Services\AI;

use App\Exceptions\AIKeyRequiredException;
use App\Exceptions\UsageLimitExceededException;
use App\Models\User;
use App\Services\Usage\UsageService;
use App\Support\AppLog;

/**
 * Chooses the AI provider for a user's request.
 *
 * - AI_PROVIDER=fake → the container's provider (sample captions; used by tests).
 * - Plans with `server_ai_key` (Pro) → the **server key** (GEMINI_API_KEY, billed by the platform),
 *   so they need no key of their own. AI voices on it are capped per day; past the cap the user's
 *   own key is used if they saved one.
 * - Otherwise Gemini with the **user's own key** (Account & usage).
 * - Without a user key, the server key is used only if AI_ALLOW_SERVER_KEY=true;
 *   else AIKeyRequiredException asks the user to add one.
 */
class AIProviderFactory
{
    public function usesUserKeys(): bool
    {
        return config('ai.provider') !== 'fake';
    }

    /** Whether this user can start AI captioning right now. */
    public function canCaption(User $user): bool
    {
        return ! $this->usesUserKeys()
            || $this->planIncludesAi($user)
            || $user->hasAiKey()
            || (config('ai.allow_server_key') && $this->hasServerKey());
    }

    /** The user's plan runs AI on the platform's key (Pro), and that key is set up. */
    public function planIncludesAi(User $user): bool
    {
        return $user->aiIncludedWithPlan();
    }

    private function hasServerKey(): bool
    {
        return ! empty(config('ai.gemini.api_key'));
    }

    public function ensureCanCaption(User $user): void
    {
        if (! $this->canCaption($user)) {
            throw new AIKeyRequiredException;
        }
    }

    /**
     * Speech-to-text for this user: Gemini 3.5 Transcribe (GEMINI_TRANSCRIBE_MODEL) with an
     * automatic fallback to the text model (GEMINI_TEXT_MODEL) transcribing directly.
     */
    public function forUser(User $user): AIProviderInterface
    {
        if (! $this->usesUserKeys()) {
            return app(AIProviderInterface::class);
        }
        [$key, $isUserKey] = $this->keyFor($user);
        $textTranscriber = new GeminiAIProvider(apiKey: $key, isUserKey: $isUserKey);

        if (! config('ai.gemini.transcribe_model')) {
            return $textTranscriber;
        }

        return new FallbackTranscriber(new GeminiTranscribeProvider(apiKey: $key, isUserKey: $isUserKey), $textTranscriber);
    }

    /** Caption clean-up (punctuation/formatting) with the text model, or a no-op. */
    public function refinerForUser(User $user): CaptionRefinerInterface
    {
        if (! $this->usesUserKeys() || ! config('ai.gemini.caption_cleanup', true)) {
            return new NullCaptionRefiner;
        }

        return new GeminiCaptionRefiner($this->keyFor($user)[0]);
    }

    /** OpenAI final caption correction (platform key), or null when off, keyless, or using the fake provider. */
    public function captionCorrector(): ?CaptionRefinerInterface
    {
        $key = (string) config('ai.openai.api_key');
        if (! $this->usesUserKeys() || $key === '' || ! config('ai.openai.caption_correction', true)) {
            return null;
        }

        return new OpenAICaptionCorrector($key);
    }

    /**
     * Prompted Flash transcription that keeps English words in English letters, or null when off,
     * not Gemini, or the user's free-tier key is captioning in economy mode (one call per part).
     */
    public function mixedTranscriberForUser(User $user): ?GeminiMixedTranscriber
    {
        if (! $this->usesUserKeys() || ! config('ai.gemini.mixed_transcription', true) || app(UsageService::class)->economyCaptions($user)) {
            return null;
        }

        return new GeminiMixedTranscriber($this->keyFor($user)[0]);
    }

    /** Writing help (scripts, titles, translation, Singlish → Sinhala, highlights) for the video editor. */
    public function textAssistantForUser(User $user): TextAssistantInterface
    {
        return $this->usesUserKeys() ? new GeminiTextAssistant($this->keyFor($user)[0]) : new FakeTextAssistant;
    }

    /** Text to speech for AI voice-overs. */
    public function speechForUser(User $user): SpeechSynthesizerInterface
    {
        return $this->usesUserKeys() ? new GeminiSpeechSynthesizer($this->keyFor($user)[0]) : new FakeSpeechSynthesizer;
    }

    /**
     * The synthesizer for `$characters` of AI voice, and whether it runs on the platform's key.
     * Plans that include AI use the server key while the day's voice cap has room for this request;
     * past it, the user's own key (if saved), else a 402 that says the cap is used up.
     *
     * @return array{0: SpeechSynthesizerInterface, 1: bool}
     *
     * @throws UsageLimitExceededException|AIKeyRequiredException
     */
    public function speechFor(User $user, int $characters): array
    {
        $onServerKey = false;
        if ($this->planIncludesAi($user)) {
            $usage = app(UsageService::class);
            $left = $usage->serverVoiceCharactersLeft($user);
            $onServerKey = $left === null || $characters <= $left;
            if (! $onServerKey && ! $user->hasAiKey()) {
                throw new UsageLimitExceededException(
                    'You have used today\'s '.number_format((int) $usage->limits($user)['server_voice_characters_per_day']).' AI voice characters'
                    .($left > 0 ? ' (only '.number_format($left).' are left, and this needs '.number_format($characters).')' : '').'. '
                    .'They reset at 5:30 AM Sri Lanka time. To keep going today, add your own Gemini API key in Account & usage.',
                    'server_voice_characters_per_day',
                );
            }
        }
        if (! $this->usesUserKeys()) {
            return [new FakeSpeechSynthesizer, $onServerKey];
        }

        return [new GeminiSpeechSynthesizer($onServerKey ? (string) config('ai.gemini.api_key') : $this->keyFor($user, allowPlanKey: false)[0]), $onServerKey];
    }

    /**
     * The key for a request, and whether it is the user's own.
     *
     * @return array{0: string, 1: bool}
     */
    private function keyFor(User $user, bool $allowPlanKey = true): array
    {
        if ($allowPlanKey && $this->planIncludesAi($user)) {
            return [(string) config('ai.gemini.api_key'), false];
        }
        if ($user->hasFeature('server_ai_key') && ! $this->hasServerKey()) {
            // A paid plan includes AI, but GEMINI_API_KEY is empty on this server.
            AppLog::warning('ai.platform_key_missing', ['user' => $user->id, 'plan' => $user->planKey()]);
        }
        if ($user->hasAiKey()) {
            return [(string) $user->gemini_api_key, true];
        }
        if (config('ai.allow_server_key') && ! empty(config('ai.gemini.api_key'))) {
            return [(string) config('ai.gemini.api_key'), false];
        }

        throw new AIKeyRequiredException;
    }
}
