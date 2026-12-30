<?php

namespace Tests\Unit;

use App\Services\Caption\CaptionStyleNormalizer;
use App\Services\Rendering\AssCaptionRenderer;
use App\Services\Rendering\FontRegistry;
use App\Services\Rendering\HookLayout;
use Tests\TestCase;

class HookLayoutTest extends TestCase
{
    private function recipes(): array
    {
        return json_decode(file_get_contents(resource_path('captions/hooks.json')), true)['hooks'];
    }

    private function dialogues(array $caption, array $style): array
    {
        $renderer = new AssCaptionRenderer(new CaptionStyleNormalizer, new FontRegistry(sys_get_temp_dir().'/no-fonts-here'));
        $ass = $renderer->render([$caption], $style + ['alignMatrix' => 'center', 'positionY' => 50], 1080, 1080);

        return array_values(array_filter(explode("\n", $ass), fn ($l) => str_starts_with($l, 'Dialogue:')));
    }

    public function test_recipes_match_the_editor_copy_and_the_allowed_and_pro_values(): void
    {
        $keys = array_column($this->recipes(), 'key');
        $this->assertSame(['none', ...$keys], CaptionStyleNormalizer::ENUMS['hook']);
        $this->assertSame($keys, config('plans.premium_effects.hook'));

        $frontend = base_path('../frontend/src/features/editor/model/hooks.json');
        if (! is_file($frontend)) {
            $this->markTestSkipped('Frontend not checked out next to the backend.');
        }
        $this->assertSame($this->recipes(), json_decode(file_get_contents($frontend), true)['hooks'], 'hooks.json copies have drifted');
    }

    /** The same numbers are checked in frontend/src/test/hookCaptions.test.tsx. */
    public function test_words_are_shared_between_the_rows_and_none_is_lost(): void
    {
        $poster = HookLayout::recipe('poster')['rows'];
        $this->assertSame([0, 0, 0, 0, 1], HookLayout::counts($poster, 1));
        $this->assertSame([0, 1, 0, 0, 1], HookLayout::counts($poster, 2));
        $this->assertSame([1, 1, 2, 1, 1], HookLayout::counts($poster, 6));
        foreach ($this->recipes() as $hook) {
            foreach (range(1, 14) as $n) {
                $this->assertSame($n, array_sum(HookLayout::counts($hook['rows'], $n)), "{$hook['key']} with {$n} words");
            }
        }
    }

    public function test_rows_fit_the_width_even_with_one_very_long_word(): void
    {
        foreach ($this->recipes() as $hook) {
            $style = (new CaptionStyleNormalizer)->normalize(['hook' => $hook['key'], 'fontSize' => 100]);
            $words = [['text' => str_repeat('අ', 40), 'start' => 0.0], ['text' => 'දෙක', 'start' => 1.0], ['text' => str_repeat('ක', 40), 'start' => 1.9]];
            $layout = HookLayout::build($words, 0, 2, $style, 800, fn ($t) => mb_strlen($t) * 0.6);
            foreach ($layout['rows'] as $row) {
                $this->assertLessThanOrEqual(800.01, $row['w']);
                $this->assertLessThanOrEqual(1.5, $row['start'], 'a word spoken at the end still shows for half a second');
            }
        }
    }

    public function test_the_export_shows_each_row_when_it_is_spoken_with_its_box_and_underline(): void
    {
        $words = [['text' => 'එක', 'start' => 0, 'end' => 1], ['text' => 'දෙක', 'start' => 1, 'end' => 2], ['text' => 'තුන', 'start' => 2, 'end' => 4]];
        $events = $this->dialogues(['start' => 0, 'end' => 4, 'text' => 'එක දෙක තුන', 'words' => $words], ['hook' => 'poster', 'shadowOpacity' => 0, 'emphasisColor' => '#FFD92E', 'highlightColor' => '#FFE11A']);

        // Big word, box, boxed text, last word, underline.
        $this->assertCount(5, $events);
        $this->assertStringContainsString('0:00:00.00,0:00:04.00', $events[0]);
        $this->assertStringContainsString('එක', $events[0]);
        $this->assertStringContainsString('0:00:01.00,0:00:04.00', $events[1]);
        $this->assertStringContainsString('\1c&H1AE1FF&\bord0\shad0\p4\clip(', $events[1]);
        $this->assertStringContainsString('\frz4', $events[2]);
        $this->assertStringContainsString('0:00:02.00,0:00:04.00', $events[3]);
        $this->assertStringContainsString('\1c&H2ED9FF&', $events[3]);
        $this->assertStringContainsString('0:00:02.16,0:00:04.00', $events[4]);
    }

    public function test_user_text_cannot_inject_tags_and_older_styles_have_no_hook(): void
    {
        $events = $this->dialogues(['start' => 0, 'end' => 2, 'text' => '{\b1}hack'], ['hook' => 'slam', 'shadowOpacity' => 0]);
        $this->assertStringContainsString('\{', $events[0]);
        $this->assertSame('none', (new CaptionStyleNormalizer)->normalize([])['hook']);
        $this->assertSame([], (new CaptionStyleNormalizer)->normalizePartial(['hook' => 'spiral']));
    }
}
