<?php

namespace App\Http\Controllers\Api;

use App\Exceptions\AIProviderException;
use App\Exceptions\AIQuotaExceededException;
use App\Http\Controllers\Controller;
use App\Models\UsageRecord;
use App\Models\User;
use App\Services\AI\AIProviderFactory;
use App\Services\AI\GeminiSpeechSynthesizer;
use App\Services\AI\SpeechPartTranscriber;
use App\Services\AI\SpeechSynthesizerInterface;
use App\Services\Caption\EnglishWords;
use App\Services\Caption\ScriptAligner;
use App\Services\Caption\SinhalaScriptRepair;
use App\Services\Usage\UsageService;
use App\Support\AppLog;
use App\Support\Wav;
use App\Traits\ApiResponseTrait;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * AI tools for the in-browser video editor. The editor keeps media on the user's computer, so it
 * sends only what each tool needs: short WAV parts of the timeline's sound, or text.
 */
class VideoEditorAiController extends Controller
{
    use ApiResponseTrait;

    /** Longest audio part accepted in one request; the editor sends ~30 s parts. */
    public const MAX_PART_SECONDS = 180;

    /** Lines sent to the text model in one request. */
    private const TEXT_BATCH = 150;

    /** Still frames accepted for one auto-style review. */
    public const MAX_STYLE_FRAMES = 8;

    public function __construct(
        private AIProviderFactory $providers,
        private UsageService $usage,
    ) {}

    /**
     * Captions for one part of the timeline's sound, with the same Sinhala clean-up as uploaded videos.
     * Times in the answer are relative to the start of the part (after the lead-in silence).
     */
    public function transcribe(Request $request, SpeechPartTranscriber $transcriber): JsonResponse
    {
        $validated = $request->validate([
            'audio' => ['required', 'file', 'mimes:wav', 'max:12288'],
            'language' => ['required', 'string', Rule::in(['si', 'en', 'mixed', 'auto'])],
            'part' => ['required', 'integer', 'min:1', 'max:10000'],
            'lead_in' => ['nullable', 'numeric', 'min:0', 'max:3'],
        ]);
        $user = $request->user();
        $leadIn = (float) ($validated['lead_in'] ?? 0);
        // Transcription plus the optional Flash/review steps (their own budget) can outlast PHP's
        // default limit; a fatal timeout here used to lose the whole part.
        set_time_limit(max(60, (int) config('ai.gemini.timeout', 120) + (int) config('ai.gemini.part_extra_seconds', 90) + 60));

        $path = sys_get_temp_dir().'/editor-part-'.Str::uuid().'.wav';
        $request->file('audio')->move(dirname($path), basename($path));
        try {
            $duration = Wav::duration($path);
            if ($duration <= 0 || $duration > self::MAX_PART_SECONDS) {
                return $this->errorResponse('This audio part could not be read.', 422, ['audio' => ['Send a WAV part of up to '.self::MAX_PART_SECONDS.' seconds.']]);
            }
            $speech = max(0.0, $duration - $leadIn);

            $this->providers->ensureCanCaption($user);
            $this->usage->ensureCaptionMinutesRemain($user, $speech);
            $economy = $this->usage->economyCaptions($user);
            $this->usage->ensureCanRequestAI($user, $economy ? 1 : 2);

            $stats = [];
            $done = $transcriber->transcribe(
                $this->providers->forUser($user),
                $this->providers->refinerForUser($user),
                $this->providers->mixedTranscriberForUser($user),
                $user,
                null,
                ['path' => $path, 'duration' => $duration],
                $validated['language'],
                (int) $validated['part'],
                review: ! $economy,
                stats: $stats,
            );
            $this->usage->record($user, UsageRecord::ACTION_CAPTION_GENERATION, $speech, 'seconds', null, ['source' => 'video-editor', 'part' => (int) $validated['part']]);
            AppLog::info('editor.transcribed', ['user' => $user->id, 'part' => (int) $validated['part'], 'seconds' => round($speech, 1), 'lines' => count($done['lines'])] + $stats);
        } finally {
            @unlink($path);
        }

        $shift = fn (float $t) => round(max(0.0, $t - $leadIn), 3);
        $lines = [];
        foreach ($done['lines'] as $line) {
            if ($line['end'] - $leadIn <= 0 || trim($line['text']) === '') {
                continue;
            }
            $lines[] = [
                'start' => $shift($line['start']),
                'end' => $shift($line['end']),
                'text' => $line['text'],
                'language' => $line['language'],
                'words' => array_map(fn ($w) => ['word' => $w['word'], 'start' => $shift($w['start']), 'end' => $shift($w['end'])], $line['words']),
            ];
        }

        return $this->successResponse(['lines' => $lines, 'language' => $done['result']['language']], 'Part transcribed');
    }

    /** Writing tools: Singlish → Sinhala, translation, scripts, titles and highlights. */
    public function text(Request $request): JsonResponse
    {
        $task = $request->validate(['task' => ['required', Rule::in(['singlish', 'translate', 'script', 'titles', 'highlights'])]])['task'];
        $user = $request->user();
        if ($task !== 'singlish') {
            // Singlish → Sinhala is a typing aid for subtitles (free); the other writing tools are Pro.
            $this->usage->ensureCanUseEditorAi($user);
        }

        $validated = $request->validate(match ($task) {
            'singlish', 'translate' => [
                'lines' => ['required', 'array', 'min:1', 'max:2000'],
                'lines.*' => ['present', 'nullable', 'string', 'max:1000'],
                'to' => [$task === 'translate' ? 'required' : 'nullable', Rule::in(['si', 'en', 'ta'])],
            ],
            'script' => [
                'topic' => ['required', 'string', 'max:2000'],
                'language' => ['required', Rule::in(['si', 'en', 'ta'])],
                'seconds' => ['required', 'integer', 'min:10', 'max:900'],
                'tone' => ['nullable', 'string', 'max:100'],
            ],
            'titles' => [
                'context' => ['required', 'string', 'max:20000'],
                'language' => ['required', Rule::in(['si', 'en', 'ta'])],
            ],
            'highlights' => [
                'transcript' => ['required', 'array', 'min:1', 'max:3000'],
                'transcript.*.start' => ['required', 'numeric', 'min:0'],
                'transcript.*.end' => ['required', 'numeric', 'min:0'],
                'transcript.*.text' => ['required', 'string', 'max:1000'],
                'count' => ['nullable', 'integer', 'min:1', 'max:10'],
                // Shorts: how long each moment should be (seconds).
                'min_seconds' => ['nullable', 'integer', 'min:3', 'max:180'],
                'max_seconds' => ['nullable', 'integer', 'min:5', 'max:180', 'gte:min_seconds'],
            ],
        });

        $assistant = $this->providers->textAssistantForUser($user);
        $ask = function (callable $call) use ($user, $assistant, $task) {
            $this->usage->ensureCanRequestAI($user);
            $answer = $call();
            $this->usage->record($user, UsageRecord::ACTION_AI_REQUEST, 1, 'requests', null, ['provider' => 'editor-'.$task, 'model' => $assistant->model()]);

            return $answer;
        };

        $result = match ($task) {
            'singlish', 'translate' => $this->batched(
                array_map(fn ($l) => (string) $l, $validated['lines']),
                fn (array $batch) => $ask(fn () => $task === 'singlish' ? $assistant->singlishToSinhala($batch) : $assistant->translate($batch, $validated['to'])),
            ),
            'script' => $ask(fn () => $assistant->script($validated['topic'], $validated['language'], (int) $validated['seconds'], (string) ($validated['tone'] ?? ''))),
            'titles' => $ask(fn () => $assistant->titles($validated['context'], $validated['language'])),
            'highlights' => $ask(fn () => $assistant->highlights(
                array_map(fn ($l) => ['start' => (float) $l['start'], 'end' => (float) $l['end'], 'text' => (string) $l['text']], $validated['transcript']),
                (int) ($validated['count'] ?? 5),
                (int) ($validated['min_seconds'] ?? 5),
                (int) ($validated['max_seconds'] ?? 60),
            )),
        };

        return $this->successResponse($task === 'highlights' ? ['moments' => $result] : ['lines' => $result], 'Done');
    }

    /**
     * Auto-style (video editor and Caption Studio): what the video needs from its captions, judged
     * from the caption text and a few small still frames made in the browser. The frames are only
     * passed on to the AI, never stored. The browser turns the answer into styles.
     */
    public function autoStyle(Request $request): JsonResponse
    {
        $user = $request->user();
        $this->usage->ensureCanUseEditorAi($user);
        $validated = $request->validate([
            'lines' => ['required', 'array', 'min:1', 'max:2000'],
            'lines.*.start' => ['required', 'numeric', 'min:0'],
            'lines.*.end' => ['required', 'numeric', 'min:0'],
            'lines.*.text' => ['required', 'string', 'max:1000'],
            'frames' => ['nullable', 'array', 'max:'.self::MAX_STYLE_FRAMES],
            'frames.*.time' => ['required', 'numeric', 'min:0'],
            // Base64 JPEG of a small frame (the browser sends about 50 KB each).
            'frames.*.image' => ['required', 'string', 'max:400000', function (string $attribute, mixed $value, \Closure $fail) {
                $bytes = is_string($value) ? base64_decode($value, true) : false;
                if ($bytes === false || (@getimagesizefromstring($bytes)['mime'] ?? null) !== 'image/jpeg') {
                    $fail('This frame is not a JPEG picture.');
                }
            }],
        ]);
        $lines = array_map(fn ($l) => ['start' => (float) $l['start'], 'end' => (float) $l['end'], 'text' => (string) $l['text']], array_values($validated['lines']));
        $frames = array_map(fn ($f) => ['time' => (float) $f['time'], 'image' => (string) $f['image']], array_values($validated['frames'] ?? []));

        $assistant = $this->providers->textAssistantForUser($user);
        $batches = array_chunk($lines, self::TEXT_BATCH);
        $this->usage->ensureCanRequestAI($user, count($batches));
        $result = null;
        foreach ($batches as $batch) {
            // The look is decided once, with the pictures; later batches only sort their own lines.
            $answer = $assistant->autoStyle($batch, $result === null ? $frames : []);
            $this->usage->record($user, UsageRecord::ACTION_AI_REQUEST, 1, 'requests', null, ['provider' => 'editor-auto-style', 'model' => $assistant->model()]);
            if ($result === null) {
                $result = $answer;
            } else {
                array_push($result['lines'], ...$answer['lines']);
            }
        }

        return $this->successResponse($result, 'Done');
    }

    /** AI voice-over: speech for a text, as a WAV file. */
    public function speech(Request $request): Response|JsonResponse
    {
        $validated = $request->validate([
            'text' => ['required', 'string', 'max:3000'],
            // A prebuilt voice name from the voice list (the live catalogue can hold more than the built-in 30).
            'voice' => ['required', 'string', 'regex:/^[A-Za-z0-9_\-]{1,80}$/'],
            'style' => ['nullable', 'string', 'max:120'],
        ]);

        return $this->voice(
            $request->user(),
            'editor-speech',
            mb_strlen($validated['text']),
            fn (SpeechSynthesizerInterface $synth) => $synth->speak($validated['text'], $validated['voice'], (string) ($validated['style'] ?? '')),
        );
    }

    /**
     * One part of a conversation voice-over: one or two speakers (Gemini's multi-speaker limit) and
     * their lines, as one WAV. Longer casts and scripts are cut into parts by the editor.
     */
    public function dialogue(Request $request): Response|JsonResponse
    {
        $validated = $request->validate([
            'speakers' => ['required', 'array', 'min:1', 'max:'.GeminiSpeechSynthesizer::MAX_DIALOGUE_SPEAKERS],
            'speakers.*.name' => ['required', 'string', 'max:40', 'distinct'],
            'speakers.*.voice' => ['required', 'string', 'regex:/^[A-Za-z0-9_\-]{1,80}$/'],
            'speakers.*.style' => ['nullable', 'string', 'max:120'],
            'turns' => ['required', 'array', 'min:1', 'max:200'],
            'turns.*.speaker' => ['required', 'string', Rule::in(array_column((array) $request->input('speakers', []), 'name'))],
            'turns.*.text' => ['required', 'string', 'max:3000'],
            'turns.*.style' => ['nullable', 'string', 'max:120'],
        ]);
        $characters = array_sum(array_map(fn ($t) => mb_strlen($t['text']), $validated['turns']));
        if ($characters > 3000) {
            throw ValidationException::withMessages(['turns' => 'This conversation part is too long (at most 3000 characters).']);
        }

        return $this->voice(
            $request->user(),
            'editor-dialogue',
            $characters,
            fn (SpeechSynthesizerInterface $synth) => $synth->speakDialogue($validated['speakers'], $validated['turns']),
            ['speakers' => count($validated['speakers'])],
        );
    }

    /**
     * Makes an AI voice and answers with its WAV: checks the plan, picks the key (the platform's
     * while the plan's daily voice cap has room, else the user's own) and records the usage.
     *
     * @param  callable(SpeechSynthesizerInterface): string  $speak
     * @param  array<string, mixed>  $metadata
     */
    private function voice(User $user, string $provider, int $characters, callable $speak, array $metadata = []): Response
    {
        $this->usage->ensureCanUseEditorAi($user);
        [$synth, $onServerKey] = $this->providers->speechFor($user, $characters);
        // On the user's own key with billing on, Google bills them: no daily cap of ours.
        $this->usage->ensureCanRequestAI($user, 1, $onServerKey ? UsageService::KEY_PLATFORM : $this->usage->ownKeySource($user));
        try {
            $wav = $speak($synth);
        } catch (AIQuotaExceededException $e) {
            if ($onServerKey) {
                // Google's limit on the platform's key: not the user's to fix, and not about their key.
                AppLog::error('ai.platform_voice_quota', ['user' => $user->id, 'error' => $e->getMessage()]);
                throw new AIProviderException('AI voices are very busy right now. Please try again in a few minutes.');
            }
            // Shown on Plan & usage until Google said to retry.
            $this->usage->rememberVoiceLimit($user, $e->getMessage(), $e->retryAfterSeconds);
            throw $e;
        }
        if (! $onServerKey) {
            $this->usage->clearVoiceLimit($user);
        }
        $this->usage->recordVoice($user, $provider, $synth->model(), $characters, $onServerKey, $metadata);

        return response($wav, 200, ['Content-Type' => 'audio/wav', 'Cache-Control' => 'no-store']);
    }

    /** The voices for AI voice-overs (AI Studio's catalogue, or the built-in list). */
    /**
     * Lines a script up with the speech of the editor's timeline, exactly like Caption Studio's
     * "Match script to speech": the speech timings come from the editor's AI subtitles (the media
     * stays in the browser), the matching is the studio's ScriptAligner.
     */
    public function alignScript(Request $request, ScriptAligner $aligner): JsonResponse
    {
        $validated = $request->validate([
            'text' => ['required', 'string', 'max:30000'],
            'english_words' => ['sometimes', 'boolean'],
            'language' => ['sometimes', 'string', Rule::in(['si', 'en', 'mixed'])],
            'duration' => ['sometimes', 'numeric', 'min:0', 'max:43200'],
            'speech' => ['required', 'array', 'min:1', 'max:60000'],
            'speech.*.word' => ['required', 'string', 'max:200'],
            'speech.*.start' => ['required', 'numeric', 'min:0'],
            'speech.*.end' => ['required', 'numeric', 'min:0'],
        ]);

        $speech = collect($validated['speech'])
            ->filter(fn ($w) => trim((string) $w['word']) !== '' && (float) $w['end'] >= (float) $w['start'])
            ->map(fn ($w) => ['word' => (string) $w['word'], 'start' => (float) $w['start'], 'end' => (float) $w['end']])
            ->sortBy('start')
            ->values()
            ->all();
        if ($speech === []) {
            return $this->errorResponse('There are no speech timings yet. Generate subtitles first, then import your script to match them.', 422, ['code' => ['no_transcript']]);
        }
        $language = $validated['language'] ?? 'si';

        // Same steps as the studio: Sinhala letter repair and common English words, then (optional)
        // English words written in Sinhala letters → English. Best effort; never blocks.
        $text = app(EnglishWords::class)->apply(app(SinhalaScriptRepair::class)->repair($validated['text']));
        $englishApplied = false;
        if ($request->boolean('english_words') && $this->providers->canCaption($request->user())) {
            $paragraphs = preg_split('/(?<=[.!?\n])\s+/u', $text, -1, PREG_SPLIT_NO_EMPTY) ?: [];
            $refiner = $this->providers->refinerForUser($request->user());
            $cleaned = $refiner->refine(array_map(fn ($p) => ['text' => $p, 'language' => 'si'], $paragraphs), $language);
            $englishApplied = $refiner->model() !== null;
            $text = implode(' ', $cleaned);
        }

        $duration = (float) ($validated['duration'] ?? 0) ?: end($speech)['end'];
        $result = $aligner->align($text, $speech, $duration, $language);

        return $this->successResponse([
            'captions' => array_map(fn ($seg) => [
                'start_time' => $seg['start'],
                'end_time' => $seg['end'],
                'text' => $seg['text'],
                'language' => $seg['language'],
                'words' => array_map(fn ($w) => ['word' => $w['word'], 'start' => $w['start'], 'end' => $w['end']], $seg['words']),
            ], $result['segments']),
            'stats' => $result['stats'],
            'english_applied' => $englishApplied,
        ], 'Script aligned');
    }

    public function voices(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        return $this->successResponse(['voices' => $this->providers->speechForUser($user)->voices()], 'Voices');
    }

    /**
     * Runs `$call` over the lines in batches, skipping empty lines (they stay empty).
     *
     * @param  list<string>  $lines
     * @param  callable(list<string>): list<string>  $call
     * @return list<string>
     */
    private function batched(array $lines, callable $call): array
    {
        $out = $lines;
        $filled = array_filter($lines, fn ($l) => trim($l) !== '');
        foreach (array_chunk($filled, self::TEXT_BATCH, true) as $batch) {
            $answer = $call(array_values($batch));
            foreach (array_keys($batch) as $n => $index) {
                $out[$index] = $answer[$n];
            }
        }

        return array_values($out);
    }
}
