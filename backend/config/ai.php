<?php

/*
|--------------------------------------------------------------------------
| AI transcription
|--------------------------------------------------------------------------
|
| provider: 'gemini' (production) or 'fake' (deterministic sample captions).
| When GEMINI_API_KEY is empty outside production, the fake provider is used
| automatically so the app runs end-to-end locally. In production a missing key
| makes caption generation fail with a clear message — it never fabricates text.
|
*/

return [
    'provider' => env('AI_PROVIDER', 'gemini'),

    // Each user brings their own Google AI key (Account & usage). When true, users
    // without a key fall back to GEMINI_API_KEY (the server's key) instead of being
    // asked to add one. Keep false unless the platform pays for everyone's AI usage.
    // Seconds of silence put before the audio sent for transcription (removed again from the
    // timings). Speech models often drop words spoken in the very first instant of a file.
    'audio_lead_in_seconds' => (float) env('AI_AUDIO_LEAD_IN', 1.0),

    'allow_server_key' => (bool) env('AI_ALLOW_SERVER_KEY', false),

    /*
     | Users' own keys on Google's FREE tier (or not known yet). Google allows only a few calls a
     | day per model there (about 20 on Flash models), and resets at midnight Pacific time.
     | A key with billing on ("paid", see GeminiKeyVerifier::detectTier) has no daily AI cap of
     | ours — Google bills its owner — while the plan's monthly limits still apply.
     |
     | economy: one Gemini call per ~30 s audio part instead of two (the transcription is used as
     |   heard; the Flash mixed-script pass and the listening review are skipped), so a free key
     |   captions about twice as much before Google says no.
     | caption_minutes_per_day: captioning on such a key per Google day (null = no cap).
     */
    'free_key' => [
        'economy' => (bool) env('AI_FREE_KEY_ECONOMY', true),
        'caption_minutes_per_day' => env('AI_FREE_KEY_CAPTION_MINUTES_PER_DAY', 5) === null ? null : (int) env('AI_FREE_KEY_CAPTION_MINUTES_PER_DAY', 5),
    ],

    // Where users create a key (linked from the Account page).
    'key_help_url' => 'https://aistudio.google.com/app/api-keys',

    'gemini' => [
        'api_key' => env('GEMINI_API_KEY'),
        // Speech → timed words. Purpose-built transcription model (Interactions API).
        'transcribe_model' => env('GEMINI_TRANSCRIBE_MODEL', 'gemini-3.5-transcribe'),
        // Text model: caption cleanup/punctuation/formatting, and the fallback transcriber
        // when the transcription model is unavailable. GEMINI_MODEL is the legacy name.
        'model' => env('GEMINI_TEXT_MODEL', env('GEMINI_MODEL', 'gemini-3.8-flash')),
        // Run the text model over transcribed captions (punctuation, spacing, Sinhala Unicode
        // fixes). Never changes timing; the raw transcript is always kept.
        'caption_cleanup' => (bool) env('GEMINI_CAPTION_CLEANUP', true),
        // Clean-up is optional polish: give up quickly when the text model is slow.
        'cleanup_timeout' => (int) env('GEMINI_CLEANUP_TIMEOUT', 45),
        // Mixed-script transcription (like sincap.cc / AutoSubs-Gemini): a prompted Flash model writes
        // each ~30 s part's words, Sinhala in Sinhala letters and English in English letters; the
        // transcribe model above only supplies the word timings these words are lined up with.
        'mixed_transcription' => (bool) env('GEMINI_MIXED_TRANSCRIPTION', true),
        'mixed_models' => array_values(array_filter(array_map('trim', explode(',', (string) env('GEMINI_MIXED_MODELS', 'gemini-3.5-flash,gemini-3.6-flash'))))),
        'mixed_timeout' => (int) env('GEMINI_MIXED_TIMEOUT', 60),
        // Flash's text is used only when it has at least this share of the words the timing model
        // heard, and doesn't stop more than this many seconds before the speech ends.
        'mixed_min_words' => (float) env('GEMINI_MIXED_MIN_WORDS', 0.8),
        'mixed_max_tail_gap' => (float) env('GEMINI_MIXED_MAX_TAIL_GAP', 3.0),
        // Seconds per audio part for the optional Flash and listening-review steps together.
        'part_extra_seconds' => (int) env('GEMINI_PART_EXTRA_SECONDS', 90),
        // Listening review: after each audio part is transcribed, the text model hears that part
        // and corrects its lines (misheard Sinhala, English words, missing words).
        'caption_review' => (bool) env('GEMINI_CAPTION_REVIEW', true),
        'review_timeout' => (int) env('GEMINI_REVIEW_TIMEOUT', 60),
        'review_max_bytes' => (int) env('GEMINI_REVIEW_MAX_BYTES', 8 * 1024 * 1024),
        // Label speakers (spk_1, spk_2 …) in the transcript.
        'diarization' => (bool) env('GEMINI_DIARIZATION', true),
        // Audio is transcribed and reviewed in parts of about this many seconds, cut at natural
        // pauses. Short parts are more accurate (fewer skipped/misheard words) and each one is
        // reviewed against its own audio before moving on. Max 1800 (30 min per request).
        'transcribe_chunk_seconds' => (int) env('GEMINI_TRANSCRIBE_CHUNK_SECONDS', 30),
        // Text to speech for AI voice-overs in the video editor (Interactions API, AI Studio's voices).
        // 3.8 Flash TTS speaks Sinhala, Tamil and English; Flash-Lite TTS is tried when it fails.
        'tts_model' => env('GEMINI_TTS_MODEL', 'gemini-3.8-flash-tts'),
        // Tried in order when the voice model is busy, rate-limited or returns no audio (comma-separated).
        // GEMINI_TTS_FALLBACK_MODEL is the old single-model name.
        'tts_fallback_models' => array_values(array_filter(array_map('trim', explode(',', (string) env('GEMINI_TTS_FALLBACK_MODELS', env('GEMINI_TTS_FALLBACK_MODEL', 'gemini-3.8-flash-lite-tts,gemini-2.5-flash-preview-tts')))))),
        // Google's free-tier allowance of AI voices per day for each speech model (shown on Plan & usage).
        'tts_free_daily_limit' => (int) env('GEMINI_TTS_FREE_DAILY_LIMIT', 10),
        // Verify sends one tiny request to this model, which has no free-tier quota: a free-tier key is
        // refused with a "-FreeTier" 429 (limit 0), a key with billing gets an answer (a fraction of a
        // cent on its owner's bill). Empty = don't probe; the tier is then learnt from the first 429.
        'tier_probe_model' => env('GEMINI_TIER_PROBE_MODEL', 'gemini-pro-latest'),
        'base_url' => env('GEMINI_BASE_URL', 'https://generativelanguage.googleapis.com/v1beta'),
        'upload_url' => env('GEMINI_UPLOAD_URL', 'https://generativelanguage.googleapis.com/upload/v1beta'),
        // Seconds to wait for one model's answer. A 2–3 minute video normally takes well under a minute; overloads are retried by the job.
        'timeout' => (int) env('GEMINI_TIMEOUT', 120),
        // Tried in order when the main model is overloaded or times out (comma-separated).
        'fallback_models' => array_values(array_filter(array_map('trim', explode(',', (string) env('GEMINI_FALLBACK_MODELS', 'gemini-flash-latest,gemini-flash-lite-latest,gemini-2.5-flash'))))),
        // Model "thinking" for transcription: low (fast, default), high, or default (model's own).
        'thinking' => env('GEMINI_THINKING', 'low'),
        // Audio up to this size is sent inline; larger files use the Files API.
        'inline_max_bytes' => (int) env('GEMINI_INLINE_MAX_BYTES', 15 * 1024 * 1024),
        'max_output_tokens' => (int) env('GEMINI_MAX_OUTPUT_TOKENS', 65536),
        // Ask Gemini for per-word timings (slower, larger responses). When false, word timings
        // for karaoke/highlight effects are estimated from each caption line.
        'word_timings' => (bool) env('GEMINI_WORD_TIMINGS', false),
    ],

    // Final correction pass over generated captions (the platform's key, for every user):
    // Sinhala spelling and English words written in English letters. Off when the key is empty.
    'openai' => [
        'api_key' => env('OPENAI_API_KEY'),
        'caption_correction' => (bool) env('OPENAI_CAPTION_CORRECTION', true),
        'model' => env('OPENAI_MODEL', 'gpt-5.5'),
        // Reasoning models only (gpt-5 family); leave empty for models without reasoning.
        'reasoning_effort' => env('OPENAI_REASONING_EFFORT', 'low'),
        'timeout' => (int) env('OPENAI_TIMEOUT', 60),
        'base_url' => env('OPENAI_BASE_URL', 'https://api.openai.com/v1'),
    ],
];
