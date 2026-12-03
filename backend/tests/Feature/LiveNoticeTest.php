<?php

namespace Tests\Feature;

use App\Models\LiveNotice;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/** The live notice: a site-wide banner the admin raises for every signed-in user. */
class LiveNoticeTest extends TestCase
{
    use RefreshDatabase;

    /** @return array{0: User, 1: array<string, string>} */
    private function admin(): array
    {
        return $this->userWithToken(['role' => 'admin']);
    }

    public function test_only_admins_can_raise_or_take_down_a_notice(): void
    {
        [, $headers] = $this->userWithToken();

        $this->withHeaders($headers)->postJson('/api/admin/live-notices', ['message' => 'x', 'level' => 'info', 'dismissible' => true])->assertForbidden();
        $this->withHeaders($headers)->postJson('/api/admin/live-notices/take-down')->assertForbidden();
        $this->assertSame(0, LiveNotice::count());
    }

    public function test_admin_raises_a_notice_and_every_user_sees_it_on_the_unread_check(): void
    {
        [, $adminHeaders] = $this->admin();
        [, $userHeaders] = $this->userWithToken();

        $this->withHeaders($adminHeaders)->postJson('/api/admin/live-notices', [
            'message' => 'Server updating in 10 minutes — please save your work.',
            'level' => 'warning',
            'dismissible' => false,
        ])->assertCreated();

        // Any signed-in user picks it up through the bell's unread check — no second request.
        $this->withHeaders($userHeaders)->getJson('/api/notifications/unread')
            ->assertOk()
            ->assertJsonPath('data.live_notice.message', 'Server updating in 10 minutes — please save your work.')
            ->assertJsonPath('data.live_notice.level', 'warning')
            ->assertJsonPath('data.live_notice.dismissible', false);
    }

    public function test_raising_a_new_notice_replaces_the_one_already_showing(): void
    {
        [, $headers] = $this->admin();
        $this->withHeaders($headers)->postJson('/api/admin/live-notices', ['message' => 'First', 'level' => 'info', 'dismissible' => true])->assertCreated();
        $this->withHeaders($headers)->postJson('/api/admin/live-notices', ['message' => 'Second', 'level' => 'info', 'dismissible' => true])->assertCreated();

        $this->assertSame(1, LiveNotice::where('active', true)->count());
        $this->assertSame('Second', LiveNotice::current()->first()->message);
    }

    public function test_taking_down_the_notice_hides_it_from_users(): void
    {
        [, $adminHeaders] = $this->admin();
        [, $userHeaders] = $this->userWithToken();
        LiveNotice::factory()->create(['message' => 'Showing']);

        $this->withHeaders($adminHeaders)->postJson('/api/admin/live-notices/take-down')->assertOk()->assertJsonPath('data.taken_down', 1);
        $this->withHeaders($userHeaders)->getJson('/api/notifications/unread')->assertOk()->assertJsonPath('data.live_notice', null);
    }

    public function test_expired_and_inactive_notices_are_not_shown(): void
    {
        [, $userHeaders] = $this->userWithToken();
        LiveNotice::factory()->expired()->create();
        LiveNotice::factory()->inactive()->create();

        $this->withHeaders($userHeaders)->getJson('/api/notifications/unread')->assertOk()->assertJsonPath('data.live_notice', null);
    }
}
