<?php

namespace Tests\Feature;

use App\Models\MediaFile;
use App\Models\Project;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/** Projects their owner leaves alone for 28 days are deleted with their files. */
class InactiveProjectsTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('local');
        config(['captions.inactive_project_days' => 28]);
    }

    private function projectWithVideo(User $user, array $attributes = []): Project
    {
        $project = Project::factory()->create($attributes + ['user_id' => $user->id, 'status' => Project::STATUS_READY]);
        Storage::disk('local')->put("media/{$project->uuid}/v.mp4", 'video');
        MediaFile::create(['project_id' => $project->id, 'file_path' => "media/{$project->uuid}/v.mp4", 'file_name' => 'v.mp4', 'original_name' => 'v.mp4', 'disk' => 'local', 'mime_type' => 'video/mp4', 'file_size' => 5]);

        return $project;
    }

    public function test_projects_unused_for_28_days_are_deleted_with_their_files(): void
    {
        $user = User::factory()->create();
        $old = $this->projectWithVideo($user, ['last_active_at' => now()->subDays(29)]);
        $recent = $this->projectWithVideo($user, ['last_active_at' => now()->subDays(27)]);
        $rendering = $this->projectWithVideo($user, ['last_active_at' => now()->subDays(40), 'status' => Project::STATUS_RENDERING]);

        $this->artisan('projects:prune-inactive')->assertSuccessful();

        $this->assertSoftDeleted($old);
        Storage::disk('local')->assertMissing("media/{$old->uuid}/v.mp4");
        $this->assertNotSoftDeleted($recent);
        Storage::disk('local')->assertExists("media/{$recent->uuid}/v.mp4");
        $this->assertNotSoftDeleted($rendering); // a running job keeps its files
    }

    public function test_dry_run_and_zero_days_delete_nothing(): void
    {
        $old = $this->projectWithVideo(User::factory()->create(), ['last_active_at' => now()->subDays(60)]);

        $this->artisan('projects:prune-inactive --dry-run')->assertSuccessful();
        config(['captions.inactive_project_days' => 0]);
        $this->artisan('projects:prune-inactive')->assertSuccessful();

        $this->assertNotSoftDeleted($old);
    }

    public function test_the_owner_using_a_project_restarts_its_countdown_and_the_api_shows_days_left(): void
    {
        [$user, $headers] = $this->userWithToken();
        $project = $this->projectWithVideo($user, ['last_active_at' => now()->subDays(20)]);

        $this->withHeaders($headers)->getJson('/api/projects')
            ->assertOk()->assertJsonPath('data.projects.0.days_left', 8);

        // Opening it restarts the count (seen from the next request on).
        $this->withHeaders($headers)->getJson("/api/projects/{$project->uuid}")->assertOk();
        $this->assertTrue($project->fresh()->last_active_at->isToday());
        $this->withHeaders($headers)->getJson('/api/projects')
            ->assertOk()->assertJsonPath('data.projects.0.days_left', 28);
    }

    public function test_someone_else_looking_at_a_project_does_not_keep_it_alive(): void
    {
        $owner = User::factory()->create();
        $project = $this->projectWithVideo($owner, ['last_active_at' => now()->subDays(20)]);
        [, $headers] = $this->userWithToken();

        $this->withHeaders($headers)->getJson("/api/projects/{$project->uuid}")->assertForbidden();

        $this->assertTrue($project->fresh()->last_active_at->lt(now()->subDays(19)));
    }

    public function test_new_projects_start_with_the_full_period(): void
    {
        $project = Project::factory()->create();

        $this->assertSame(28, $project->daysUntilDeletion());
    }
}
