<?php

namespace App\Services\AI;

use App\Exceptions\AIProviderException;

/**
 * Writing help for the video editor: script conversion, translation, scripts, titles and highlights.
 *
 * Implementations: GeminiTextAssistant (the user's key), FakeTextAssistant (tests, local runs without a key).
 * Every method throws AIProviderException with a user-safe message when no answer could be had.
 */
interface TextAssistantInterface
{
    /** The model that answered the last request, for usage records. */
    public function model(): ?string;

    /**
     * Singlish (Sinhala written in English letters, "kohomada") → Sinhala script, one line per line.
     *
     * @param  list<string>  $lines
     * @return list<string>
     *
     * @throws AIProviderException
     */
    public function singlishToSinhala(array $lines): array;

    /**
     * Translates every line into `$to` ('si', 'en' or 'ta'), one line per line.
     *
     * @param  list<string>  $lines
     * @return list<string>
     *
     * @throws AIProviderException
     */
    public function translate(array $lines, string $to): array;

    /**
     * A video script, as short spoken lines.
     *
     * @return list<string>
     *
     * @throws AIProviderException
     */
    public function script(string $topic, string $language, int $seconds, string $tone): array;

    /**
     * Title ideas for a video, from its transcript or a description.
     *
     * @return list<string>
     *
     * @throws AIProviderException
     */
    public function titles(string $context, string $language): array;

    /**
     * The most interesting moments of a transcript, each `$minSeconds`–`$maxSeconds` long, to cut as
     * Shorts: with a title, why it works, a hook line to show at its start and a 1–10 score.
     *
     * @param  list<array{start: float, end: float, text: string}>  $lines
     * @return list<array{start: float, end: float, title: string, reason: string, hook: string, score: int}>
     *
     * @throws AIProviderException
     */
    public function highlights(array $lines, int $count, int $minSeconds = 5, int $maxSeconds = 60): array;

    /** Answers allowed from autoStyle(). The styles themselves are chosen in the browser (utils/autoStyle.ts). */
    public const AUTO_STYLE_MOODS = ['energetic', 'fun', 'calm', 'cinematic', 'business'];

    public const AUTO_STYLE_ACCENTS = ['yellow', 'lime', 'orange', 'pink', 'cyan'];

    public const AUTO_STYLE_PLACES = ['bottom', 'middle', 'top'];

    public const AUTO_STYLE_BACKGROUNDS = ['dark', 'light', 'busy'];

    /**
     * Reviews a video for auto-style, from its captions and a few still frames (base64 JPEG): the
     * mood, an accent colour, where captions fit (for the video and for each frame), and what each
     * caption is: a 'hook', a 'detail' (with the word to highlight) or 'normal'.
     *
     * @param  list<array{start: float, end: float, text: string}>  $lines
     * @param  list<array{time: float, image: string}>  $frames
     * @return array{mood: string, accent: string, background: string, place: string, frame_places: list<string>, lines: list<array{role: string, key_word: string}>}
     *
     * @throws AIProviderException
     */
    public function autoStyle(array $lines, array $frames): array;
}
