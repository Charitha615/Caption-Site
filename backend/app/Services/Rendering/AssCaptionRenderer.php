<?php

namespace App\Services\Rendering;

use App\Services\Caption\CaptionStyleNormalizer;

/**
 * CaptionRenderer: converts structured, styled captions into an ASS (Advanced
 * SubStation Alpha) script that FFmpeg's libass filter burns into the video.
 *
 * It mirrors the browser preview (frontend CaptionBox / captionStyle.ts):
 *  - Style units are 1080p reference units, scaled by min(W, H) / 1080.
 *  - Each caption is drawn in up to three layers, like the preview's layered DOM:
 *      0 background box (BorderStyle 4: one padded box per caption, like the preview)
 *      1 shadow (offset + gaussian blur of the outlined text)
 *      2 text with an outside stroke
 *  - Mixed Sinhala/English text is split into script runs, each switching to its
 *    own font (\fn) at a size corrected for that font's metrics, matching the CSS
 *    stack "<English font>, <Sinhala font>". libass shapes runs with HarfBuzz, so
 *    Sinhala conjuncts (ශ්‍රී, ක්‍ෂ) render correctly.
 *  - Timed animations become sequences of events: karaoke/word-box per word,
 *    typewriter per grapheme (layout stays fixed because hidden text is kept, as
 *    in the preview).
 *
 * Requires libass ≥ 0.17 (BorderStyle 4). Known differences from the preview
 * (libass limits): box corners are square (border radius is not rendered) and
 * custom line height is not applied.
 */
class AssCaptionRenderer
{
    protected const SINHALA_RE = '/[\x{0D80}-\x{0DFF}]/u';

    protected const ZWJ = "\u{200D}";

    protected const AL_LAKUNA = "\u{0DCA}";

    protected const ANCHORS = [
        'top-left' => 7, 'top-center' => 8, 'top-right' => 9,
        'mid-left' => 4, 'center' => 5, 'mid-right' => 6,
        'bottom-left' => 1, 'bottom-center' => 2, 'bottom-right' => 3,
    ];

    /** Cascade line transition timing — keep equal to frontend utils/cascade.ts. */
    public const CASCADE_MAX_FADE = 0.22;

    public const CASCADE_MAX_STAGGER = 0.06;

    /** Reveal line transition: seconds each word takes to fade in — keep equal to frontend utils/cascade.ts. */
    public const REVEAL_FADE = 0.12;

    public function __construct(
        protected CaptionStyleNormalizer $normalizer,
        protected FontRegistry $fonts,
    ) {}

    /**
     * @param  array<int, array{start: float, end: float, text: string, language?: string, words?: ?array, style_override?: ?array, key_word?: string|false|null}>  $captions
     * @param  array  $style  global (project) style
     * @param  ?string  $watermark  small brand mark shown for the whole video (free plan), e.g. "සිංSub"
     * @param  float  $duration  video length in seconds, for the watermark (0 = unknown)
     */
    public function render(array $captions, array $style, int $width, int $height, ?string $watermark = null, float $duration = 0): string
    {
        $global = $this->normalizer->normalize($style);
        $scale = min($width, $height) / 1080;

        $lines = [];
        $captions = $this->oneAtATime($captions);
        foreach ($captions as $caption) {
            $text = $this->cleanText((string) ($caption['text'] ?? ''));
            $start = (float) ($caption['start'] ?? 0);
            $end = (float) ($caption['end'] ?? 0);
            $until = (float) $caption['visible_until'];
            if ($text === '' || $end <= $start || $until <= $start) {
                continue;
            }
            $resolved = $this->normalizer->resolve($global, $caption['style_override'] ?? null);
            // The caption's own key word choice travels with its style (not a style setting).
            $resolved['keyWord'] = $caption['key_word'] ?? null;
            $words = $caption['words'] ?? null;
            if (($resolved['textTransform'] ?? 'none') === 'uppercase') {
                // Sinhala has no letter case, so only English/Latin letters change.
                $text = mb_strtoupper($text, 'UTF-8');
                $words = is_array($words) ? array_map(fn ($w) => array_merge($w, array_map(fn ($v) => is_string($v) ? mb_strtoupper($v, 'UTF-8') : $v, array_intersect_key($w, ['text' => 1, 'word' => 1]))), $words) : $words;
            }
            array_push($lines, ...$this->captionEvents($text, $start, $end, $words, $resolved, $width, $height, $scale, $until));
        }

        if ($watermark !== null && trim($watermark) !== '') {
            $lines[] = $this->watermarkEvent($watermark, $width, $height, $scale, $duration);
        }

        return $this->header($width, $height, $global).implode("\n", $lines)."\n";
    }

    /**
     * Like the editor preview, only one caption shows at a time: when captions overlap, the one
     * that started last wins (frontend findCaptionIndexAt). Each caption therefore ends where the
     * next one starts. Without this, styles that stay fully visible to their end (Bold, Pop, …)
     * showed the old and the new line on top of each other for a moment.
     *
     * @param  list<array<string, mixed>>  $captions
     * @return list<array<string, mixed>> sorted by start, each with `visible_until`
     */
    protected function oneAtATime(array $captions): array
    {
        // Only lines that will be drawn can take over from the one before.
        $captions = array_filter($captions, fn ($c) => $this->cleanText((string) ($c['text'] ?? '')) !== '' && (float) ($c['end'] ?? 0) > (float) ($c['start'] ?? 0));
        $order = array_keys($captions);
        // By start; equal starts keep their order, so the later one wins (as in the preview).
        usort($order, fn ($a, $b) => [(float) ($captions[$a]['start'] ?? 0), $a] <=> [(float) ($captions[$b]['start'] ?? 0), $b]);
        $sorted = array_values(array_map(fn ($i) => $captions[$i], $order));
        foreach ($sorted as $i => &$caption) {
            $end = (float) ($caption['end'] ?? 0);
            $next = $sorted[$i + 1]['start'] ?? null;
            $caption['visible_until'] = $next === null ? $end : min($end, (float) $next);
        }
        unset($caption);

        return $sorted;
    }

    /**
     * A small, semi-transparent mark in the bottom-right corner for the whole video, on its own
     * top layer so captions never cover it. libass shapes the Sinhala letters like the captions.
     */
    protected function watermarkEvent(string $text, int $w, int $h, float $scale, float $duration): string
    {
        $size = max(14, round(30 * $scale));
        $margin = (int) round(max(12, 28 * $scale));
        // Unknown length: long enough for any video the plans allow.
        $end = $duration > 0 ? $duration + 1 : 6 * 3600;

        return sprintf(
            'Dialogue: 99,%s,%s,Watermark,,0000,0000,0000,,{\an3\pos(%d,%d)\fs%s\bord%s\1a&H55&\3a&H99&}%s',
            $this->time(0), $this->time($end), $w - $margin, $h - $margin, $this->num($size), $this->num(max(1, 2 * $scale)), $this->escape($text),
        );
    }

    /* ------------------------------------------------------------------ events */

    protected function captionEvents(string $text, float $start, float $end, ?array $words, array $s, int $w, int $h, float $scale, ?float $visibleUntil = null): array
    {
        if (($s['hook'] ?? 'none') !== 'none') {
            return $this->hookEvents($text, $start, $end, $words, $s, $w, $h, $scale, $visibleUntil ?? $end);
        }
        $fontPx = $s['fontSize'] * $scale;
        $padX = $s['padding'] * $scale;
        $padY = $s['padding'] * 0.6 * $scale;
        $stroke = $s['outlineWidth'] * $scale;

        // Anchor point of the *outer* box (incl. padding), like the preview; libass anchors the text.
        [$vertical, $horizontal] = $this->anchorParts($s['alignMatrix']);
        $x = $s['positionX'] / 100 * $w + match ($horizontal) {
            'left' => $padX, 'right' => -$padX, default => 0
        };
        $y = $s['positionY'] / 100 * $h + match ($vertical) {
            'top' => $padY, 'bottom' => -$padY, default => 0
        };

        // Wrapping width = maxWidth% of the frame minus padding, centred on the anchor.
        $wrapWidth = max($fontPx * 2, $s['maxWidth'] / 100 * $w - 2 * $padX);
        $margin = (int) max(0, round(($w - $wrapWidth) / 2));

        // Horizontal extent the text can occupy (for the wipe's clip), with room for padding, stroke and glow.
        $left = $x - match ($horizontal) {
            'left' => 0, 'right' => $wrapWidth, default => $wrapWidth / 2
        } - $padX - $fontPx;
        $right = $left + $wrapWidth + 2 * $padX + 2 * $fontPx;

        $common = [
            'an' => self::ANCHORS[$s['alignMatrix']] ?? 2,
            'x' => $x,
            'y' => $y,
            'margin' => $margin,
            'entrance' => $this->entrance($s['animation'], $fontPx, $left, $right, $h),
            // Timing (word frames, fades) follows the caption's own end; it is only cut off sooner.
            'cut' => $visibleUntil ?? $end,
        ];

        $base = sprintf('\fsp%s', $this->num($s['letterSpacing'] * $scale));
        $runs = $this->scriptRuns($text);
        $events = [];
        // Plain text of a layer; with a key word it goes word by word (bigger key word, own colour on the text layer).
        $hasKeyword = $this->keywordIndex($text, $s) >= 0;
        $plain = fn (bool $keyColour) => $hasKeyword ? $this->wordMarkup($text, -1, $s, $scale, '', '', null, $keyColour) : $this->markup($runs, $s, $scale);

        // Layer 0 — background box.
        if ($s['backgroundOpacity'] > 0) {
            // BorderStyle 4 (libass ≥ 0.17): one box around the whole event, like the preview's box.
            $tags = $base.sprintf(
                '\bord0\xbord%s\ybord%s\shad0\1a&HFF&\3a&HFF&\4c%s\4a%s',
                $this->num($padX), $this->num($padY), $this->color($s['backgroundColor']), $this->alpha($s['backgroundOpacity']),
            );
            $events[] = $this->dialogue(0, 'Box', $start, $end, $common, $tags, $plain(false));
        }

        // Layer 1 — shadow (blurred copy of the outlined text, offset).
        $hasShadow = $s['shadowOpacity'] > 0 && ($s['shadowBlur'] > 0 || $s['shadowOffsetX'] != 0 || $s['shadowOffsetY'] != 0);
        $shadowCommon = $common;
        $shadowCommon['x'] += $s['shadowOffsetX'] * $scale;
        $shadowCommon['y'] += $s['shadowOffsetY'] * $scale;
        $shadowTags = $base.sprintf(
            '\1c%1$s\3c%1$s\1a%2$s\3a%2$s\bord%3$s\shad0\blur%4$s',
            $this->color($s['shadowColor']), $this->alpha($s['shadowOpacity']), $this->num($stroke), $this->num($s['shadowBlur'] * $scale / 2),
        );

        // Layer 2 — text with outside stroke.
        $textTags = $base.sprintf(
            '\1c%s\1a&H00&\3c%s\3a&H00&\bord%s\shad0',
            $this->color($s['textColor']), $this->color($s['outlineColor']), $this->num($stroke),
        );

        $frames = match ($s['animation']) {
            'karaoke', 'highlight' => $this->wordFrames($text, $start, $end, $words),
            'typewriter' => $this->typewriterFrames($text, $start, $end),
            default => [['start' => $start, 'end' => $end, 'word' => -1, 'visible' => null]],
        };

        // Line transitions, per word: cascade fades in first → last and out last → first;
        // reveal shows each word as it is spoken.
        $cascade = $s['animation'] === 'typewriter' ? null : match ($s['lineTransition'] ?? 'none') {
            'cascade' => $this->cascadeWindows(count($this->tokens($text)), $start, $end),
            'reveal' => $this->revealWindows($this->wordTimings($text, $start, $end, $words), $start, $end),
            default => null,
        };
        $shadowAlpha = 255 - (int) round(max(0, min(100, $s['shadowOpacity'])) / 100 * 255);
        $fadeFor = fn (array $f, array $targets, ?int $onlyWord = null) => $cascade === null ? null
            : fn (int $word) => $onlyWord === null || $onlyWord === $word ? $this->cascadeTags($cascade[$word] ?? null, $f['start'], $f['end'], $targets) : '';

        // Keep font metrics and stroke width constant across all word frames so
        // text alignment and line layout stay 100% rock-solid without horizontal shifts.
        foreach ($frames as $i => $f) {
            $entrance = $i === 0;
            if ($hasShadow) {
                $markup = match (true) {
                    $f['visible'] !== null => $this->typewriterMarkup($text, $f['visible'], $s, $scale),
                    $cascade !== null => $this->wordMarkup($text, -1, $s, $scale, '', '', $fadeFor($f, ['1a' => $shadowAlpha, '3a' => $shadowAlpha]), false),
                    default => $plain(false),
                };
                $events[] = $this->dialogue(1, 'Text', $f['start'], $f['end'], $shadowCommon, $shadowTags, $markup, $entrance);
            }
            $textFade = $fadeFor($f, ['1a' => 0, '3a' => 0]);
            $markup = match (true) {
                $f['visible'] !== null => $this->typewriterMarkup($text, $f['visible'], $s, $scale),
                $f['word'] >= 0 && $s['animation'] === 'karaoke' => $this->wordMarkup($text, $f['word'], $s, $scale, sprintf('\1c%s', $this->color($s['highlightColor'])), sprintf('\1c%s', $this->color($s['textColor'])), $textFade),
                $f['word'] >= 0 && $s['animation'] === 'highlight' => $this->wordMarkup($text, $f['word'], $s, $scale, sprintf('\1c%s\3c%s\bord%s', $this->color($s['highlightTextColor'] ?? '#000000'), $this->color($s['highlightColor']), $this->num($stroke)), sprintf('\1c%s\3c%s\bord%s', $this->color($s['textColor']), $this->color($s['outlineColor']), $this->num($stroke)), $textFade),
                $cascade !== null => $this->wordMarkup($text, -1, $s, $scale, '', '', $textFade),
                default => $plain(true),
            };
            if ($f['word'] >= 0 && $s['animation'] === 'highlight') {
                // Word box: a Box-style event where only the active word's box is opaque.
                $boxMarkup = $this->wordMarkup($text, $f['word'], $s, $scale, '\3a&H00&', '\3a&HFF&', $fadeFor($f, ['3a' => 0], $f['word']), false);
                $hlTags = $base.sprintf('\bord0\xbord%1$s\ybord%2$s\shad0\1a&HFF&\3c%3$s\3a&HFF&\4a&HFF&', $this->num(0.14 * $fontPx), $this->num(0.08 * $fontPx), $this->color($s['highlightColor']));
                $events[] = $this->dialogue(1, 'WordBox', $f['start'], $f['end'], $common, $hlTags, $boxMarkup, false);
            }
            $events[] = $this->dialogue(2, 'Text', $f['start'], $f['end'], $common, $textTags, $markup, $entrance);
        }

        return array_values(array_filter($events, fn (string $e) => $e !== ''));
    }

    /**
     * A hook layout (words stacked like a poster): every row is placed on its own. Boxes, circles
     * and underlines are vector drawings, so they match the preview's shapes, tilt and wipe.
     *
     * @return list<string>
     */
    protected function hookEvents(string $text, float $start, float $end, ?array $words, array $s, int $w, int $h, float $scale, float $until): array
    {
        $timings = $this->wordTimings($text, $start, $end, $words);
        $spoken = array_map(fn ($token, $t) => ['text' => $token, 'start' => $t['start']], $this->tokens($text), $timings);
        $layout = HookLayout::build($spoken, $start, $end, $s, $s['maxWidth'] / 100 * $w / $scale, fn (string $t) => $this->textWidth($t, $s));
        if ($layout === null) {
            return [];
        }

        // The block's top middle on the video; from there everything is in reference units.
        [$vertical, $horizontal] = $this->anchorParts($s['alignMatrix']);
        $ox = $s['positionX'] / 100 * $w + match ($horizontal) {
            'left' => 1, 'right' => -1, default => 0
        } * $layout['width'] / 2 * $scale;
        $oy = $s['positionY'] / 100 * $h - match ($vertical) {
            'top' => 0, 'bottom' => 1, default => 0.5
        } * $layout['height'] * $scale;
        $shape = fn (array $polygons) => implode(' ', array_map(fn ($points) => 'm '.implode(' l ', array_map(
            // \p4: coordinates in 1/8 px.
            fn ($p) => round(($ox + $p[0] * $scale) * 8).' '.round(($oy + $p[1] * $scale) * 8), $points)), $polygons));

        $events = [];
        // `$from` is when the piece appears; everything fades out together at the caption's end.
        $add = function (int $layer, float $from, int $fadeIn, string $tags, string $body) use (&$events, $end, $until) {
            $to = min($end, $until);
            if ((int) round($to * 100) <= (int) round($from * 100)) {
                return;
            }
            $ms = (int) round(($end - $from) * 1000);
            $fade = sprintf('\fade(%d,0,255,0,%d,%d,%d)', $fadeIn > 0 ? 255 : 0, $fadeIn, max($fadeIn, $ms - (int) (HookLayout::OUT * 1000)), $ms);
            $events[] = sprintf('Dialogue: %d,%s,%s,Text,,0000,0000,0000,,{%s%s}%s', $layer, $this->time($from), $this->time($to), $tags, $fade, $body);
        };
        $wipe = fn (float $left, float $right, float $seconds) => sprintf(
            '\clip(%1$d,0,%1$d,%3$d)\t(0,%4$d,\clip(%1$d,0,%2$d,%3$d))',
            floor($ox + $left * $scale), ceil($ox + $right * $scale), $h, round($seconds * 1000),
        );
        $drawing = fn (string $color) => sprintf('\an7\pos(0,0)\1c%s\bord0\shad0\p4', $this->color($color));

        $in = (int) round(HookLayout::ROW_IN * 1000);
        foreach ($layout['rows'] as $i => $r) {
            // Later rows lie on top (a sticker overlaps the word above it).
            $layer = 2 + $i * 3;
            $boxed = $r['box'] !== null;
            $clip = $boxed ? $wipe($r['left'], $r['right'], HookLayout::ROW_IN) : '';
            if ($boxed) {
                $add($layer, $r['start'], 0, $drawing($r['box']['color']).$clip, $shape([HookLayout::box($r)]));
            }
            foreach ($r['lines'] as $line) {
                $runs = $this->scriptRuns($line['text']);
                $body = $this->markup($runs, ['fontSize' => $r['size']] + $s, $scale);
                $dy = $line['dy'] + $this->baselineShift($runs, $s) * $r['size'];
                $place = function (float $dx, float $down) use ($r, $dy, $ox, $oy, $scale, $boxed, $in, $clip) {
                    [$x, $y] = HookLayout::turn($r, 0, $dy);

                    return sprintf('\an5\q2\pos(%s,%s)\frz%s\shad0', $this->num($ox + ($x + $dx) * $scale), $this->num($oy + ($y + $down) * $scale), $this->num(0 - $r['rot']))
                        .($boxed ? $clip : sprintf('\fscx125\fscy125\t(0,%d,0.5,\fscx100\fscy100)', $in));
                };
                $stroke = $boxed ? 0 : $s['outlineWidth'] * $scale;
                if (! $boxed) {
                    $blurred = fn (string $color, float $opacity, float $blur) => sprintf('\1c%1$s\3c%1$s\1a%2$s\3a%2$s\bord%3$s\blur%4$s', $this->color($color), $this->alpha($opacity), $this->num($stroke), $this->num($blur * $scale / 2));
                    if ($r['glow'] > 0) {
                        $add($layer, $r['start'], $in, $place(0, 0).$blurred($r['color'], 100, $r['glow']), $body);
                    }
                    if ($s['shadowOpacity'] > 0) {
                        $add($layer, $r['start'], $in, $place($s['shadowOffsetX'], $s['shadowOffsetY']).$blurred($s['shadowColor'], $s['shadowOpacity'], $s['shadowBlur']), $body);
                    }
                }
                $add($layer + 1, $r['start'], $boxed ? 0 : $in, $place(0, 0).sprintf('\1c%s\3c%s\bord%s', $this->color($r['color']), $this->color($s['outlineColor']), $this->num($stroke)), $body);
            }
            if ($r['decor'] !== null) {
                $d = $r['decor'];
                $add($layer + 2, $r['start'] + HookLayout::DECOR_DELAY, 0, $drawing($d['color']).$wipe($d['left'], $d['right'], HookLayout::DECOR_IN), $shape($d['polygons']));
            }
        }

        return $events;
    }

    /** A text's width in font sizes (em), each script in its own font. */
    protected function textWidth(string $text, array $s): float
    {
        $sum = 0.0;
        foreach ($this->scriptRuns($text) as $run) {
            $family = $this->fonts->family($run['script'] === 'sinhala' ? $s['fontFamily'] : $s['englishFontFamily'], $run['script']);
            $sum += $this->fonts->runWidth($family, (int) $s['fontWeight'], $s['fontStyle'] === 'italic', $run['text']);
        }

        return $sum;
    }

    /**
     * How far below a line's middle \an5 text must be placed (em) so its baseline lands on
     * HookLayout::BASELINE: libass centres the line box, whose ascent and descent depend on the fonts.
     */
    protected function baselineShift(array $runs, array $s): float
    {
        $ascent = $descent = 0.0;
        foreach ($runs as $run) {
            [$a, $d] = $this->fonts->verticalMetrics($this->fonts->family($run['script'] === 'sinhala' ? $s['fontFamily'] : $s['englishFontFamily'], $run['script']));
            $ascent = max($ascent, $a);
            $descent = max($descent, $d);
        }

        return HookLayout::BASELINE - ($ascent - $descent) / 2;
    }

    /** One event line, or '' when it falls after the caption is cut off. */
    protected function dialogue(int $layer, string $style, float $start, float $end, array $c, string $tags, string $text, bool $withEntrance = true): string
    {
        $end = min($end, (float) ($c['cut'] ?? $end));
        if ((int) round($end * 100) <= (int) round(max(0, $start) * 100)) { // nothing left at ASS (centisecond) precision
            return '';
        }
        $entrance = $withEntrance ? $c['entrance'] : ['tags' => '', 'dy' => 0];
        $pos = $entrance['dy'] != 0
            ? sprintf('\move(%s,%s,%s,%s,0,%d)', $this->num($c['x']), $this->num($c['y'] + $entrance['dy']), $this->num($c['x']), $this->num($c['y']), $entrance['moveMs'])
            : sprintf('\pos(%s,%s)', $this->num($c['x']), $this->num($c['y']));

        return sprintf(
            'Dialogue: %d,%s,%s,%s,,%04d,%04d,0000,,{\an%d%s%s%s}%s',
            $layer, $this->time($start), $this->time($end), $style, $c['margin'], $c['margin'],
            $c['an'], $pos, $entrance['tags'], $tags, $text,
        );
    }

    /**
     * Entrance animations equivalent to the preview's CSS keyframes. `$left`/`$right` bound the
     * text horizontally, for the wipe's clip.
     */
    protected function entrance(string $animation, float $fontPx, float $left = 0, float $right = 0, int $height = 0): array
    {
        return match ($animation) {
            'fade' => ['tags' => '\fad(280,0)', 'dy' => 0],
            'pop' => ['tags' => '\fad(170,0)\fscx60\fscy60\t(0,230,0.6,\fscx104\fscy104)\t(230,340,\fscx100\fscy100)', 'dy' => 0],
            // Bursts in from big (CSS cap-zoom).
            'zoom' => ['tags' => '\fad(180,0)\fscx135\fscy135\t(0,260,0.5,\fscx100\fscy100)', 'dy' => 0],
            // Turns into place from a slight clockwise tilt (ASS \frz is counter-clockwise; CSS cap-tilt).
            'tilt' => ['tags' => '\fad(200,0)\frz-9\t(0,320,0.6,\frz0)', 'dy' => 0],
            // Revealed left to right (CSS cap-wipe).
            'wipe' => ['tags' => sprintf('\clip(%1$s,0,%1$s,%3$d)\t(0,420,0.7,\clip(%1$s,0,%2$s,%3$d))', $this->num($left), $this->num($right), $height), 'dy' => 0],
            'bounce' => ['tags' => '\fad(160,0)', 'dy' => -0.6 * $fontPx, 'moveMs' => 360],
            'slide' => ['tags' => '\fad(240,0)', 'dy' => 0.4 * $fontPx, 'moveMs' => 320],
            default => ['tags' => '', 'dy' => 0],
        };
    }

    /* ------------------------------------------------------------ timed frames */

    /** Word timings from transcript data, or estimated by token length (same as the editor). */
    public function wordTimings(string $text, float $start, float $end, ?array $words): array
    {
        $tokens = $this->tokens($text);
        if (is_array($words) && count($words) === count($tokens) && count($tokens) > 0) {
            return array_map(fn ($w) => ['start' => (float) $w['start'], 'end' => (float) $w['end']], array_values($words));
        }
        $weights = array_map(fn ($t) => max(1, mb_strlen($t)), $tokens);
        $total = array_sum($weights) ?: 1;
        $cursor = $start;
        $out = [];
        foreach ($weights as $wgt) {
            $d = $wgt / $total * ($end - $start);
            $out[] = ['start' => $cursor, 'end' => $cursor + $d];
            $cursor += $d;
        }

        return $out;
    }

    protected function wordFrames(string $text, float $start, float $end, ?array $words): array
    {
        $timings = $this->wordTimings($text, $start, $end, $words);
        $points = [$start, $end];
        foreach ($timings as $t) {
            $points[] = max($start, min($end, $t['start']));
            $points[] = max($start, min($end, $t['end']));
        }
        $points = array_values(array_unique(array_map(fn ($p) => round($p, 2), $points)));
        sort($points);

        $frames = [];
        for ($i = 0; $i < count($points) - 1; $i++) {
            [$a, $b] = [$points[$i], $points[$i + 1]];
            if ($b - $a < 0.01) {
                continue;
            }
            $mid = ($a + $b) / 2;
            $active = -1;
            foreach ($timings as $wi => $t) {
                if ($mid >= $t['start'] && $mid < $t['end']) {
                    $active = $wi;
                    break;
                }
            }
            $last = end($frames);
            if ($last && $last['word'] === $active) {
                $frames[array_key_last($frames)]['end'] = $b;
            } else {
                $frames[] = ['start' => $a, 'end' => $b, 'word' => $active, 'visible' => null];
            }
        }

        return $frames ?: [['start' => $start, 'end' => $end, 'word' => -1, 'visible' => null]];
    }

    protected function typewriterFrames(string $text, float $start, float $end): array
    {
        $count = count($this->graphemes($text));
        $reveal = max(0.3, min($end - $start, $count * 0.06));
        $steps = max(1, min($count, 60));
        $frames = [];
        for ($k = 1; $k <= $steps; $k++) {
            $visible = (int) ceil($k / $steps * $count);
            $a = $start + ($k - 1) / $steps * $reveal;
            $b = $k === $steps ? $end : $start + $k / $steps * $reveal;
            $frames[] = ['start' => $a, 'end' => $b, 'word' => -1, 'visible' => $visible];
        }

        return $frames;
    }

    /* ------------------------------------------------------------------ markup */

    /**
     * Split text into font runs exactly like the browser's CSS fallback for the stack
     * "<English font>, <Sinhala font>": the Latin font has spaces, digits and
     * punctuation, so only Sinhala-block characters (plus ZWJ/ZWNJ, which belong to
     * Sinhala conjuncts) fall through to the Sinhala font. Matching this keeps word
     * spacing — and therefore line wrapping — identical to the preview.
     *
     * @return array<int, array{script: string, text: string}>
     */
    public function scriptRuns(string $text): array
    {
        $runs = [];
        foreach (preg_split('//u', $text, -1, PREG_SPLIT_NO_EMPTY) ?: [] as $ch) {
            $script = preg_match('/[\x{0D80}-\x{0DFF}\x{200C}\x{200D}]/u', $ch) ? 'sinhala' : 'latin';
            $last = array_key_last($runs);
            if ($last !== null && $runs[$last]['script'] === $script) {
                $runs[$last]['text'] .= $ch;
            } else {
                $runs[] = ['script' => $script, 'text' => $ch];
            }
        }

        return $runs;
    }

    /** `$factor` scales the size (the key word). */
    protected function runTags(string $script, array $s, float $scale, float $factor = 1.0): string
    {
        $css = $script === 'sinhala' ? $s['fontFamily'] : $s['englishFontFamily'];
        $family = $this->fonts->family($css, $script);
        $italic = $s['fontStyle'] === 'italic';
        $face = $this->fonts->face($family, (int) $s['fontWeight'], $italic);

        // \i1 on a non-italic face makes libass slant it — same as the preview's synthetic italic.
        return sprintf('{\fn%s%s\b%d\i%d}', $face['name'], $this->sizeTag($script, $s, $scale, $factor), $face['weight'], $italic ? 1 : 0);
    }

    /** \fs for a script run's font, corrected for that font's metrics. */
    protected function sizeTag(string $script, array $s, float $scale, float $factor = 1.0): string
    {
        $family = $this->fonts->family($script === 'sinhala' ? $s['fontFamily'] : $s['englishFontFamily'], $script);

        return '\fs'.$this->num($s['fontSize'] * $scale * $this->fonts->sizeFactor($family) * $factor);
    }

    /**
     * The caption's key word (index among its whitespace-separated words), or -1 when the style has
     * no key word. Mirrors frontend utils/keyword.ts: the longest word, ignoring punctuation around
     * it; the first one on a tie.
     */
    public function keywordIndex(string $text, array $s): int
    {
        if (($s['emphasis'] ?? 'none') === 'none' || $s['animation'] === 'typewriter') {
            return -1;
        }
        // The word the user picked for this caption (first match, punctuation and case ignored),
        // or none at all; otherwise the longest word. Mirrors the frontend keywordIndex().
        $chosen = $s['keyWord'] ?? null;
        if ($chosen === false) {
            return -1;
        }
        if (is_string($chosen) && ($want = $this->bareWord($chosen)) !== '') {
            foreach ($this->tokens($text) as $i => $token) {
                if ($this->bareWord($token) === $want) {
                    return $i;
                }
            }
        }
        $best = -1;
        $bestScore = 0;
        foreach ($this->tokens($text) as $i => $token) {
            $score = mb_strlen((string) preg_replace('/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/u', '', $token));
            if ($score > $bestScore) {
                [$best, $bestScore] = [$i, $score];
            }
        }

        return $best;
    }

    /** A word without the punctuation around it, lower-cased, for matching a picked key word. */
    protected function bareWord(string $word): string
    {
        return mb_strtolower((string) preg_replace('/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/u', '', $word), 'UTF-8');
    }

    protected function markup(array $runs, array $s, float $scale): string
    {
        $out = '';
        foreach ($runs as $run) {
            $out .= $this->runTags($run['script'], $s, $scale).$this->escape($run['text']);
        }

        return $out;
    }

    /**
     * Full text where word $active gets $onTags and every other word $offTags.
     *
     * The text is emitted with exactly the same font runs as markup() — spaces included —
     * and only colour/border tags are inserted at word starts. Those never affect layout, so
     * every word frame, gap frame, shadow and word box lines up to the pixel (no shifting
     * when the highlight moves). Words are whitespace-separated and may span script runs.
     */
    protected function wordMarkup(string $text, int $active, array $s, float $scale, string $onTags, string $offTags, ?\Closure $wordTags = null, bool $keyColour = true): string
    {
        // Key word: bigger on every layer (so they line up), in its own colour on the text layer
        // ($keyColour) unless it is the spoken word; 'stack' puts it on a line of its own.
        $key = $this->keywordIndex($text, $s);
        $stack = $key >= 0 && $s['emphasis'] === 'stack';
        $keyFactor = $key >= 0 ? $s['emphasisScale'] / 100 : 1.0;
        $keyTags = $key >= 0 && $keyColour ? '\1c'.$this->color($s['emphasisColor']) : '';

        $out = '';
        $wordIndex = -1;
        $inWord = false;
        foreach ($this->scriptRuns($text) as $run) {
            $out .= $this->runTags($run['script'], $s, $scale, $inWord && $wordIndex === $key ? $keyFactor : 1.0);
            foreach (preg_split('/(\s+)/u', $run['text'], -1, PREG_SPLIT_DELIM_CAPTURE | PREG_SPLIT_NO_EMPTY) ?: [] as $part) {
                if (preg_match('/^\s+$/u', $part)) {
                    // End the active word's styling at the word itself, so a highlight box never
                    // spills over the following space.
                    if ($inWord && $wordIndex === $active && $offTags !== '') {
                        $out .= '{'.$offTags.'}';
                    }
                    if ($inWord && $wordIndex === $key) {
                        $out .= '{'.$this->sizeTag($run['script'], $s, $scale).($keyTags !== '' ? '\1c'.$this->color($s['textColor']) : '').'}';
                    }
                    $inWord = false;
                    if ($stack && ($wordIndex === $key || $wordIndex + 1 === $key)) {
                        $out .= '\N';

                        continue;
                    }
                } elseif (! $inWord) {
                    $inWord = true;
                    $wordIndex++;
                    $isKey = $wordIndex === $key;
                    $tags = ($wordIndex === $active ? $onTags : $offTags.($isKey ? $keyTags : ''))
                        .($isKey ? $this->sizeTag($run['script'], $s, $scale, $keyFactor) : '')
                        .($wordTags ? $wordTags($wordIndex) : '');
                    if ($tags !== '') {
                        $out .= '{'.$tags.'}';
                    }
                }
                $out .= $this->escape($part);
            }
        }

        return $out;
    }

    /**
     * Per-word fade windows for the "cascade" line transition (mirrors frontend utils/cascade.ts):
     * words fade in first → last, and fade out last → first.
     *
     * @return list<array{inStart: float, inEnd: float, outStart: float, outEnd: float}>
     */
    public function cascadeWindows(int $count, float $start, float $end): array
    {
        $duration = max(0.0, $end - $start);
        $fade = min(self::CASCADE_MAX_FADE, $duration * 0.15);
        $stagger = $count > 1 ? max(0.0, min(self::CASCADE_MAX_STAGGER, ($duration * 0.3 - $fade) / ($count - 1))) : 0.0;
        $windows = [];
        for ($i = 0; $i < $count; $i++) {
            $windows[] = [
                'inStart' => $start + $i * $stagger,
                'inEnd' => $start + $i * $stagger + $fade,
                'outStart' => $end - $i * $stagger - $fade,
                'outEnd' => $end - $i * $stagger,
            ];
        }

        return $windows;
    }

    /**
     * Per-word windows for the "reveal" line transition (mirrors frontend utils/cascade.ts
     * revealWindows): each word fades in as it is spoken and stays until the caption ends.
     *
     * @param  list<array{start: float, end: float}>  $timings
     * @return list<array{inStart: float, inEnd: float, outStart: float, outEnd: float}>
     */
    public function revealWindows(array $timings, float $start, float $end): array
    {
        return array_map(function (array $t) use ($start, $end) {
            $in = max($start, min($end, $t['start']));

            // outEnd one fade past the end: fully visible until the caption ends (see cascadeTags).
            return ['inStart' => $in, 'inEnd' => $in + self::REVEAL_FADE, 'outStart' => $end, 'outEnd' => $end + self::REVEAL_FADE];
        }, $timings);
    }

    /**
     * Alpha tags making one word follow its cascade window during an event [$from, $to].
     * Starts at the word's opacity at $from, then \t-animates the fade in / fade out
     * (event-relative ms, never negative).
     *
     * @param  array{inStart: float, inEnd: float, outStart: float, outEnd: float}|null  $w
     * @param  array<string, int>  $targets  alpha tag ('1a', '3a') => fully visible alpha (0 = opaque)
     */
    protected function cascadeTags(?array $w, float $from, float $to, array $targets): string
    {
        if ($w === null || $targets === []) {
            return '';
        }
        $span = max(0.001, $w['inEnd'] - $w['inStart']);
        $opacity = max(0.0, min(1.0, ($from - $w['inStart']) / $span, ($w['outEnd'] - $from) / $span));
        $set = fn (float $o) => implode('', array_map(
            fn ($tag, $visible) => sprintf('\\%s&H%02X&', $tag, (int) round(255 - (255 - $visible) * $o)),
            array_keys($targets), $targets,
        ));
        $ms = fn (float $t) => (int) round(max(0.0, $t - $from) * 1000);

        $tags = $set($opacity);
        if ($from < $w['inEnd'] && $to > $w['inStart']) {
            $tags .= sprintf('\\t(%d,%d,%s)', $ms($w['inStart']), $ms($w['inEnd']), $set(1.0));
        }
        if ($to > $w['outStart'] && $from < $w['outEnd']) {
            $tags .= sprintf('\\t(%d,%d,%s)', $ms($w['outStart']), $ms($w['outEnd']), $set(0.0));
        }

        return $tags;
    }

    /** First $visible graphemes shown, the rest fully transparent (keeps layout stable). */
    protected function typewriterMarkup(string $text, int $visible, array $s, float $scale): string
    {
        $graphemes = $this->graphemes($text);
        $shown = implode('', array_slice($graphemes, 0, $visible));
        $hidden = implode('', array_slice($graphemes, $visible));
        $out = $this->markup($this->scriptRuns($shown), $s, $scale);
        if ($hidden !== '') {
            $out .= '{\alpha&HFF&}'.$this->markup($this->scriptRuns($hidden), $s, $scale);
        }

        return $out;
    }

    /** Extended grapheme clusters, gluing Sinhala ZWJ conjuncts (mirrors frontend splitGraphemes). */
    public function graphemes(string $text): array
    {
        preg_match_all('/\X/u', $text, $m);
        $out = [];
        foreach ($m[0] as $cluster) {
            $prev = $out === [] ? null : $out[array_key_last($out)];
            if ($prev !== null && (str_ends_with($prev, self::ZWJ) || (str_ends_with($prev, self::AL_LAKUNA) && str_starts_with($cluster, self::ZWJ)))) {
                $out[array_key_last($out)] .= $cluster;
            } else {
                $out[] = $cluster;
            }
        }

        return $out;
    }

    /** libass escaping: braces start override blocks; backslash starts \N \n \h. */
    public function escape(string $text): string
    {
        return strtr($text, [
            '\\' => "\\\u{2060}", // word joiner breaks accidental \N / \h sequences
            '{' => '\\{',
            '}' => '\\}',
            "\n" => '\\N',
        ]);
    }

    protected function cleanText(string $text): string
    {
        $text = str_replace(["\r\n", "\r"], "\n", $text);
        if (class_exists(\Normalizer::class)) {
            $text = \Normalizer::normalize($text, \Normalizer::FORM_C) ?: $text;
        }

        return trim(preg_replace("/\n{2,}/", "\n", $text) ?? $text);
    }

    protected function tokens(string $text): array
    {
        return preg_split('/\s+/u', trim($text), -1, PREG_SPLIT_NO_EMPTY) ?: [];
    }

    /* --------------------------------------------------------------- formatting */

    protected function header(int $w, int $h, array $style): string
    {
        $sinhala = $this->fonts->family($style['fontFamily'], 'sinhala');
        $format = 'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding';

        return implode("\n", [
            '[Script Info]',
            '; Generated by '.config('brand.name').' caption renderer',
            'ScriptType: v4.00+',
            "PlayResX: {$w}",
            "PlayResY: {$h}",
            'WrapStyle: 1',
            'ScaledBorderAndShadow: yes',
            'YCbCr Matrix: TV.709',
            '',
            '[V4+ Styles]',
            $format,
            "Style: Text,{$sinhala},48,&H00FFFFFF,&H00FFFFFF,&H00000000,&HFF000000,0,0,0,0,100,100,0,0,1,0,0,2,0,0,0,1",
            "Style: Box,{$sinhala},48,&HFF000000,&HFF000000,&HFF000000,&HFF000000,0,0,0,0,100,100,0,0,4,0,0,2,0,0,0,1",
            "Style: WordBox,{$sinhala},48,&HFF000000,&HFF000000,&H00000000,&HFF000000,0,0,0,0,100,100,0,0,3,0,0,2,0,0,0,1",
            "Style: Watermark,{$sinhala},30,&H00FFFFFF,&H00FFFFFF,&H00000000,&HFF000000,1,0,0,0,100,100,0,0,1,2,0,3,0,0,0,1",
            '',
            '[Events]',
            'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
            '',
        ]);
    }

    /** #RRGGBB → &HBBGGRR& */
    public function color(string $hex): string
    {
        $hex = ltrim($this->normalizer->normalizeColor($hex) ?? '#FFFFFF', '#');

        return sprintf('&H%s%s%s&', substr($hex, 4, 2), substr($hex, 2, 2), substr($hex, 0, 2));
    }

    /** Opacity 0–100 → ASS alpha (&H00& opaque … &HFF& transparent). */
    public function alpha(float $opacityPercent): string
    {
        return sprintf('&H%02X&', (int) round(255 - max(0, min(100, $opacityPercent)) / 100 * 255));
    }

    /** Seconds → H:MM:SS.cc */
    public function time(float $seconds): string
    {
        $cs = (int) round(max(0, $seconds) * 100);

        return sprintf('%d:%02d:%02d.%02d', intdiv($cs, 360000), intdiv($cs % 360000, 6000), intdiv($cs % 6000, 100), $cs % 100);
    }

    protected function num(float $n): string
    {
        return rtrim(rtrim(number_format($n, 2, '.', ''), '0'), '.') ?: '0';
    }

    protected function anchorParts(string $matrix): array
    {
        if ($matrix === 'center') {
            return ['mid', 'center'];
        }

        return explode('-', $matrix, 2);
    }
}
