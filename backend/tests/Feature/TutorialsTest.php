<?php

namespace Tests\Feature;

use App\Models\Tutorial;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/** The Learn page: admins add YouTube how-to videos, every signed-in user watches them. */
class TutorialsTest extends TestCase
{
    use RefreshDatabase;

    private const VIDEO = ['title' => 'Captions in 2 minutes', 'category' => 'captions', 'youtube_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5'];

    public function test_guests_see_nothing_and_users_cannot_manage_videos(): void
    {
        $this->getJson('/api/tutorials')->assertUnauthorized();

        [, $headers] = $this->userWithToken();
        $tutorial = Tutorial::create(['title' => 'Hidden', 'category' => 'start', 'youtube_id' => 'dQw4w9WgXcQ', 'is_published' => false]);
        Tutorial::create(['title' => 'Second', 'category' => 'start', 'youtube_id' => 'dQw4w9WgXcQ', 'sort_order' => 2]);
        Tutorial::create(['title' => 'First', 'category' => 'ai', 'youtube_id' => 'dQw4w9WgXcQ', 'sort_order' => 1]);

        $titles = $this->withHeaders($headers)->getJson('/api/tutorials')->assertOk()->json('data.tutorials.*.title');
        $this->assertSame(['First', 'Second'], $titles);
        $this->withHeaders($headers)->postJson('/api/admin/tutorials', self::VIDEO)->assertForbidden();
        $this->withHeaders($headers)->putJson("/api/admin/tutorials/{$tutorial->uuid}", self::VIDEO)->assertForbidden();
        $this->withHeaders($headers)->deleteJson("/api/admin/tutorials/{$tutorial->uuid}")->assertForbidden();
    }

    public function test_an_admin_adds_hides_and_deletes_a_video(): void
    {
        [, $headers] = $this->userWithToken(['role' => 'admin']);

        $uuid = $this->withHeaders($headers)->postJson('/api/admin/tutorials', self::VIDEO)->assertCreated()
            ->assertJsonPath('data.tutorial.youtube_id', 'dQw4w9WgXcQ')
            ->assertJsonPath('data.tutorial.is_published', true)
            ->json('data.tutorial.uuid');
        $this->withHeaders($headers)->putJson("/api/admin/tutorials/{$uuid}", ['is_published' => false] + self::VIDEO)->assertOk();
        $this->withHeaders($headers)->getJson('/api/tutorials')->assertJsonPath('data.tutorials.0.is_published', false);

        $this->withHeaders($headers)->postJson('/api/admin/tutorials', ['youtube_url' => 'https://evil.example/watch?v=dQw4w9WgXcQ'] + self::VIDEO)
            ->assertStatus(422)->assertJsonValidationErrors('youtube_url');
        $this->withHeaders($headers)->deleteJson("/api/admin/tutorials/{$uuid}")->assertOk();
        $this->assertSame(0, Tutorial::count());
    }

    public function test_reads_the_video_id_from_every_kind_of_youtube_link(): void
    {
        foreach (['youtu.be/dQw4w9WgXcQ?si=x', 'https://m.youtube.com/watch?app=m&v=dQw4w9WgXcQ', 'https://youtube.com/shorts/dQw4w9WgXcQ', 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'] as $url) {
            $this->assertSame('dQw4w9WgXcQ', Tutorial::youtubeId($url), $url);
        }
        foreach (['', 'https://youtube.com/@sinsub', 'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ', 'https://youtu.be/"><script>', 'https://youtube.com/watch?v[]=a'] as $url) {
            $this->assertNull(Tutorial::youtubeId($url), $url);
        }
    }
}
