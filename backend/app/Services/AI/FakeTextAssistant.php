<?php

namespace App\Services\AI;

/** Deterministic writing help for tests and local runs without a Gemini key. Output is clearly sample text. */
class FakeTextAssistant implements TextAssistantInterface
{
    public function model(): ?string
    {
        return 'fake';
    }

    public function singlishToSinhala(array $lines): array
    {
        return array_map(fn ($l) => "[සිංහල] {$l}", $lines);
    }

    public function translate(array $lines, string $to): array
    {
        return array_map(fn ($l) => "[{$to}] {$l}", $lines);
    }

    public function script(string $topic, string $language, int $seconds, string $tone): array
    {
        return ["Sample script about {$topic}.", 'Set GEMINI_API_KEY to write real scripts.', 'Thanks for watching!'];
    }

    public function titles(string $context, string $language): array
    {
        return ['Sample title one', 'Sample title two', 'Sample title three'];
    }

    public function highlights(array $lines, int $count, int $minSeconds = 5, int $maxSeconds = 60): array
    {
        return array_slice(array_map(fn ($l) => [
            'start' => (float) $l['start'],
            'end' => (float) $l['end'],
            'title' => mb_substr($l['text'], 0, 40),
            'reason' => 'Sample highlight.',
            'hook' => 'Sample hook',
            'score' => 7,
        ], $lines), 0, $count);
    }

    /** The first line is the hook; lines with a number are details with that number highlighted. */
    public function autoStyle(array $lines, array $frames): array
    {
        return [
            'mood' => 'energetic',
            'accent' => 'yellow',
            'background' => 'dark',
            'place' => 'bottom',
            'frame_places' => array_fill(0, count($frames), 'bottom'),
            'lines' => array_map(function ($line, $i) {
                $number = preg_match('/\S*\d\S*/u', $line['text'], $m) ? GeminiTextAssistant::wordIn($line['text'], $m[0]) : '';

                return ['role' => $i === 0 ? 'hook' : ($number !== '' ? 'detail' : 'normal'), 'key_word' => $number];
            }, $lines, array_keys($lines)),
        ];
    }
}
