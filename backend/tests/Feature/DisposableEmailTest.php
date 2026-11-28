<?php

namespace Tests\Feature;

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
}
