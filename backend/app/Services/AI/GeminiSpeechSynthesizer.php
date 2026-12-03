<?php

namespace App\Services\AI;

use App\Exceptions\AIProviderException;
use App\Exceptions\AIQuotaExceededException;
use App\Support\AppLog;
use App\Support\Wav;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;

/**
 * Text to speech with Gemini's speech models (the voices of AI Studio's "Generate speech"), through
 * the Interactions API. Gemini 3.8 Flash TTS speaks Sinhala, Tamil and English among 130+ languages;
 * when it fails, the Flash-Lite TTS model is tried before giving up.
 */
class GeminiSpeechSynthesizer implements SpeechSynthesizerInterface
{
    /**
     * AI Studio's prebuilt voices with their descriptions; used when the live voice list can't be read.
     *
     * @var array<string, string>
     */
    public const VOICES = [
        'Zephyr' => 'Bright', 'Puck' => 'Upbeat', 'Charon' => 'Informative', 'Kore' => 'Firm', 'Fenrir' => 'Excitable',
        'Leda' => 'Youthful', 'Orus' => 'Firm', 'Aoede' => 'Breezy', 'Callirrhoe' => 'Easy-going', 'Autonoe' => 'Bright',
        'Enceladus' => 'Breathy', 'Iapetus' => 'Clear', 'Umbriel' => 'Easy-going', 'Algieba' => 'Smooth', 'Despina' => 'Smooth',
        'Erinome' => 'Clear', 'Algenib' => 'Gravelly', 'Rasalgethi' => 'Informative', 'Laomedeia' => 'Upbeat', 'Achernar' => 'Soft',
        'Alnilam' => 'Firm', 'Schedar' => 'Even', 'Gacrux' => 'Mature', 'Pulcherrima' => 'Forward', 'Achird' => 'Friendly',
        'Zubenelgenubi' => 'Casual', 'Vindemiatrix' => 'Gentle', 'Sadachbia' => 'Lively', 'Sadaltager' => 'Knowledgeable', 'Sulafat' => 'Warm',
    ];

    private const SAMPLE_RATE = 24000;

    /** Gemini's multi-speaker speech takes at most two speakers per request. */
    public const MAX_DIALOGUE_SPEAKERS = 2;

    private ?string $usedModel = null;

    public function __construct(
        protected string $apiKey,
        protected ?string $speechModel = null,
        protected ?string $baseUrl = null,
    ) {
        $this->speechModel ??= (string) config('ai.gemini.tts_model');
        $this->baseUrl ??= rtrim((string) config('ai.gemini.base_url'), '/');
    }

    public function model(): ?string
    {
        return $this->usedModel;
    }

    /** Emoji and other pictographs can't be spoken (and can make the model refuse); they are left out. */
    public static function speakable(string $text): string
    {
        $text = (string) preg_replace('/[\x{1F000}-\x{1FAFF}\x{2600}-\x{27BF}\x{2B00}-\x{2BFF}\x{FE0F}\x{1F1E6}-\x{1F1FF}]/u', '', $text);

        return trim((string) preg_replace('/[ \t]{2,}/u', ' ', $text));
    }

    public function speak(string $text, string $voice, string $style = ''): string
    {
        $text = self::speakable($text);
        if ($text === '') {
            throw new AIProviderException('There are no words to speak in this text.');
        }

        return $this->synthesize(
            [array_filter([
                'type' => 'text',
                'text' => $text,
                'annotations' => $style !== '' ? [['type' => 'speech_metadata', 'style' => $style]] : null,
            ])],
            [['voice' => $voice]],
        );
    }

    /**
     * A conversation between one or two speakers in one request: one content item per turn, each
     * tagged with its speaker, and `speech_config.speakers` naming each speaker's voice. Speakers go
     * to Google as neutral labels ("Speaker A") so any character name (Sinhala, emoji, …) is safe;
     * the voices are what's heard.
     */
    public function speakDialogue(array $speakers, array $turns): string
    {
        $speakers = array_values($speakers);
        if ($speakers === [] || count($speakers) > self::MAX_DIALOGUE_SPEAKERS) {
            throw new AIProviderException('A conversation part can have one or two speakers.');
        }
        $labels = [];
        $config = [];
        foreach ($speakers as $i => $speaker) {
            $labels[$speaker['name']] = 'Speaker '.chr(65 + $i);
            $config[] = ['speaker' => $labels[$speaker['name']], 'voice' => $speaker['voice']];
        }
        $styles = array_column($speakers, 'style', 'name');
        $single = count($speakers) === 1;
        $content = [];
        foreach ($turns as $turn) {
            $text = self::speakable((string) $turn['text']);
            if ($text === '' || ! isset($labels[$turn['speaker']])) {
                continue;
            }
            $style = trim((string) ($turn['style'] ?? '')) ?: trim((string) ($styles[$turn['speaker']] ?? ''));
            // One speaker in this part uses the single-speaker form: no speaker label.
            $meta = array_filter(['type' => 'speech_metadata', 'speaker' => $single ? null : $labels[$turn['speaker']], 'style' => $style]);
            $content[] = array_filter(['type' => 'text', 'text' => $text, 'annotations' => count($meta) > 1 ? [$meta] : null]);
        }
        if ($content === []) {
            throw new AIProviderException('There are no words to speak in this conversation.');
        }

        return $this->synthesize($content, $single ? [['voice' => $config[0]['voice']]] : ['speakers' => $config]);
    }

    /**
     * One speech request (the main model, then each fallback model in turn), as WAV bytes.
     *
     * @param  list<array<string, mixed>>  $content  the turns of the user input
     * @param  array<int|string, mixed>  $speechConfig  a list of one voice, or `['speakers' => [...]]`
     */
    private function synthesize(array $content, array $speechConfig): string
    {
        $models = array_values(array_unique(array_filter([$this->speechModel, ...(array) config('ai.gemini.tts_fallback_models', [])])));
        $lastError = 'The voice could not be made right now. Please try again in a minute.';
        $limit = null; // the last 429 from Google: ['daily' => bool, 'wait' => ?int seconds]
        foreach ($models as $model) {
            try {
                $response = $this->request()->timeout((int) config('ai.gemini.timeout', 120))->post("{$this->baseUrl}/interactions", [
                    'model' => 'models/'.$model,
                    'input' => [['type' => 'user_input', 'content' => $content]],
                    'response_format' => ['type' => 'audio', 'mime_type' => 'audio/wav'],
                    'generation_config' => ['speech_config' => $speechConfig],
                ]);
            } catch (\Throwable $e) {
                AppLog::warning('ai.speech_failed', ['model' => $model, 'error' => $e->getMessage()]);
                $limit = null;

                continue;
            }
            if (GeminiKeyVerifier::isServerBlocked($response)) {
                AppLog::error('ai.server_blocked_by_google', ['model' => $model, 'stage' => 'speech']);
                throw new AIProviderException(GeminiKeyVerifier::SERVER_BLOCKED_MESSAGE);
            }
            if (in_array($response->status(), [401, 403], true)) {
                AppLog::warning('ai.speech_rejected', ['model' => $model, 'status' => $response->status(), 'provider_error' => $response->json('error.message')]);
                throw new AIProviderException('Google rejected the request. Check your API key in Account & usage.');
            }
            if (! $response->successful()) {
                AppLog::warning('ai.speech_failed', ['model' => $model, 'status' => $response->status(), 'provider_error' => $response->json('error.message')]);
                if ($response->status() === 429) {
                    $providerError = (string) $response->json('error.message');
                    $lastError = self::rateLimitMessage($providerError);
                    $limit = ['daily' => self::isDailyLimit($providerError), 'wait' => self::waitSeconds($providerError)];

                    continue;
                }
                $limit = null;
                if ($response->status() === 400 && ! str_contains(strtolower((string) $response->json('error.message')), 'model')) {
                    $lastError = 'Google could not read this request. Try a different voice or simpler text.';
                }

                continue;
            }
            $audio = self::audioFrom($response->json() ?? []);
            if ($audio === null) {
                AppLog::warning('ai.speech_empty', ['model' => $model, 'status' => $response->json('status')]);
                $lastError = 'The AI did not return any speech for this text. Try shorter or simpler text.';
                $limit = null;

                continue;
            }
            $this->usedModel = $model;

            // Unary answers are a WAV file; raw 16-bit PCM gets a header.
            return str_starts_with($audio, 'RIFF') ? $audio : Wav::fromPcm16($audio, self::SAMPLE_RATE);
        }

        // The last model's answer decides: when it was a rate limit, say so (and how long to wait).
        if ($limit !== null) {
            throw new AIQuotaExceededException($lastError, $limit['daily'], $limit['wait']);
        }
        throw new AIProviderException($lastError);
    }

    /**
     * What to tell the user when Google refuses with 429: a used-up daily quota (free tier: a few
     * voices a day) or a short-term limit, with Google's "retry in …" wait when it gives one.
     */
    public static function rateLimitMessage(string $providerError): string
    {
        $seconds = self::waitSeconds($providerError);
        $wait = $seconds !== null ? self::humanWait($seconds) : null;

        if (self::isDailyLimit($providerError)) {
            return 'Your Gemini API key has used its daily limit for AI voices (the free tier allows only a few a day). '
                .($wait ? "Try again in {$wait}" : 'Try again tomorrow')
                .', or turn on billing for the key in Google AI Studio to raise the limit.';
        }

        return 'Google is limiting AI voice requests on your API key right now. '
            .($wait ? "Please try again in {$wait}." : 'Please wait a minute and try again.');
    }

    /** Google's "Please retry in 15m52s" as seconds (952), or null when it gives no wait. */
    public static function waitSeconds(string $providerError): ?int
    {
        if (! preg_match('/retry in (?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?/i', $providerError, $p)) {
            return null;
        }
        $seconds = (int) ceil(((int) ($p[1] ?? 0)) * 3600 + ((int) ($p[2] ?? 0)) * 60 + (float) ($p[3] ?? 0));

        return $seconds > 0 ? $seconds : null;
    }

    /** 952 seconds → "about 16 minutes"; 7500 → "about 2 hours". */
    private static function humanWait(int $seconds): string
    {
        if ($seconds < 90) {
            return 'about a minute';
        }
        if ($seconds < 5400) {
            return 'about '.(int) ceil($seconds / 60).' minutes';
        }

        return 'about '.(int) round($seconds / 3600).' hours';
    }

    private static function isDailyLimit(string $providerError): bool
    {
        return (bool) preg_match('/per day|daily|PerDay/i', $providerError);
    }

    /**
     * The decoded audio of an interaction: the last audio block of its model output (as AI Studio's
     * examples read it), or `output_audio` when the API returns that shorthand.
     */
    public static function audioFrom(array $interaction): ?string
    {
        $data = null;
        foreach ($interaction['steps'] ?? [] as $step) {
            foreach ($step['content'] ?? [] as $part) {
                if (($part['type'] ?? null) === 'audio' && ! empty($part['data'])) {
                    $data = $part['data'];
                }
            }
        }
        $data ??= $interaction['output_audio']['data'] ?? null;
        $bytes = is_string($data) ? base64_decode($data, true) : false;

        return is_string($bytes) && $bytes !== '' ? $bytes : null;
    }

    /**
     * Voices to choose from: Google's live catalogue of prebuilt voices (cached for a day), or the
     * built-in AI Studio list when it can't be read.
     *
     * @return list<array{id: string, name: string, description: string, gender: string|null}>
     */
    public function voices(): array
    {
        $fallback = self::builtInVoices();
        $cached = Cache::get('gemini-tts-voices');
        if (is_array($cached) && $cached !== []) {
            return $cached;
        }
        try {
            $response = $this->request()->timeout(15)->get("{$this->baseUrl}/voices", ['type' => 'prebuilt', 'page_size' => 1000]);
        } catch (\Throwable $e) {
            AppLog::warning('ai.voices_failed', ['error' => $e->getMessage()]);

            return $fallback;
        }
        $voices = $response->successful() ? self::parseVoices($response) : [];
        if ($voices === []) {
            AppLog::warning('ai.voices_failed', ['status' => $response->status()]);

            return $fallback;
        }
        Cache::put('gemini-tts-voices', $voices, now()->addDay());

        return $voices;
    }

    /** @return list<array{id: string, name: string, description: string, gender: string|null}> */
    public static function builtInVoices(): array
    {
        return array_map(fn ($name, $description) => ['id' => $name, 'name' => $name, 'description' => $description, 'gender' => null], array_keys(self::VOICES), self::VOICES);
    }

    /** @return list<array{id: string, name: string, description: string, gender: string|null}> */
    private static function parseVoices(Response $response): array
    {
        $out = [];
        foreach ((array) $response->json('voices', []) as $v) {
            $id = (string) ($v['id'] ?? $v['name'] ?? '');
            // Ids may come as "voices/Kore"; the speech request takes the bare name.
            $id = str_contains($id, '/') ? substr($id, strrpos($id, '/') + 1) : $id;
            if ($id === '' || ! preg_match('/^[A-Za-z0-9_\-]{1,80}$/', $id)) {
                continue;
            }
            $out[$id] = [
                'id' => $id,
                'name' => (string) ($v['display_name'] ?? $v['displayName'] ?? $id),
                'description' => trim((string) ($v['description'] ?? self::VOICES[$id] ?? '')),
                'gender' => isset($v['gender']) ? strtolower((string) $v['gender']) : null,
            ];
        }

        return array_values($out);
    }

    private function request(): PendingRequest
    {
        return Http::acceptJson()
            ->withHeaders(['x-goog-api-key' => $this->apiKey])
            // Busy or short-term limits are retried; a used-up daily quota is not (it would only fail again).
            ->retry(2, fn (int $attempt) => $attempt * 3000, fn ($e) => GeminiQuota::shouldRetry($e), throw: false);
    }
}
