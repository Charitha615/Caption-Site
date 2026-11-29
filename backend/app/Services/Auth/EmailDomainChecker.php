<?php

namespace App\Services\Auth;

use App\Models\BlockedEmailDomain;
use App\Support\AppLog;
use App\Support\DisposableEmail;
use Closure;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Throwable;

/**
 * Whether an email address can be used to sign up (and for the free trial):
 *
 * 1. the bundled temp-mail list (+ DISPOSABLE_EMAILS_EXTRA, minus DISPOSABLE_EMAILS_ALLOW),
 * 2. domains blocked in the admin (or learned from step 4),
 * 3. the domain must have a mail server (MX, or an address record), so the email can arrive,
 * 4. a live temp-mail lookup (DeBounce) for domains no list knows yet — temp-mail sites keep
 *    opening new domains. Only the domain is sent (as check@domain), never the person's address.
 *    A domain it reports is saved as blocked, so it stays blocked even when the lookup is down.
 *
 * Network answers are cached per domain. When a lookup fails, the address is let through
 * (sign-up must not break because another service is down).
 */
class EmailDomainChecker
{
    public const OK = 'ok';

    public const DISPOSABLE = 'disposable';

    public const NO_MAIL_SERVER = 'no_mail_server';

    /** Big mailbox providers: never temp mail, so no lookups. */
    private const TRUSTED = [
        'gmail.com', 'googlemail.com', 'yahoo.com', 'ymail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com',
        'icloud.com', 'me.com', 'mac.com', 'proton.me', 'protonmail.com', 'aol.com', 'zoho.com', 'gmx.com', 'yandex.com',
        'sltnet.lk', 'slt.lk', 'dialog.lk', 'mobitel.lk', 'lankanet.lk',
    ];

    /** @var Closure(string): bool */
    private Closure $mailServerLookup;

    /** @param  (Closure(string): bool)|null  $mailServerLookup  whether a domain can receive email (DNS) */
    public function __construct(?Closure $mailServerLookup = null)
    {
        $this->mailServerLookup = $mailServerLookup ?? fn (string $domain): bool => checkdnsrr($domain.'.', 'MX') || checkdnsrr($domain.'.', 'A') || checkdnsrr($domain.'.', 'AAAA');
    }

    public function check(string $email): string
    {
        $domain = BlockedEmailDomain::normalize((string) substr(strrchr($email, '@') ?: '', 1));
        if ($domain === '' || ! str_contains($domain, '.')) {
            return self::OK; // the format is checked by the email validation rule
        }
        $listed = $this->listedSource($domain);
        if (DisposableEmail::isAllowed($domain) || $listed === BlockedEmailDomain::SOURCE_ALLOWED) {
            return self::OK;
        }
        if ($listed !== null || DisposableEmail::isDisposable($email)) {
            return self::DISPOSABLE;
        }
        if (in_array($domain, self::TRUSTED, true)) {
            return self::OK;
        }

        return Cache::remember("email-domain:{$domain}", now()->addDays(30), fn () => $this->lookUp($domain));
    }

    public function message(string $result): ?string
    {
        return match ($result) {
            self::DISPOSABLE => 'Temporary or disposable email addresses can’t be used. Please use your own email, or continue with Google.',
            self::NO_MAIL_SERVER => 'This email address can’t receive email. Please check it for typos.',
            default => null,
        };
    }

    /** How the domain (or the closest parent domain) is in the table: blocked or allowed; null when it isn't. */
    private function listedSource(string $domain): ?string
    {
        $labels = explode('.', $domain);
        $candidates = [];
        for ($i = 0; $i < count($labels) - 1; $i++) {
            $candidates[] = implode('.', array_slice($labels, $i));
        }

        $rows = BlockedEmailDomain::whereIn('domain', $candidates)->pluck('source', 'domain');
        foreach ($candidates as $candidate) { // closest first: an allowed subdomain beats a blocked parent
            if (isset($rows[$candidate])) {
                return $rows[$candidate];
            }
        }

        return null;
    }

    private function lookUp(string $domain): string
    {
        if (config('auth.disposable_emails.check_dns', true) && ! ($this->mailServerLookup)($domain)) {
            return self::NO_MAIL_SERVER;
        }
        if (! config('auth.disposable_emails.live_check', true)) {
            return self::OK;
        }
        try {
            $response = Http::timeout(4)->connectTimeout(3)->acceptJson()
                ->get((string) config('auth.disposable_emails.live_check_url'), ['email' => "check@{$domain}"]);
            $disposable = $response->successful() && in_array($response->json('disposable'), [true, 'true'], true);
        } catch (Throwable $e) {
            AppLog::warning('emails.live_check_failed', ['domain' => $domain, 'error' => $e->getMessage()]);

            return self::OK;
        }
        if ($disposable) {
            BlockedEmailDomain::firstOrCreate(['domain' => $domain], ['source' => BlockedEmailDomain::SOURCE_AUTO]); // never overrides "allowed"
            AppLog::info('emails.disposable_detected', ['domain' => $domain]);

            return self::DISPOSABLE;
        }

        return self::OK;
    }
}
