<?php

namespace App\Services\Rendering;

/**
 * Maps editor font values (CSS font-family strings) to font files and metrics.
 *
 * Why metrics matter: CSS `font-size` sets the em size, but libass sizes text so
 * that the font's (usWinAscent + usWinDescent) equals the ASS font size. Sinhala
 * fonts have tall ascent/descent, so without correction burned captions would be
 * noticeably smaller than the browser preview. sizeFactor() returns
 * (winAscent + winDescent) / unitsPerEm for that conversion.
 */
class FontRegistry
{
    /** Typical factor for fonts we can't read (≈ Noto Latin). */
    public const DEFAULT_SIZE_FACTOR = 1.21;

    /** @var array<string, float> */
    protected array $factorCache = [];

    public function __construct(
        protected ?string $fontsPath = null,
        protected ?array $fonts = null,
    ) {
        $this->fontsPath ??= (string) config('captions.fonts_path');
        $this->fonts ??= (array) config('captions.fonts', []);
    }

    public function fontsPath(): string
    {
        return $this->fontsPath;
    }

    public function family(string $cssValue, string $script): string
    {
        $entry = $this->fonts[$cssValue] ?? null;
        if ($entry && $entry['script'] === $script) {
            return $entry['family'];
        }
        $fallback = $script === 'sinhala' ? config('captions.default_sinhala_font') : config('captions.default_latin_font');

        return $this->fonts[$fallback]['family'] ?? ($script === 'sinhala' ? 'Noto Sans Sinhala' : 'Inter');
    }

    public function sizeFactor(string $family): float
    {
        if (isset($this->factorCache[$family])) {
            return $this->factorCache[$family];
        }

        $factor = self::DEFAULT_SIZE_FACTOR;
        $file = $this->findFile($family);
        if ($file) {
            $m = TrueTypeMetrics::read($file);
            if ($m && $m['unitsPerEm'] > 0 && ($m['winAscent'] + $m['winDescent']) > 0) {
                $factor = ($m['winAscent'] + $m['winDescent']) / $m['unitsPerEm'];
            }
        }

        return $this->factorCache[$family] = $factor;
    }

    /** @var array<string, array<int, float>> */
    protected array $advanceCache = [];

    /**
     * Width of one script run in em, from the face captions use for (family, weight, italic).
     * Not shaped: close enough to place boxes and underlines around centred text.
     */
    public function runWidth(string $family, int $weight, bool $italic, string $text): float
    {
        $name = $this->face($family, $weight, $italic)['name'];
        $key = "{$family}|{$name}|{$weight}|".($italic ? 1 : 0);
        if (! isset($this->advanceCache[$key])) {
            $face = $this->face($family, $weight, $italic);
            $file = null;
            foreach ($this->faces()[$family] ?? [] as $f) {
                if ($f['name'] === $face['name'] && $f['weight'] === $face['weight'] && $f['italic'] === $face['italic']) {
                    $file = $f['file'];
                    break;
                }
            }
            $this->advanceCache[$key] = ($file ? TrueTypeMetrics::advances($file) : null) ?? [];
        }
        $widths = $this->advanceCache[$key];
        $sum = 0.0;
        // What Sinhala shaping does to the width: two-part vowels are their parts, signs above and
        // below take no room, and rakaransaya / reph sit under or over the letter beside them.
        $text = strtr($text, [
            "\u{0DDA}" => "\u{0DD9}", "\u{0DDC}" => "\u{0DD9}\u{0DCF}", "\u{0DDD}" => "\u{0DD9}\u{0DCF}", "\u{0DDE}" => "\u{0DD9}\u{0DDF}",
            "\u{0DCA}\u{200D}\u{0DBB}" => '', "\u{0DBB}\u{0DCA}\u{200D}" => '',
        ]);
        $text = (string) preg_replace('/[\x{0DCA}\x{0DD2}\x{0DD3}\x{0DD4}\x{0DD6}\x{0D81}\x{200C}\x{200D}]/u', '', $text);
        foreach (mb_str_split($text) as $ch) {
            $sum += $widths[mb_ord($ch)] ?? 0.6;
        }

        return $sum;
    }

    /** [ascent, descent] in em, as libass uses them for the line box. */
    public function verticalMetrics(string $family): array
    {
        $file = $this->findFile($family);
        $m = $file ? TrueTypeMetrics::read($file) : null;

        return $m && $m['unitsPerEm'] > 0 ? [$m['winAscent'] / $m['unitsPerEm'], $m['winDescent'] / $m['unitsPerEm']] : [0.95, 0.26];
    }

    /** @var array<string, list<array{name: string, weight: int, italic: bool, file: string}>>|null */
    protected ?array $faceIndex = null;

    /**
     * The installed face libass should use for (family, weight, italic), following the
     * CSS font-matching rules browsers use, so preview and render pick the same face.
     *
     * libass matches the *legacy* family name (name ID 1): Google's static files name
     * a semibold face "Poppins SemiBold", so "\fnPoppins\b600" would silently fall back
     * to Regular. We therefore return that exact name.
     *
     * @return array{name: string, weight: int, italic: bool} italic = the face itself is italic
     */
    public function face(string $family, int $weight, bool $italic): array
    {
        $faces = $this->faces()[$family] ?? [];
        if ($faces === []) {
            return ['name' => $family, 'weight' => $weight, 'italic' => $italic];
        }
        $sameStyle = array_values(array_filter($faces, fn ($f) => $f['italic'] === $italic));
        $pool = $sameStyle ?: $faces;
        usort($pool, fn ($a, $b) => self::weightRank($weight, $a['weight']) <=> self::weightRank($weight, $b['weight']));

        return array_diff_key($pool[0], ['file' => 1]);
    }

    /** CSS Fonts §5.2 weight preference: lower rank = better match. */
    protected static function weightRank(int $desired, int $available): int
    {
        if ($available === $desired) {
            return 0;
        }
        if ($desired >= 400 && $desired <= 500 && $available > $desired && $available <= 500) {
            return $available - $desired;
        }
        $preferHeavier = $desired > 500;
        $inPreferredDirection = $preferHeavier ? $available > $desired : $available < $desired;

        return ($inPreferredDirection ? 1000 : 2000) + abs($available - $desired);
    }

    protected function faces(): array
    {
        if ($this->faceIndex !== null) {
            return $this->faceIndex;
        }
        $index = [];
        foreach (glob($this->fontsPath . DIRECTORY_SEPARATOR . '*.ttf') ?: [] as $file) {
            $m = TrueTypeMetrics::read($file);
            if (!$m || !$m['family'] || !$m['typographicFamily']) {
                continue;
            }
            // Static instances often lack name ID 16; "Poppins SemiBold" → base family "Poppins".
            $base = $m['typographicFamily'] !== $m['family']
                ? $m['typographicFamily']
                : trim(preg_replace('/\s+(Thin|Hairline|ExtraLight|UltraLight|Light|Regular|Medium|SemiBold|DemiBold|ExtraBold|UltraBold|Bold|Black|Heavy|Italic)(\s+Italic)?$/i', '', $m['family']));
            $index[$base][] = [
                'name' => $m['family'],
                'weight' => $m['weightClass'] ?: 400,
                'italic' => $m['italic'] || str_contains(strtolower((string) $m['subfamily']), 'italic'),
                'file' => $file,
            ];
        }

        return $this->faceIndex = $index;
    }

    /** Families referenced by the config whose files are not installed. */
    public function missingFamilies(): array
    {
        $missing = [];
        foreach ($this->fonts as $entry) {
            if (!empty($entry['google']) && !$this->findFile($entry['family'])) {
                $missing[] = $entry['family'];
            }
        }

        return array_values(array_unique($missing));
    }

    public function findFile(string $family): ?string
    {
        if (!is_dir($this->fontsPath)) {
            return null;
        }
        $prefix = self::fileStem($family);
        $files = glob($this->fontsPath . DIRECTORY_SEPARATOR . $prefix . '-*.ttf') ?: [];
        sort($files);
        // Prefer the regular (400) instance for metrics; all weights share vertical metrics anyway.
        foreach ($files as $f) {
            if (str_ends_with($f, '-400.ttf')) {
                return $f;
            }
        }

        return $files[0] ?? null;
    }

    public static function fileStem(string $family): string
    {
        return preg_replace('/[^A-Za-z0-9]+/', '', $family);
    }
}
