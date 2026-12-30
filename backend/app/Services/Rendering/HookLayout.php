<?php

namespace App\Services\Rendering;

/**
 * Hook layouts: a caption's words stacked like a poster — big words, tilted boxes, a circle, an
 * underline — each row appearing as it is spoken. The recipes are data (resources/captions/hooks.json).
 *
 * Server-side twin of the editor's utils/hook.ts: change both together. All lengths are 1080p
 * reference units; x = 0 is the middle of the block, y = 0 its top.
 */
final class HookLayout
{
    /** Baseline below a line's middle, and line height, in font sizes. */
    public const BASELINE = 0.3;

    private const LINE = 1.2;

    /** Seconds: a row fades / wipes in, its circle or underline follows, and everything fades out. */
    public const ROW_IN = 0.22;

    public const DECOR_DELAY = 0.16;

    public const DECOR_IN = 0.3;

    public const OUT = 0.16;

    /** Even a word spoken at the very end stays readable for this long. */
    private const MIN_SHOWN = 0.5;

    /** @var array<string, array>|null */
    private static ?array $recipes = null;

    public static function recipe(string $key): ?array
    {
        self::$recipes ??= array_column(json_decode((string) file_get_contents(resource_path('captions/hooks.json')), true)['hooks'], null, 'key');

        return self::$recipes[$key] ?? null;
    }

    /**
     * How many words each row gets (0 = the row is left out).
     *
     * @return list<int>
     */
    public static function counts(array $rows, int $words): array
    {
        $order = array_keys($rows);
        usort($order, fn ($a, $b) => $rows[$a]['priority'] <=> $rows[$b]['priority']);
        $kept = array_slice($order, 0, $words);
        $counts = array_map(fn ($i) => in_array($i, $kept, true) ? 1 : 0, array_keys($rows));
        $grow = array_values(array_filter(array_keys($rows), fn ($i) => ! empty($rows[$i]['grow'])));
        for ($extra = $words - count($kept), $n = 0; $extra > 0 && $grow !== []; $extra--, $n++) {
            $counts[$grow[$n % count($grow)]]++;
        }

        return $counts;
    }

    /**
     * @param  list<array{text: string, start: float}>  $words
     * @param  array  $style  normalised caption style
     * @param  float  $maxWidth  in reference units
     * @param  \Closure(string): float  $measure  a text's width in font sizes (em)
     * @return array{width: float, height: float, rows: list<array>}|null
     */
    public static function build(array $words, float $start, float $end, array $style, float $maxWidth, \Closure $measure): ?array
    {
        $recipe = self::recipe((string) ($style['hook'] ?? 'none'));
        if ($recipe === null || $words === []) {
            return null;
        }
        $base = (float) $style['fontSize'];
        $colour = fn (string $token) => ['text' => $style['textColor'], 'key' => $style['emphasisColor'], 'box' => $style['highlightColor'], 'boxText' => $style['highlightTextColor']][$token] ?? $token;
        $counts = self::counts($recipe['rows'], count($words));
        $rows = [];
        $next = 0;
        $y = 0.0;
        foreach ($recipe['rows'] as $i => $r) {
            if ($counts[$i] === 0) {
                continue;
            }
            $mine = array_slice($words, $next, $counts[$i]);
            $next += $counts[$i];
            $padX = $r['box']['padX'] ?? 0;
            $padY = $r['box']['padY'] ?? 0;

            // Wrap at the row's size, then shrink the row when a single word is still too wide.
            $room = $maxWidth / ($r['size'] * $base) - 2 * $padX;
            $lines = [];
            foreach ($mine as $word) {
                $last = array_key_last($lines);
                if ($last !== null && $measure($lines[$last].' '.$word['text']) <= $room) {
                    $lines[$last] .= ' '.$word['text'];
                } else {
                    $lines[] = $word['text'];
                }
            }
            $widest = max(array_map($measure, $lines));
            $size = $r['size'] * $base * min(1, $maxWidth / max(0.001, ($widest + 2 * $padX) * $r['size'] * $base));
            $w = ($widest + 2 * $padX) * $size;
            $h = (count($lines) * self::LINE + 2 * $padY) * $size;

            if ($rows !== []) {
                $y += ($r['gap'] ?? 0) * $base;
            }
            $slack = max(0, ($maxWidth - $w) / 2);
            $middle = (count($lines) - 1) / 2;
            $rows[] = [
                'lines' => array_map(fn ($text, $n) => ['text' => $text, 'dy' => ($n - $middle) * self::LINE * $size], $lines, array_keys($lines)),
                'size' => $size, 'w' => $w, 'h' => $h,
                'cx' => max(-$slack, min($slack, ($r['dx'] ?? 0) * $base)),
                'cy' => $y + $h / 2,
                'rot' => (float) ($r['rot'] ?? 0),
                'color' => $colour($r['color']),
                'glow' => empty($r['glow']) ? 0.0 : $size * 0.35,
                'start' => max($start, min($end - self::MIN_SHOWN, (float) $mine[0]['start'])),
                'box' => isset($r['box']) ? ['color' => $colour($r['box']['color']), 'radius' => $r['box']['radius'] * $size] : null,
                'decor' => isset($r['decor']) ? ['kind' => $r['decor']['kind'], 'color' => $colour($r['decor']['color'])] : null,
            ];
            $y += $h;
            if (isset($r['decor'])) {
                $y += match ($r['decor']['kind']) {
                    'arrow' => 1.05, 'underline' => 0.16, default => 0.1
                } * $size;
            }
        }

        // Left / right aligned text: every row starts at the same edge.
        if ($style['textAlign'] !== 'center') {
            $widest = max(array_column($rows, 'w'));
            foreach ($rows as &$r) {
                $r['cx'] = ($style['textAlign'] === 'left' ? -1 : 1) * ($widest - $r['w']) / 2;
            }
            unset($r);
        }
        $reach = 0.0;
        foreach ($rows as &$r) {
            $a = deg2rad(abs($r['rot']));
            $hw = ($r['w'] * cos($a) + $r['h'] * sin($a)) / 2;
            $hh = ($r['w'] * sin($a) + $r['h'] * cos($a)) / 2;
            $r += ['left' => $r['cx'] - $hw, 'right' => $r['cx'] + $hw, 'top' => $r['cy'] - $hh, 'bottom' => $r['cy'] + $hh];
            $reach = max($reach, -$r['left'], $r['right']);
            if ($r['decor'] !== null) {
                $polygons = self::decor($r['decor']['kind'], $r);
                $xs = array_column(array_merge(...$polygons), 0);
                $r['decor'] += ['polygons' => $polygons, 'left' => min($xs), 'right' => max($xs)];
            }
        }
        unset($r);

        return ['width' => $reach * 2, 'height' => $y, 'rows' => $rows];
    }

    /**
     * A box with rounded corners, turned by the row's tilt, as a polygon.
     *
     * @return list<array{0: float, 1: float}>
     */
    public static function box(array $r): array
    {
        $radius = min($r['box']['radius'], $r['w'] / 2, $r['h'] / 2);
        $points = [];
        foreach ([[1, 1, 0], [-1, 1, 90], [-1, -1, 180], [1, -1, 270]] as [$sx, $sy, $from]) {
            for ($i = 0; $i <= 4; $i++) {
                $a = deg2rad($from + $i * 22.5);
                $points[] = self::turn($r, $sx * ($r['w'] / 2 - $radius) + cos($a) * $radius, $sy * ($r['h'] / 2 - $radius) + sin($a) * $radius);
            }
        }

        return $points;
    }

    /** A point given from the row's middle, after the row's tilt. */
    public static function turn(array $r, float $x, float $y): array
    {
        $a = deg2rad($r['rot']);

        return [$r['cx'] + $x * cos($a) - $y * sin($a), $r['cy'] + $x * sin($a) + $y * cos($a)];
    }

    /** The hand-drawn circle, underline or arrow of a row, as filled shapes. */
    private static function decor(string $kind, array $r): array
    {
        $s = $r['size'];
        if ($kind === 'circle') {
            // A bit more than a full turn, drifting outwards, like a pen.
            $line = array_map(function (int $i) use ($r, $s) {
                $a = deg2rad(-160 + 385 * $i / 40);
                $drift = 1 + 0.08 * ($i / 40);

                return [$r['cx'] + cos($a) * ($r['w'] / 2 + 0.38 * $s) * $drift, $r['cy'] + sin($a) * 0.72 * $s * $drift];
            }, range(0, 40));

            return [self::stroke($line, fn (float $p) => (0.045 + 0.035 * sin(M_PI * $p)) * $s)];
        }
        if ($kind === 'underline') {
            $y = $r['cy'] + $r['h'] / 2 + 0.06 * $s;
            $line = array_map(function (int $i) use ($r, $s, $y) {
                $p = $i / 16;

                return [$r['cx'] - $r['w'] / 2 - 0.12 * $s + $p * ($r['w'] + 0.2 * $s), $y + (0.07 - 0.13 * $p + 0.06 * $p * $p) * $s];
            }, range(0, 16));

            return [self::stroke($line, fn (float $p) => (0.03 + 0.05 * sin(M_PI * min(1, $p * 0.8 + 0.1))) * $s)];
        }
        // Arrow: a wavy shaft pointing up at the box.
        $top = $r['cy'] + $r['h'] / 2 + 0.14 * $s;
        $x = $r['cx'];
        $shaft = array_map(fn (int $i) => [$x + sin($i / 16 * M_PI * 1.6) * 0.07 * $s, $top + $i / 16 * 0.85 * $s], range(0, 16));
        $thick = fn () => 0.07 * $s;

        return [
            self::stroke($shaft, $thick),
            self::stroke([[$x - 0.24 * $s, $top + 0.27 * $s], [$x, $top]], $thick),
            self::stroke([[$x, $top], [$x + 0.24 * $s, $top + 0.27 * $s]], $thick),
        ];
    }

    /** A line with a changing thickness, as an outline. */
    private static function stroke(array $line, \Closure $thickness): array
    {
        $a = [];
        $b = [];
        $last = count($line) - 1;
        foreach ($line as $i => [$x, $y]) {
            [$x0, $y0] = $line[max(0, $i - 1)];
            [$x1, $y1] = $line[min($last, $i + 1)];
            $len = hypot($x1 - $x0, $y1 - $y0) ?: 1;
            $t = $thickness($i / $last) / 2;
            $nx = -($y1 - $y0) / $len * $t;
            $ny = ($x1 - $x0) / $len * $t;
            $a[] = [$x + $nx, $y + $ny];
            array_unshift($b, [$x - $nx, $y - $ny]);
        }

        return array_merge($a, $b);
    }
}
