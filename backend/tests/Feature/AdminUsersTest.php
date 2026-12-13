<?php

namespace Tests\Feature;

use App\Models\Payment;
use App\Models\Project;
use App\Models\UsageRecord;
use App\Models\User;
use App\Services\Usage\UsageService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

/** Admin Users page: list everyone, change plans (incl. the unsold Unlimited plan), reset accounts. */
class AdminUsersTest extends TestCase
{
    use RefreshDatabase;

    /** @return array{0: User, 1: array<string, string>} */
    private function admin(): array
    {
        return $this->userWithToken(['role' => 'admin']);
    }

    public function test_only_admins_can_use_the_users_pages(): void
    {
        [, $headers] = $this->userWithToken();
        $other = User::factory()->create();

        $this->withHeaders($headers)->getJson('/api/admin/users')->assertForbidden();
        $this->withHeaders($headers)->getJson('/api/admin/users/insights')->assertForbidden();
        $this->withHeaders($headers)->putJson("/api/admin/users/{$other->uuid}/plan", ['plan' => 'unlimited'])->assertForbidden();
        $this->assertNotSame('unlimited', $other->refresh()->plan);
    }

    public function test_lists_users_with_their_current_plan_and_filters_by_plan(): void
    {
        [, $headers] = $this->admin();
        $pro = User::factory()->pro()->create(['name' => 'Nimal Pro']);
        $lapsed = User::factory()->create(['plan' => 'pro', 'plan_expires_at' => now()->subDay()]);

        $users = $this->withHeaders($headers)->getJson('/api/admin/users')->assertOk()->json('data.users');
        $this->assertCount(3, $users);
        $this->assertSame('free', collect($users)->firstWhere('uuid', $lapsed->uuid)['plan']);

        $this->withHeaders($headers)->getJson('/api/admin/users?plan=pro')->assertOk()
            ->assertJsonCount(1, 'data.users')->assertJsonPath('data.users.0.uuid', $pro->uuid);
        $this->withHeaders($headers)->getJson('/api/admin/users?search=Nimal')->assertJsonCount(1, 'data.users');
        $this->withHeaders($headers)->getJson('/api/admin/users?plan=free')->assertJsonMissing(['uuid' => $pro->uuid]);
    }

    public function test_groups_users_by_how_they_use_the_site_and_sorts_by_activity(): void
    {
        [$admin, $headers] = $this->admin();
        $act = fn (User $u, int $n, $at = null) => collect(range(1, $n))->each(fn () => UsageRecord::create(['user_id' => $u->id, 'action' => UsageRecord::ACTION_AI_REQUEST, 'quantity' => 1, 'unit' => 'requests'])
            ->forceFill(['created_at' => $at ?? now()])->save());
        $idle = User::factory()->create(['created_at' => now()->subDays(20)]);
        $heavyFree = User::factory()->create(['created_at' => now()->subDays(20)]);
        $act($heavyFree, 16);
        $old = User::factory()->create(['created_at' => now()->subDays(90)]);
        $act($old, 2, now()->subDays(60));
        $ending = User::factory()->pro()->create(['plan_expires_at' => now()->addDays(5), 'created_at' => now()->subDays(20)]);
        $lapsed = User::factory()->create(['plan' => 'pro', 'plan_expires_at' => now()->subDays(3), 'created_at' => now()->subDays(20)]);
        $admin->forceFill(['created_at' => now()->subDays(20)])->save();

        $segment = fn (string $s) => collect($this->withHeaders($headers)->getJson("/api/admin/users?segment={$s}")->assertOk()->json('data.users'))->pluck('uuid')->all();
        $this->assertContains($idle->uuid, $segment('never_used'));
        $this->assertNotContains($heavyFree->uuid, $segment('never_used'));
        $this->assertSame([$heavyFree->uuid], $segment('power'));
        $this->assertSame([$heavyFree->uuid], $segment('free_heavy'));
        $this->assertSame([$old->uuid], $segment('dormant'));
        $this->assertSame([$ending->uuid], $segment('pro_ending'));
        $this->assertSame([$lapsed->uuid], $segment('lapsed'));
        $this->assertSame([], $segment('new'));

        $users = $this->withHeaders($headers)->getJson('/api/admin/users?sort=usage')->json('data.users');
        $this->assertSame($heavyFree->uuid, $users[0]['uuid']);
        $this->assertSame(16, $users[0]['actions_30d']);

        $insights = $this->withHeaders($headers)->getJson('/api/admin/users/insights')->assertOk();
        $insights->assertJsonPath('data.segments.power', 1)->assertJsonPath('data.segments.lapsed', 1)->assertJsonPath('data.top.0.uuid', $heavyFree->uuid);
    }

    public function test_user_details_show_contact_activity_payments_and_projects(): void
    {
        [, $headers] = $this->admin();
        $user = User::factory()->create(['whatsapp_number' => '+94755173298', 'whatsapp_opt_in' => true]);
        Project::factory()->create(['user_id' => $user->id, 'name' => 'Kandy vlog']);
        UsageRecord::create(['user_id' => $user->id, 'action' => UsageRecord::ACTION_CAPTION_GENERATION, 'quantity' => 2.5, 'unit' => 'minutes']);
        Payment::factory()->approved()->create(['user_id' => $user->id, 'amount' => 490]);

        $details = $this->withHeaders($headers)->getJson("/api/admin/users/{$user->uuid}")->assertOk()->json('data.user.details');

        $this->assertSame('+94755173298', $details['whatsapp_number']);
        $this->assertTrue($details['whatsapp_opt_in']);
        $this->assertSame(490, $details['paid_total']);
        $this->assertSame(['times' => 1, 'amount' => 2.5], $details['totals']['caption_generation']);
        $this->assertSame('Kandy vlog', $details['recent_projects'][0]['name']);
        $this->assertCount(30, $details['activity']);
        $this->assertSame(1, end($details['activity'])['actions']);
    }

    public function test_admin_can_give_unlimited_with_no_end_date_and_it_has_no_limits(): void
    {
        [, $headers] = $this->admin();
        $user = User::factory()->create();

        $this->withHeaders($headers)->putJson("/api/admin/users/{$user->uuid}/plan", ['plan' => 'unlimited'])
            ->assertOk()->assertJsonPath('data.user.plan', 'unlimited')->assertJsonPath('data.user.plan_expires_at', null);

        $usage = app(UsageService::class)->summary($user->refresh());
        $this->assertNull($usage['caption_minutes']['limit']);
        $this->assertNull($usage['renders']['limit']);
        $this->assertTrue($usage['features']['premium_styles']);

        $this->withHeaders($headers)->putJson("/api/admin/users/{$user->uuid}/plan", ['plan' => 'pro', 'expires_at' => now()->addDays(10)->toDateString()])
            ->assertOk()->assertJsonPath('data.user.plan', 'pro');
        $this->assertTrue($user->refresh()->plan_expires_at->isSameDay(now()->addDays(10)));

        $this->withHeaders($headers)->putJson("/api/admin/users/{$user->uuid}/plan", ['plan' => 'gold'])->assertUnprocessable();
    }

    public function test_unlimited_is_never_offered_for_sale(): void
    {
        [, $headers] = $this->userWithToken();

        $this->withHeaders($headers)->getJson('/api/billing')->assertOk()->assertJsonMissing(['plan' => 'unlimited']);
        $this->withHeaders($headers)->postJson('/api/billing/payments', ['period' => 'monthly', 'plan' => 'unlimited', 'note' => 'x']);
        $this->assertDatabaseMissing('payments', ['plan' => 'unlimited']);
    }

    public function test_reset_password_signs_the_user_out_everywhere(): void
    {
        [, $headers] = $this->admin();
        $user = User::factory()->create();
        $user->createToken('phone');

        $this->withHeaders($headers)->putJson("/api/admin/users/{$user->uuid}/password", ['password' => 'short'])->assertUnprocessable();
        $this->withHeaders($headers)->putJson("/api/admin/users/{$user->uuid}/password", ['password' => 'newpass123'])->assertOk();

        $this->assertTrue(Hash::check('newpass123', $user->refresh()->password));
        $this->assertSame(0, $user->tokens()->count());
    }

    public function test_reset_usage_gives_a_fresh_month_but_keeps_the_records(): void
    {
        [, $headers] = $this->admin();
        $user = User::factory()->create();
        app(UsageService::class)->record($user, UsageRecord::ACTION_CAPTION_GENERATION, 600, 'seconds');
        $this->travel(1)->seconds();

        $this->withHeaders($headers)->postJson("/api/admin/users/{$user->uuid}/usage-reset")
            ->assertOk()->assertJsonPath('data.user.usage.caption_minutes.used', 0);
        $this->assertSame(1, UsageRecord::where('user_id', $user->id)->count());
    }

    public function test_admin_lists_a_users_devices_and_signs_one_out(): void
    {
        [, $headers] = $this->admin();
        $user = User::factory()->create();
        $a = $user->createToken('a')->accessToken;
        $user->createToken('b');

        $sessions = $this->withHeaders($headers)->getJson("/api/admin/users/{$user->uuid}/sessions")
            ->assertOk()->assertJsonCount(2, 'data.sessions')->json('data.sessions');
        $this->assertArrayNotHasKey('token', $sessions[0]);

        $this->withHeaders($headers)->deleteJson("/api/admin/users/{$user->uuid}/sessions/{$a->id}")->assertOk();
        $this->assertSame(1, $user->tokens()->count());

        // Already-gone device: a clear 404, not a silent success.
        $this->withHeaders($headers)->deleteJson("/api/admin/users/{$user->uuid}/sessions/{$a->id}")->assertNotFound();
    }

    public function test_sign_out_and_delete_projects(): void
    {
        [, $headers] = $this->admin();
        $user = User::factory()->create();
        $user->createToken('a');
        $user->createToken('b');
        Project::factory()->count(2)->create(['user_id' => $user->id]);
        $kept = Project::factory()->create();

        $this->withHeaders($headers)->postJson("/api/admin/users/{$user->uuid}/sign-out")->assertOk()->assertJsonPath('data.sessions', 2);
        $this->withHeaders($headers)->deleteJson("/api/admin/users/{$user->uuid}/projects")->assertOk()->assertJsonPath('data.projects', 2);

        $this->assertSame(0, Project::where('user_id', $user->id)->count());
        $this->assertNotNull($kept->fresh());
        $this->assertNotNull($user->fresh());
    }
}
