<?php

namespace Tests\Feature;

use App\Models\IssueReport;
use App\Models\User;
use App\Notifications\InApp\IssueResolved;
use App\Notifications\IssueReported;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/** "Report a problem" from the editors, and the admin's ticket list. */
class IssueReportTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake(IssueReport::DISK);
    }

    public function test_a_user_reports_a_problem_with_a_screenshot_and_admins_are_told(): void
    {
        Notification::fake();
        $admin = User::factory()->create(['role' => 'admin']);
        [$user, $headers] = $this->userWithToken();

        $response = $this->withHeaders($headers)->post('/api/issues', [
            'source' => 'caption-studio',
            'description' => 'The shortcuts dialog is white on white.',
            'page_url' => '/projects/abc/editor',
            'context' => ['browser' => 'Chrome 140', 'screen' => '1920x1080', 'secret' => 'dropped'],
            'attachment' => UploadedFile::fake()->image('shot.png', 800, 450),
        ], ['Accept' => 'application/json']);

        $response->assertCreated()->assertJsonPath('data.issue.status', 'open')->assertJsonPath('data.issue.attachment.mime', 'image/png');
        $report = IssueReport::firstOrFail();
        $this->assertSame($user->id, $report->user_id);
        $this->assertSame(['browser' => 'Chrome 140', 'screen' => '1920x1080'], $report->context);
        Storage::disk(IssueReport::DISK)->assertExists($report->attachment_path);
        $this->assertStringNotContainsString($report->attachment_path, $response->getContent(), 'storage path not exposed');
        Notification::assertSentTo($admin, IssueReported::class, fn (IssueReported $n, array $channels) => in_array('database', $channels, true)
            && $n->toArray($admin)['link'] === '/admin/issues');

        $this->withHeaders($headers)->getJson('/api/issues')->assertJsonCount(1, 'data.issues');
        $this->withHeaders($headers)->get("/api/issues/{$report->uuid}/attachment")->assertOk()->assertHeader('Content-Type', 'image/png');
    }

    public function test_a_short_screen_recording_can_be_attached_but_other_files_cannot(): void
    {
        [, $headers] = $this->userWithToken();

        $this->withHeaders($headers)->post('/api/issues', [
            'source' => 'video-editor', 'description' => 'Export stops at 50%.',
            'attachment' => UploadedFile::fake()->create('rec.webm', 2048, 'video/webm'),
        ], ['Accept' => 'application/json'])->assertCreated();

        $this->withHeaders($headers)->post('/api/issues', [
            'source' => 'video-editor', 'description' => 'Here is a script.',
            'attachment' => UploadedFile::fake()->create('evil.php', 1, 'application/x-php'),
        ], ['Accept' => 'application/json'])->assertUnprocessable()->assertJsonValidationErrors('attachment');
    }

    public function test_others_cannot_see_a_report_or_reach_the_admin_list(): void
    {
        $report = IssueReport::factory()->create(['attachment_path' => 'issues/x/shot.png', 'attachment_mime' => 'image/png']);
        Storage::disk(IssueReport::DISK)->put('issues/x/shot.png', 'png');
        [, $headers] = $this->userWithToken();

        $this->withHeaders($headers)->get("/api/issues/{$report->uuid}/attachment")->assertNotFound();
        $this->withHeaders($headers)->getJson('/api/issues')->assertJsonCount(0, 'data.issues');
        $this->withHeaders($headers)->getJson('/api/admin/issues')->assertForbidden();
        $this->withHeaders($headers)->patchJson("/api/admin/issues/{$report->uuid}", ['status' => 'resolved'])->assertForbidden();
    }

    public function test_resolving_a_report_notifies_the_user_once_with_the_answer(): void
    {
        $report = IssueReport::factory()->create(['description' => 'Bold captions overlap after export.']);
        [, $headers] = $this->userWithToken(['role' => 'admin']);

        $this->withHeaders($headers)->getJson('/api/admin/issues')->assertJsonPath('data.issues.0.uuid', $report->uuid)->assertJsonPath('data.counts.open', 1)
            ->assertJsonPath('data.issues.0.user.email', $report->user->email);
        $this->withHeaders($headers)->patchJson("/api/admin/issues/{$report->uuid}", ['status' => 'in_progress'])->assertOk();
        $this->assertDatabaseCount('notifications', 0);

        $this->withHeaders($headers)->patchJson("/api/admin/issues/{$report->uuid}", ['status' => 'resolved', 'reply' => 'Fixed in today’s update.'])
            ->assertOk()->assertJsonPath('data.issue.status', 'resolved');
        $this->withHeaders($headers)->patchJson("/api/admin/issues/{$report->uuid}", ['status' => 'resolved', 'reply' => 'Fixed in today’s update.'])->assertOk();

        $notes = $report->user->fresh()->notifications;
        $this->assertCount(1, $notes, 'told once');
        $this->assertSame(IssueResolved::class, $notes[0]->type);
        $this->assertStringContainsString('Fixed in today’s update.', $notes[0]->data['body']);
        $this->assertStringContainsString('Bold captions overlap', $notes[0]->data['body']);
        $this->assertNotNull($report->fresh()->resolved_at);
    }

    public function test_reports_are_rate_limited(): void
    {
        config(['support.reports_per_hour' => 2]);
        [, $headers] = $this->userWithToken();
        $send = fn () => $this->withHeaders($headers)->postJson('/api/issues', ['source' => 'app', 'description' => 'Something broke.']);

        $send()->assertCreated();
        $send()->assertCreated();
        $send()->assertStatus(429);
    }
}
