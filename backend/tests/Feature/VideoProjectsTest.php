<?php

namespace Tests\Feature;

use App\Models\VideoProject;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/** Video editor projects saved to the account: layout only, per-plan limit, owner only. */
class VideoProjectsTest extends TestCase
{
    use RefreshDatabase;

    /** @return array<string, mixed> */
    private function payload(string $name = 'Ella trip'): array
    {
        return [
            'name' => $name,
            'aspect' => '9:16',
            'data' => [
                'version' => 1,
                'tracks' => [['id' => 't1', 'kind' => 'video']],
                'clips' => [['id' => 'c1', 'start' => 2, 'duration' => 8.5], ['id' => 'c2', 'start' => 0, 'duration' => 3]],
                'media' => [['id' => 'm1', 'kind' => 'video', 'name' => 'ella.mp4', 'size' => 1234]],
                'fonts' => [],
                'zoom' => 40,
                'snap' => true,
            ],
            'thumb' => 'data:image/jpeg;base64,/9j/4AAQ',
        ];
    }

    public function test_save_list_open_update_and_delete(): void
    {
        [, $headers] = $this->userWithToken();

        $uuid = $this->withHeaders($headers)->postJson('/api/video-projects', $this->payload())->assertCreated()
            ->assertJsonPath('data.project.duration', 10.5)
            ->assertJsonPath('data.project.clip_count', 2)
            ->json('data.project.uuid');

        $this->withHeaders($headers)->getJson('/api/video-projects')->assertOk()
            ->assertJsonCount(1, 'data.projects')
            ->assertJsonPath('data.projects.0.name', 'Ella trip')
            ->assertJsonMissingPath('data.projects.0.data')
            ->assertJsonPath('data.limit', 5);
        $this->withHeaders($headers)->getJson("/api/video-projects/{$uuid}")->assertOk()
            ->assertJsonPath('data.project.data.media.0.name', 'ella.mp4')
            // Everything the editor needs to reopen it comes back, not only the validated keys.
            ->assertJsonPath('data.project.data.fonts', [])
            ->assertJsonPath('data.project.data.zoom', 40)
            ->assertJsonPath('data.project.data.snap', true);

        $this->withHeaders($headers)->putJson("/api/video-projects/{$uuid}", $this->payload('Ella trip v2'))->assertOk()->assertJsonPath('data.project.name', 'Ella trip v2');
        $this->withHeaders($headers)->deleteJson("/api/video-projects/{$uuid}")->assertOk();
        $this->assertSame(0, VideoProject::count());
    }

    public function test_free_keeps_five_projects_and_pro_more(): void
    {
        [$user, $headers] = $this->userWithToken();
        VideoProject::factory()->count(5)->create(['user_id' => $user->id]);

        $this->withHeaders($headers)->postJson('/api/video-projects', $this->payload())->assertStatus(402)->assertJsonPath('code', 'usage_limit_exceeded');

        $user->switchPlan('pro', now()->addMonth());
        $this->app['auth']->forgetGuards();
        $this->withHeaders($headers)->postJson('/api/video-projects', $this->payload())->assertCreated();
    }

    public function test_bad_input_and_other_peoples_projects_are_refused(): void
    {
        [, $headers] = $this->userWithToken();
        $theirs = VideoProject::factory()->create();

        $this->withHeaders($headers)->getJson("/api/video-projects/{$theirs->uuid}")->assertNotFound();
        $this->withHeaders($headers)->putJson("/api/video-projects/{$theirs->uuid}", $this->payload())->assertNotFound();
        $this->withHeaders($headers)->deleteJson("/api/video-projects/{$theirs->uuid}")->assertNotFound();
        $this->withHeaders($headers)->postJson('/api/video-projects', ['data' => ['version' => 2]] + $this->payload())->assertUnprocessable();
        $this->withHeaders($headers)->postJson('/api/video-projects', ['thumb' => 'javascript:alert(1)'] + $this->payload())->assertUnprocessable()->assertJsonValidationErrors('thumb');
        $this->assertSame(1, VideoProject::count());
    }

    public function test_video_projects_unused_for_28_days_are_deleted(): void
    {
        config(['captions.inactive_project_days' => 28]);
        $old = VideoProject::factory()->create(['last_active_at' => now()->subDays(29)]);
        $recent = VideoProject::factory()->create(['last_active_at' => now()->subDays(27)]);

        $this->artisan('projects:prune-inactive', ['--dry-run' => true])->assertSuccessful();
        $this->assertSame(2, VideoProject::count());

        $this->artisan('projects:prune-inactive')->assertSuccessful();
        $this->assertModelMissing($old);
        $this->assertModelExists($recent);
    }

    public function test_opening_or_saving_restarts_the_28_day_count(): void
    {
        config(['captions.inactive_project_days' => 28]);
        [$user, $headers] = $this->userWithToken();
        $project = VideoProject::factory()->create(['user_id' => $user->id, 'last_active_at' => now()->subDays(20)]);

        $this->withHeaders($headers)->getJson('/api/video-projects')->assertOk()->assertJsonPath('data.projects.0.days_left', 8);
        $this->withHeaders($headers)->getJson("/api/video-projects/{$project->uuid}")->assertOk()->assertJsonPath('data.project.days_left', 28);

        $project->forceFill(['last_active_at' => now()->subDays(20)])->save();
        $this->withHeaders($headers)->putJson("/api/video-projects/{$project->uuid}", $this->payload())->assertOk()->assertJsonPath('data.project.days_left', 28);
    }

    public function test_dashboard_lists_video_projects_apart_from_caption_projects(): void
    {
        [$user, $headers] = $this->userWithToken();
        VideoProject::factory()->count(2)->create(['user_id' => $user->id]);
        VideoProject::factory()->create();

        $this->withHeaders($headers)->getJson('/api/dashboard')->assertOk()
            ->assertJsonPath('data.summary.video_projects', 2)
            ->assertJsonCount(2, 'data.recent_video_projects')
            ->assertJsonCount(0, 'data.recent_projects')
            ->assertJsonMissingPath('data.recent_video_projects.0.data');
    }
}
