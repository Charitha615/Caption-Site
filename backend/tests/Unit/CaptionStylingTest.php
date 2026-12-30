<?php

namespace Tests\Unit;

use App\Services\Caption\CaptionStyleNormalizer;
use App\Services\Rendering\AssCaptionRenderer;
use App\Services\Rendering\FontRegistry;
use Tests\TestCase;

/**
 * Caption styling: style validation/normalisation and the ASS caption renderer.
 */
class CaptionStylingTest extends TestCase
{
    private CaptionStyleNormalizer $normalizer;

    private AssCaptionRenderer $renderer;

    protected function setUp(): void
    {
        parent::setUp();
        $this->normalizer = new CaptionStyleNormalizer;
        // Empty fonts dir → deterministic default size factor.
        $this->renderer = new AssCaptionRenderer($this->normalizer, new FontRegistry(sys_get_temp_dir().'/no-fonts-here'));
    }

    public function test_normalizer_fills_defaults_and_drops_unknown_keys(): void
    {
        $style = $this->normalizer->normalize(['fontSize' => 72, 'evil' => '<script>']);

        $this->assertSame(72, $style['fontSize']);
        $this->assertArrayNotHasKey('evil', $style);
        $this->assertSame(array_keys(CaptionStyleNormalizer::DEFAULTS), array_keys($style));
    }

    public function test_normalizer_clamps_ranges_and_validates_enums_colors_fonts(): void
    {
        $style = $this->normalizer->normalizePartial([
            'fontSize' => 10_000,
            'fontWeight' => 655,
            'positionY' => -40,
            'textAlign' => 'justify',
            'fontStyle' => 'italic',
            'textColor' => 'rgb(255, 128, 0)',
            'outlineColor' => '#abc',
            'shadowColor' => 'red; drop table',
            'englishFontFamily' => '"Comic Sans", cursive',
            'fontFamily' => '"Abhaya Libre", serif',
        ]);

        $this->assertSame(300, $style['fontSize']);
        $this->assertSame(700, $style['fontWeight']);
        $this->assertSame(0, $style['positionY']);
        $this->assertArrayNotHasKey('textAlign', $style);
        $this->assertSame('italic', $style['fontStyle']);
        $this->assertSame('#FF8000', $style['textColor']);
        $this->assertSame('#AABBCC', $style['outlineColor']);
        $this->assertArrayNotHasKey('shadowColor', $style);
        $this->assertArrayNotHasKey('englishFontFamily', $style, 'only configured fonts are allowed');
        $this->assertSame('"Abhaya Libre", serif', $style['fontFamily']);
        $this->assertNotEmpty($this->normalizer->errors(['textAlign' => 'justify']));
        $this->assertSame([], $this->normalizer->errors(['textAlign' => 'left', 'unknown' => 1]));
    }

    public function test_override_wins_over_global_style(): void
    {
        $resolved = $this->normalizer->resolve(['textColor' => '#FFFFFF', 'fontSize' => 40], ['textColor' => '#FF0000']);

        $this->assertSame('#FF0000', $resolved['textColor']);
        $this->assertSame(40, $resolved['fontSize']);
    }

    public function test_system_presets_are_valid_and_match_the_editor_copy(): void
    {
        $backend = json_decode(file_get_contents(resource_path('captions/presets.json')), true);
        $keys = array_column($backend['presets'], 'key');
        $this->assertSame(['linekaraoke', 'spotlight', 'hormozi', 'wordbox', 'modern', 'bold', 'minimal', 'cinema', 'youtube', 'tiktok', 'classic', 'neon', 'ember', 'goldglow', 'nightpill', 'lemonpill', 'keystack', 'keypop', 'wordrise', 'sunsetwipe', 'cherrytilt', 'voltburst', 'hookposter', 'hookslam', 'hookglow', 'hookarrow', 'hookstopper', 'hookbars'], $keys);
        foreach ($backend['presets'] as $preset) {
            $this->assertSame([], $this->normalizer->errors($preset['style']), "preset {$preset['key']}");
        }

        $frontendPath = base_path('../frontend/src/features/editor/model/presets.json');
        if (! is_file($frontendPath)) {
            $this->markTestSkipped('Frontend not present in this checkout.');
        }
        $this->assertSame($backend, json_decode(file_get_contents($frontendPath), true), 'presets.json copies have drifted');
    }

    public function test_renderer_converts_colors_alpha_and_time(): void
    {
        $this->assertSame('&H0080FF&', $this->renderer->color('#FF8000'));
        $this->assertSame('&H00&', $this->renderer->alpha(100));
        $this->assertSame('&HFF&', $this->renderer->alpha(0));
        $this->assertSame('&H80&', $this->renderer->alpha(50));
        $this->assertSame('1:01:01.25', $this->renderer->time(3661.25));
    }

    public function test_renderer_positions_scales_and_layers_a_caption(): void
    {
        $ass = $this->renderer->render(
            [['start' => 1, 'end' => 3, 'text' => 'Hello']],
            ['fontSize' => 54, 'padding' => 10, 'alignMatrix' => 'bottom-center', 'positionX' => 50, 'positionY' => 90,
                'maxWidth' => 80, 'animation' => 'fade', 'outlineWidth' => 3, 'backgroundOpacity' => 50, 'shadowOpacity' => 0],
            1920, 1080,
        );

        $this->assertStringContainsString("PlayResX: 1920\nPlayResY: 1080", $ass);
        $events = array_values(array_filter(explode("\n", $ass), fn ($l) => str_starts_with($l, 'Dialogue:')));
        $this->assertCount(2, $events, 'box + text, no shadow layer when shadow is off');

        [$box, $text] = $events;
        $this->assertStringStartsWith('Dialogue: 0,0:00:01.00,0:00:03.00,Box,', $box);
        $this->assertStringContainsString('\4a&H80&', $box);
        // bottom-center anchor at 90% height, lifted by vertical padding (10 × 0.6 at 1080p).
        $this->assertStringContainsString('{\an2\pos(960,966)\fad(280,0)', $text);
        $this->assertStringContainsString('\bord3', $text);
        // Font size = 54px × size factor (no font files → default factor).
        $this->assertStringContainsString('\fs'.rtrim(rtrim(number_format(54 * FontRegistry::DEFAULT_SIZE_FACTOR, 2, '.', ''), '0'), '.'), $text);
        // Wrap width 80% of frame minus padding → margins on both sides.
        $this->assertStringContainsString(',0202,0202,0000,', $text);
    }

    public function test_mixed_sinhala_english_switches_fonts_per_script_run(): void
    {
        $runs = $this->renderer->scriptRuns('ශ්‍රී ලංකාව AI, 2026 සිංහල');

        // Mirrors CSS fallback: spaces/digits/punctuation come from the (first) Latin font.
        $this->assertSame([
            ['script' => 'sinhala', 'text' => "ශ්\u{200D}රී"],
            ['script' => 'latin', 'text' => ' '],
            ['script' => 'sinhala', 'text' => 'ලංකාව'],
            ['script' => 'latin', 'text' => ' AI, 2026 '],
            ['script' => 'sinhala', 'text' => 'සිංහල'],
        ], $runs);

        $ass = $this->renderer->render([['start' => 0, 'end' => 1, 'text' => 'ලංකාව AI']], ['englishFontFamily' => '"Inter", sans-serif', 'fontWeight' => 600, 'animation' => 'none', 'lineTransition' => 'none', 'backgroundOpacity' => 0, 'shadowOpacity' => 0], 1280, 720);
        $this->assertMatchesRegularExpression('/\{\\\\fnNoto Sans Sinhala\\\\fs[\d.]+\\\\b600\\\\i0\}ලංකාව\{\\\\fnInter\\\\fs[\d.]+\\\\b600\\\\i0\} AI$/m', $ass);
    }

    public function test_text_is_escaped_so_user_input_cannot_inject_override_tags(): void
    {
        $this->assertSame('\{\\b1\}x', str_replace("\u{2060}", '', $this->renderer->escape('{\b1}x')));
        $this->assertSame('a\Nb', $this->renderer->escape("a\nb"));

        $ass = $this->renderer->render([['start' => 0, 'end' => 1, 'text' => '{\pos(0,0)\fs500}hack']], ['backgroundOpacity' => 0, 'shadowOpacity' => 0], 1280, 720);
        $this->assertStringNotContainsString('{\pos(0,0)', $ass);
    }

    public function test_karaoke_creates_one_event_per_word_with_highlight(): void
    {
        $ass = $this->renderer->render(
            [['start' => 0, 'end' => 3, 'text' => 'එක දෙක තුන', 'words' => [
                ['text' => 'එක', 'start' => 0, 'end' => 1], ['text' => 'දෙක', 'start' => 1, 'end' => 2], ['text' => 'තුන', 'start' => 2, 'end' => 3],
            ]]],
            ['animation' => 'karaoke', 'lineTransition' => 'none', 'highlightColor' => '#F97316', 'activeWordScale' => 100, 'backgroundOpacity' => 0, 'shadowOpacity' => 0],
            1280, 720,
        );
        $textEvents = array_values(array_filter(explode("\n", $ass), fn ($l) => str_starts_with($l, 'Dialogue: 2,')));

        $this->assertCount(3, $textEvents);
        $this->assertStringContainsString('0:00:01.00,0:00:02.00', $textEvents[1]);
        $this->assertMatchesRegularExpression('/\{\\\\1c&H1673F9&\}දෙක/u', $textEvents[1]);
    }

    public function test_font_weight_resolves_to_installed_face_like_css(): void
    {
        $dir = sys_get_temp_dir().'/fonts-'.bin2hex(random_bytes(3));
        mkdir($dir);
        $fonts = new FontRegistry($dir);
        // No files installed: fall back to family + requested weight.
        $this->assertSame(['name' => 'Poppins', 'weight' => 600, 'italic' => true], $fonts->face('Poppins', 600, true));
    }

    public function test_typewriter_keeps_sinhala_conjuncts_whole(): void
    {
        $this->assertSame(['ශ්‍රී', ' ', 'ක'], $this->renderer->graphemes("ශ්\u{200D}රී ක"));

        $ass = $this->renderer->render([['start' => 0, 'end' => 2, 'text' => 'ශ්‍රී ක']], ['animation' => 'typewriter', 'backgroundOpacity' => 0, 'shadowOpacity' => 0], 1280, 720);
        $this->assertCount(3, array_filter(explode("\n", $ass), fn ($l) => str_starts_with($l, 'Dialogue: 2,')));
        $this->assertStringContainsString('{\alpha&HFF&}', $ass);
    }

    public function test_spotlight_colours_only_the_spoken_word_and_maintains_alignment(): void
    {
        $ass = $this->renderer->render(
            [['start' => 0, 'end' => 2, 'text' => 'එක දෙක', 'words' => [['text' => 'එක', 'start' => 0, 'end' => 1], ['text' => 'දෙක', 'start' => 1, 'end' => 2]]]],
            ['lineTransition' => 'none', 'animation' => 'karaoke', 'highlightColor' => '#FFD400', 'textColor' => '#FFFFFF', 'activeWordScale' => 100, 'shadowOpacity' => 0, 'backgroundOpacity' => 0],
            1280, 720,
        );
        $second = array_values(array_filter(explode("\n", $ass), fn ($l) => str_starts_with($l, 'Dialogue: 2,')))[1];

        $this->assertMatchesRegularExpression('/\{\\\\1c&HFFFFFF&\}එක/u', $second, 'other words white');
        $this->assertMatchesRegularExpression('/\{\\\\1c&H00D4FF&\}දෙක/u', $second, 'spoken word yellow');
    }

    public function test_word_box_puts_black_text_inside_a_yellow_box(): void
    {
        $ass = $this->renderer->render(
            [['start' => 0, 'end' => 2, 'text' => 'එක දෙක', 'words' => [['text' => 'එක', 'start' => 0, 'end' => 1], ['text' => 'දෙක', 'start' => 1, 'end' => 2]]]],
            ['lineTransition' => 'none', 'animation' => 'highlight', 'highlightColor' => '#FFD400', 'highlightTextColor' => '#000000', 'textColor' => '#FFFFFF', 'activeWordScale' => 100, 'shadowOpacity' => 0, 'backgroundOpacity' => 0],
            1280, 720,
        );
        $lines = explode("\n", $ass);
        $box = array_values(array_filter($lines, fn ($l) => str_contains($l, ',WordBox,')))[0];
        $text = array_values(array_filter($lines, fn ($l) => str_starts_with($l, 'Dialogue: 2,')))[0];

        $this->assertStringContainsString('\\3c&H00D4FF&', $box, 'yellow box');
        $this->assertMatchesRegularExpression('/\{\\\\1c&H000000&\\\\3c&H00D4FF&\\\\bord[\d.]+\}එක/u', $text, 'black text with matching border in the box');
        $this->assertMatchesRegularExpression('/\{\\\\1c&HFFFFFF&\\\\3c&H000000&\\\\bord[\d.]+\}දෙක/u', $text, 'other words white');
    }

    public function test_uppercase_capitalises_english_and_leaves_sinhala_unchanged(): void
    {
        $ass = $this->renderer->render(
            [['start' => 0, 'end' => 1, 'text' => 'ලංකාවේ bike showroom']],
            ['textTransform' => 'uppercase', 'animation' => 'none', 'lineTransition' => 'none', 'shadowOpacity' => 0, 'backgroundOpacity' => 0],
            1280, 720,
        );

        $this->assertStringContainsString('ලංකාවේ', $ass);
        $this->assertStringContainsString(' BIKE SHOWROOM', $ass);
        $this->assertStringNotContainsString('bike', $ass);
    }

    /** The layout part of an event: its text from the first font run, minus colour/alpha/border tags. */
    private function layoutOf(string $dialogue): string
    {
        $text = substr($dialogue, (int) strpos($dialogue, '{\\fn'));

        $text = preg_replace('/\\\\t\([^)]*\)/', '', $text); // cascade fades only animate alpha

        return preg_replace(['/\\\\(1c|3c|4c|1a|3a|4a|bord|xbord|ybord)[^\\\\}]*/', '/\{\}/'], '', $text);
    }

    public function test_highlighting_never_changes_the_line_layout(): void
    {
        foreach ([['karaoke', 'none'], ['highlight', 'none'], ['karaoke', 'cascade'], ['highlight', 'cascade'], ['none', 'cascade']] as [$animation, $transition]) {
            $ass = $this->renderer->render(
                [['start' => 0, 'end' => 3, 'text' => 'ලංකාවේ bike showroom එකකට', 'words' => [
                    ['text' => 'ලංකාවේ', 'start' => 0.2, 'end' => 0.8], ['text' => 'bike', 'start' => 0.8, 'end' => 1.2],
                    ['text' => 'showroom', 'start' => 1.4, 'end' => 2.0], ['text' => 'එකකට', 'start' => 2.0, 'end' => 2.6],
                ]]],
                ['animation' => $animation, 'lineTransition' => $transition, 'englishFontFamily' => '"Montserrat", sans-serif', 'shadowOpacity' => 60, 'shadowBlur' => 8, 'backgroundOpacity' => 0],
                720, 1280,
            );
            $events = array_values(array_filter(explode("\n", $ass), fn ($l) => str_starts_with($l, 'Dialogue: ')));
            $layouts = array_unique(array_map(fn ($e) => $this->layoutOf($e), $events));

            // Gaps (no word active), each highlighted word, the shadow layer and the word box must all lay out identically.
            $this->assertCount(1, $layouts, "{$animation}/{$transition}: every frame and layer must have identical text layout");
        }
    }

    public function test_word_box_does_not_cover_the_following_space(): void
    {
        $ass = $this->renderer->render(
            [['start' => 0, 'end' => 2, 'text' => 'එක දෙක', 'words' => [['text' => 'එක', 'start' => 0, 'end' => 1], ['text' => 'දෙක', 'start' => 1, 'end' => 2]]]],
            ['lineTransition' => 'none', 'animation' => 'highlight', 'highlightColor' => '#FFD400', 'shadowOpacity' => 0, 'backgroundOpacity' => 0],
            1280, 720,
        );
        $box = array_values(array_filter(explode("\n", $ass), fn ($l) => str_contains($l, ',WordBox,')))[0];

        $this->assertMatchesRegularExpression('/\{\\\\3a&H00&\}එක(\{\\\\fn[^}]*\})?\{\\\\3a&HFF&\} /u', $box, 'box ends before the space');
    }

    public function test_spotlight_has_no_outline_and_words_cascade_in_and_out(): void
    {
        $spotlight = $this->normalizer->normalize(['preset' => 'spotlight']);
        $this->assertSame(0, $spotlight['outlineWidth']);
        $this->assertSame('cascade', $spotlight['lineTransition']);
        $this->assertSame('none', $this->normalizer->normalize(['preset' => 'hormozi'])['lineTransition'], 'older non-Spotlight styles keep no transition');

        // 3 words over 2 s: fade 0.22 s, stagger 0.06 s.
        $windows = $this->renderer->cascadeWindows(3, 10.0, 12.0);
        $this->assertEqualsWithDelta([10.0, 10.06, 10.12], array_column($windows, 'inStart'), 1e-9, 'fade in first → last');
        $this->assertEqualsWithDelta([12.0, 11.94, 11.88], array_column($windows, 'outEnd'), 1e-9, 'fade out last → first');

        $ass = $this->renderer->render(
            [['start' => 10, 'end' => 12, 'text' => 'එක දෙක තුන', 'words' => [
                ['text' => 'එක', 'start' => 10, 'end' => 10.6], ['text' => 'දෙක', 'start' => 10.6, 'end' => 11.2], ['text' => 'තුන', 'start' => 11.2, 'end' => 11.9],
            ]]],
            ['preset' => 'spotlight', 'animation' => 'karaoke', 'shadowOpacity' => 0, 'backgroundOpacity' => 0],
            1280, 720,
        );
        $text = array_values(array_filter(explode("\n", $ass), fn ($l) => str_starts_with($l, 'Dialogue: 2,')));

        // First frame: every word starts invisible and fades in, the third one 120 ms after the first.
        $this->assertMatchesRegularExpression('/\\\\1a&HFF&\\\\3a&HFF&\\\\t\(0,220,\\\\1a&H00&\\\\3a&H00&\)\}එක/u', $text[0]);
        $this->assertMatchesRegularExpression('/\\\\1a&HFF&\\\\3a&HFF&\\\\t\(120,340,\\\\1a&H00&\\\\3a&H00&\)\}තුන/u', $text[0]);
        // Last frame (11.2–12): the last word fades out first (11.66–11.88), the first word last (11.78–12).
        $last = array_values(array_filter($text, fn ($l) => str_starts_with($l, 'Dialogue: 2,0:00:11.20,')))[0];
        $this->assertMatchesRegularExpression('/\\\\t\(580,800,\\\\1a&HFF&\\\\3a&HFF&\)\}එක/u', $last);
        $this->assertMatchesRegularExpression('/\\\\t\(460,680,\\\\1a&HFF&\\\\3a&HFF&\)\}තුන/u', $last);
    }

    /** @return list<string> */
    private function events(string $ass): array
    {
        return array_values(array_filter(explode("\n", $ass), fn ($l) => str_starts_with($l, 'Dialogue:') && ! str_contains($l, ',Watermark,')));
    }

    /** [start, end] seconds of a Dialogue line. */
    private function span(string $event): array
    {
        $toSeconds = fn (string $t) => (fn ($h, $m, $s) => $h * 3600 + $m * 60 + $s)(...array_map('floatval', explode(':', $t)));
        $parts = explode(',', $event);

        return [$toSeconds($parts[1]), $toSeconds($parts[2])];
    }

    public function test_only_one_caption_shows_at_a_time_like_the_preview(): void
    {
        // Bold: pops in, stays fully visible to its end, thick outline and an offset shadow.
        $bold = ['animation' => 'pop', 'lineTransition' => 'none', 'outlineWidth' => 8, 'shadowOpacity' => 70, 'shadowBlur' => 0, 'shadowOffsetY' => 6, 'backgroundOpacity' => 0];
        $ass = $this->renderer->render([
            ['start' => 2.5, 'end' => 4.0, 'text' => 'Two'],
            ['start' => 1.0, 'end' => 3.0, 'text' => 'One'], // runs past the start of "Two"
            ['start' => 4.0, 'end' => 5.0, 'text' => '   '], // empty: never takes over
        ], $bold, 1920, 1080);

        $events = $this->events($ass);
        $one = array_values(array_filter($events, fn ($e) => str_ends_with($e, 'One')));
        $two = array_values(array_filter($events, fn ($e) => str_ends_with($e, 'Two')));
        $this->assertCount(2, $one, 'shadow + text');
        $this->assertCount(2, $two);
        foreach ($one as $e) {
            $this->assertSame([1.0, 2.5], $this->span($e), '"One" ends where "Two" starts');
        }
        foreach ($two as $e) {
            $this->assertSame([2.5, 4.0], $this->span($e));
            $this->assertStringContainsString('\fscx60\fscy60\t(0,230,0.6,\fscx104\fscy104)\t(230,340,\fscx100\fscy100)', $e, 'pops like the preview');
        }
    }

    public function test_word_by_word_styles_are_cut_off_when_the_next_line_starts(): void
    {
        $words = [['text' => 'Hello', 'start' => 1.0, 'end' => 1.6], ['text' => 'there', 'start' => 1.6, 'end' => 2.4], ['text' => 'friend', 'start' => 2.4, 'end' => 3.0]];
        $ass = $this->renderer->render([
            ['start' => 1.0, 'end' => 3.0, 'text' => 'Hello there friend', 'words' => $words],
            ['start' => 2.0, 'end' => 3.5, 'text' => 'Next'],
        ], ['animation' => 'karaoke', 'shadowOpacity' => 0, 'backgroundOpacity' => 0], 1920, 1080);

        $first = array_filter($this->events($ass), fn ($e) => ! str_ends_with($e, 'Next'));
        $this->assertNotEmpty($first);
        foreach ($first as $e) {
            [$from, $to] = $this->span($e);
            $this->assertLessThanOrEqual(2.0, $to, 'no word frame of the old line after the new one starts');
            $this->assertLessThan(2.0, $from);
        }
    }

    public function test_of_two_captions_starting_together_the_later_one_shows(): void
    {
        $ass = $this->renderer->render([
            ['start' => 1.0, 'end' => 2.0, 'text' => 'Old'],
            ['start' => 1.0, 'end' => 2.0, 'text' => 'New'],
        ], ['animation' => 'none', 'shadowOpacity' => 0, 'backgroundOpacity' => 0], 1920, 1080);

        $events = $this->events($ass);
        $this->assertCount(1, $events);
        $this->assertStringEndsWith('New', $events[0]);
    }

    public function test_normalizer_accepts_the_key_word_reveal_and_new_animations(): void
    {
        $style = $this->normalizer->normalizePartial([
            'emphasis' => 'stack', 'emphasisColor' => '#b6ff3b', 'emphasisScale' => 999,
            'lineTransition' => 'reveal', 'animation' => 'wipe',
        ]);

        $this->assertSame(['emphasis' => 'stack', 'emphasisColor' => '#B6FF3B', 'emphasisScale' => 250, 'lineTransition' => 'reveal', 'animation' => 'wipe'], $style);
        $this->assertSame([], $this->normalizer->normalizePartial(['emphasis' => 'huge', 'animation' => 'spin']));
        $this->assertSame('none', $this->normalizer->normalize([])['emphasis'], 'older styles have no key word');
    }

    public function test_the_key_word_is_the_longest_word_ignoring_punctuation(): void
    {
        $on = ['emphasis' => 'keyword', 'animation' => 'none'];

        $this->assertSame(3, $this->renderer->keywordIndex('අනේ බං මේ bundle එක', $on));
        $this->assertSame(0, $this->renderer->keywordIndex('Hello hello!!!', $on), 'a tie goes to the first word; "!!!" does not count');
        $this->assertSame(-1, $this->renderer->keywordIndex('අනේ බං', ['emphasis' => 'none', 'animation' => 'none']));
        $this->assertSame(-1, $this->renderer->keywordIndex('අනේ බං', ['emphasis' => 'keyword', 'animation' => 'typewriter']), 'typewriter reveals text its own way');
    }

    public function test_the_key_word_can_be_picked_per_caption(): void
    {
        $on = ['emphasis' => 'keyword', 'animation' => 'none'];

        $this->assertSame(1, $this->renderer->keywordIndex('අනේ බං මේ bundle එක', $on + ['keyWord' => 'බං']));
        $this->assertSame(1, $this->renderer->keywordIndex('Big NEWS, today', $on + ['keyWord' => 'news']), 'case and punctuation are ignored');
        $this->assertSame(3, $this->renderer->keywordIndex('අනේ බං මේ bundle එක', $on + ['keyWord' => 'gone']), 'a word no longer in the text falls back to the longest');
        $this->assertSame(-1, $this->renderer->keywordIndex('අනේ බං මේ bundle එක', $on + ['keyWord' => false]), 'false = no key word');
    }

    public function test_the_export_uses_each_captions_picked_key_word(): void
    {
        $style = ['animation' => 'none', 'lineTransition' => 'none', 'fontSize' => 60, 'emphasis' => 'keyword', 'emphasisScale' => 200,
            'emphasisColor' => '#00FF00', 'shadowOpacity' => 0, 'backgroundOpacity' => 0];
        $ass = $this->renderer->render([
            ['start' => 0, 'end' => 1, 'text' => 'මේ skin bundle එක', 'key_word' => 'skin'],
            ['start' => 1, 'end' => 2, 'text' => 'මේ skin bundle එක', 'key_word' => false],
        ], $style, 1080, 1920);

        [$first, $second] = array_values(array_filter($this->events($ass), fn ($e) => str_contains($e, ',Text,')));
        $this->assertStringContainsString('{\1c&H00FF00&\fs145.2}skin{', $first, 'the picked word is the key word');
        $this->assertStringContainsString(' bundle ', $first, 'the longest word is not');
        $this->assertStringNotContainsString('&H00FF00&', $second, 'the second caption has no key word');
    }

    public function test_stacked_key_word_is_bigger_coloured_and_on_its_own_line_on_every_layer(): void
    {
        $ass = $this->renderer->render(
            [['start' => 0, 'end' => 2, 'text' => 'මේ skin bundle එක']],
            ['animation' => 'none', 'lineTransition' => 'none', 'fontSize' => 60, 'emphasis' => 'stack', 'emphasisScale' => 200,
                'emphasisColor' => '#00FF00', 'textColor' => '#FFFFFF', 'shadowOpacity' => 80, 'shadowBlur' => 20, 'shadowOffsetY' => 0,
                'backgroundOpacity' => 50],
            1080, 1920,
        );
        [$box, $shadow, $text] = $this->events($ass);

        // Text layer: a line break before and after the key word, which is twice the size and green, then back to normal.
        $this->assertMatchesRegularExpression('/skin\\\\N\{\\\\1c&H00FF00&\\\\fs145.2\}bundle\{\\\\fs72.6\\\\1c&HFFFFFF&\}\\\\N/u', $text);
        // Shadow and box layers get the same size and line breaks (so they line up) but not the colour.
        foreach ([$shadow, $box] as $layer) {
            $this->assertStringContainsString('skin\N{\fs145.2}bundle{\fs72.6}\N', $layer);
            $this->assertStringNotContainsString('&H00FF00&', $layer);
        }
    }

    public function test_reveal_shows_each_word_when_it_is_spoken_and_keeps_it(): void
    {
        $ass = $this->renderer->render(
            [['start' => 10, 'end' => 13, 'text' => 'එක දෙක තුන', 'words' => [
                ['text' => 'එක', 'start' => 10, 'end' => 11], ['text' => 'දෙක', 'start' => 11, 'end' => 12], ['text' => 'තුන', 'start' => 12, 'end' => 13],
            ]]],
            ['animation' => 'none', 'lineTransition' => 'reveal', 'shadowOpacity' => 0, 'backgroundOpacity' => 0],
            1280, 720,
        );
        [$text] = $this->events($ass);

        $this->assertMatchesRegularExpression('/\\\\1a&HFF&\\\\3a&HFF&\\\\t\(0,120,\\\\1a&H00&\\\\3a&H00&\)\}එක/u', $text);
        $this->assertMatchesRegularExpression('/\\\\1a&HFF&\\\\3a&HFF&\\\\t\(2000,2120,\\\\1a&H00&\\\\3a&H00&\)\}තුන/u', $text);
        $this->assertStringNotContainsString('\1a&HFF&\3a&HFF&)', $text, 'no word fades out before the caption ends');
    }

    public function test_zoom_tilt_and_wipe_entrances(): void
    {
        $tags = fn (string $animation) => $this->events($this->renderer->render(
            [['start' => 0, 'end' => 2, 'text' => 'Hello']],
            ['animation' => $animation, 'lineTransition' => 'none', 'shadowOpacity' => 0, 'backgroundOpacity' => 0, 'maxWidth' => 80, 'padding' => 0, 'fontSize' => 54],
            1000, 1000,
        ))[0];

        $this->assertStringContainsString('\fscx135\fscy135\t(0,260,0.5,\fscx100\fscy100)', $tags('zoom'));
        $this->assertStringContainsString('\frz-9\t(0,320,0.6,\frz0)', $tags('tilt'));
        // 80% of 1000 px wraps at 800 px around the centre: clip from x = 100 − 50 (one font size of room) to 950.
        $this->assertStringContainsString('\clip(50,0,50,1000)\t(0,420,0.7,\clip(50,0,950,1000))', $tags('wipe'));
    }
}
