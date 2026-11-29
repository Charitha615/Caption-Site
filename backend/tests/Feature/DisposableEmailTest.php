<?php

namespace Tests\Feature;

use App\Models\BlockedEmailDomain;
use App\Models\User;
use App\Services\Auth\EmailDomainChecker;
use App\Support\DisposableEmail;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/** Temp-mail addresses can't sign up with a password, and never get the free Pro trial. */
class DisposableEmailTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('local');
        DisposableEmail::flush();
    }

    protected function tearDown(): void
    {
        DisposableEmail::flush();
        parent::tearDown();
    }

    public function test_known_temp_mail_domains_and_their_subdomains_are_disposable(): void
    {
        $this->assertTrue(DisposableEmail::isDisposable('someone@mailinator.com'));
        $this->assertTrue(DisposableEmail::isDisposable('Someone@Inbox.Mailinator.COM'));
        $this->assertTrue(DisposableEmail::isDisposable('x@10minutemail.com'));
        $this->assertFalse(DisposableEmail::isDisposable('nimal@gmail.com'));
        $this->assertFalse(DisposableEmail::isDisposable('kamal@company.lk'));
        $this->assertFalse(DisposableEmail::isDisposable('not-an-email'));
    }

    public function test_extra_and_allowed_domains_come_from_config(): void
    {
        config(['auth.disposable_emails.extra' => ['spam.lk'], 'auth.disposable_emails.allow' => ['mailinator.com']]);

        $this->assertTrue(DisposableEmail::isDisposable('a@spam.lk'));
        $this->assertFalse(DisposableEmail::isDisposable('a@mailinator.com'));
    }

    public function test_sign_up_and_email_change_refuse_temp_mail(): void
    {
        $this->postJson('/api/auth/register', ['name' => 'Temp', 'email' => 'temp@mailinator.com', 'password' => 'password123'])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('email');
        $this->assertDatabaseMissing('users', ['email' => 'temp@mailinator.com']);

        [, $headers] = $this->userWithToken();
        $this->withHeaders($headers)->patchJson('/api/me', ['email' => 'new@guerrillamail.com'])->assertUnprocessable()->assertJsonValidationErrors('email');
    }

    public function test_an_older_temp_mail_account_gets_no_trial(): void
    {
        // Signed up before the block (or through a gap): still no trial.
        [, $headers] = $this->userWithToken(['email' => 'old@mailinator.com']);

        $this->withHeaders($headers)->getJson('/api/usage')->assertJsonPath('data.usage.trial.eligible', false);
        $this->withHeaders($headers)->postJson('/api/billing/trial')
            ->assertUnprocessable()
            ->assertJsonPath('errors.trial.0', 'The free trial needs your own email address, not a temporary one.');
    }

    public function test_the_list_is_updated_from_the_source_and_a_broken_download_is_ignored(): void
    {
        $fresh = implode("\n", array_map(fn ($i) => "temp{$i}.example-mail.net", range(1, 1200)))."\nbrandnewtempmail.io\n";
        Http::fake(['raw.githubusercontent.com/*' => Http::sequence()->push($fresh)->push("gmail.com\n".$fresh)->push('', 500)]);

        $this->artisan('emails:update-disposable-domains')->assertSuccessful();
        $this->assertTrue(DisposableEmail::isDisposable('a@brandnewtempmail.io'));

        $this->artisan('emails:update-disposable-domains')->assertFailed();
        $this->artisan('emails:update-disposable-domains')->assertFailed();
        $this->assertFalse(DisposableEmail::isDisposable('a@gmail.com'), 'a list naming gmail.com is never used');
        $this->assertTrue(DisposableEmail::isDisposable('a@brandnewtempmail.io'), 'the last good list is kept');
    }

    private function liveCheck(array $answers): void
    {
        config(['auth.disposable_emails.live_check' => true, 'auth.disposable_emails.live_check_url' => 'https://debounce.test/']);
        Http::fake(['debounce.test/*' => function ($request) use ($answers) {
            parse_str((string) parse_url($request->url(), PHP_URL_QUERY), $query);

            return Http::response(['disposable' => ($answers[substr($query['email'], 6)] ?? false) ? 'true' : 'false']);
        }]);
    }

    public function test_new_temp_mail_domains_are_found_by_the_live_check_and_remembered(): void
    {
        $this->liveCheck(['epaiy.com' => true]);
        $checker = app(EmailDomainChecker::class);

        $this->assertSame(EmailDomainChecker::DISPOSABLE, $checker->check('yeyal81514@epaiy.com'));
        $this->assertSame(EmailDomainChecker::OK, $checker->check('kasun@company.lk'));
        $this->assertSame(EmailDomainChecker::OK, $checker->check('nimal@gmail.com'));
        Http::assertSent(fn ($r) => str_contains($r->url(), 'email=check%40epaiy.com'), 'only the domain is sent');
        Http::assertNotSent(fn ($r) => str_contains($r->url(), 'yeyal81514') || str_contains($r->url(), 'gmail.com'));
        $this->assertDatabaseHas('blocked_email_domains', ['domain' => 'epaiy.com', 'source' => 'auto']);

        // Remembered: still blocked with the lookup down and the cache gone.
        Http::fake(['debounce.test/*' => Http::response('', 500)]);
        cache()->flush();
        $this->assertSame(EmailDomainChecker::DISPOSABLE, $checker->check('other@epaiy.com'));
    }

    public function test_a_failing_lookup_lets_people_sign_up(): void
    {
        config(['auth.disposable_emails.live_check' => true, 'auth.disposable_emails.live_check_url' => 'https://debounce.test/']);
        Http::fake(['debounce.test/*' => Http::response('', 503)]);

        $this->assertSame(EmailDomainChecker::OK, app(EmailDomainChecker::class)->check('kasun@company.lk'));
    }

    public function test_a_domain_without_a_mail_server_is_refused(): void
    {
        config(['auth.disposable_emails.check_dns' => true]);
        $this->app->instance(EmailDomainChecker::class, new EmailDomainChecker(fn (string $domain) => $domain !== 'gmial.co'));

        $this->postJson('/api/auth/register', ['name' => 'Typo', 'email' => 'kasun@gmial.co', 'password' => 'password123'])
            ->assertUnprocessable()->assertJsonPath('errors.email.0', 'This email address can’t receive email. Please check it for typos.');
    }

    public function test_the_sign_up_page_checks_the_email_as_soon_as_it_is_typed(): void
    {
        $this->liveCheck(['epaiy.com' => true]);
        User::factory()->create(['email' => 'taken@company.lk']);
        $check = fn (string $email) => $this->postJson('/api/auth/check-email', ['email' => $email])->assertOk()->json('data');

        $this->assertSame('disposable', $check('yeyal81514@epaiy.com')['status']);
        $this->assertSame('disposable', $check('a@mailinator.com')['status']);
        $this->assertSame('taken', $check('Taken@Company.lk')['status']);
        $this->assertSame('invalid', $check('not-an-email')['status']);
        $this->assertSame(['status' => 'ok', 'message' => null], $check('new@company.lk'));
    }

    public function test_admins_block_and_unblock_domains_and_unblocking_sticks(): void
    {
        $this->liveCheck(['flaky.io' => true]);
        User::factory()->create(['email' => 'one@spam.lk']);
        [, $headers] = $this->userWithToken(['role' => 'admin']);

        $this->withHeaders($headers)->postJson('/api/admin/email-domains', ['domain' => 'someone@Spam.LK'])
            ->assertCreated()->assertJsonPath('data.domain', 'spam.lk')->assertJsonPath('data.accounts', 1);
        $this->assertSame(EmailDomainChecker::DISPOSABLE, app(EmailDomainChecker::class)->check('x@mail.spam.lk'));
        $this->withHeaders($headers)->postJson('/api/admin/email-domains', ['domain' => 'gmail.com'])->assertUnprocessable();

        // The live check got this one wrong: unblocking keeps it allowed for good.
        $this->assertSame(EmailDomainChecker::DISPOSABLE, app(EmailDomainChecker::class)->check('a@flaky.io'));
        $this->withHeaders($headers)->deleteJson('/api/admin/email-domains/flaky.io')->assertOk();
        cache()->flush();
        $this->assertSame(EmailDomainChecker::OK, app(EmailDomainChecker::class)->check('a@flaky.io'));
        $this->withHeaders($headers)->getJson('/api/admin/email-domains')->assertJsonFragment(['domain' => 'flaky.io', 'source' => 'allowed']);

        $this->app['auth']->forgetGuards(); // the next requests come from a member, not the admin
        [, $member] = $this->userWithToken();
        $this->withHeaders($member)->postJson('/api/admin/email-domains', ['domain' => 'x.com'])->assertForbidden();
        $this->assertSame(0, BlockedEmailDomain::where('domain', 'x.com')->count());
    }
}
