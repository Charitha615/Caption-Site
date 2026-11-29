<?php

namespace App\Support;

use Illuminate\Support\Facades\Storage;

/**
 * Throwaway ("temp mail") addresses. The list is the community-maintained
 * disposable-email-domains blocklist: a copy ships with the app, and
 * `emails:update-disposable-domains` keeps a fresher one in storage. Subdomains count
 * (inbox.mailinator.com is mailinator.com). Extra domains to block, or listed ones to let
 * through, come from config/auth.php.
 */
class DisposableEmail
{
    public const BUNDLED_LIST = 'disposable-email-domains.txt';

    /** The fresher copy written by the update command, on the local disk. */
    public const STORED_LIST = 'disposable-email-domains.txt';

    /** @var array<string, true>|null */
    private static ?array $domains = null;

    public static function isDisposable(string $email): bool
    {
        $domain = mb_strtolower(trim((string) substr(strrchr($email, '@') ?: '', 1)), 'UTF-8');
        $domain = rtrim($domain, '.');
        if ($domain === '') {
            return false;
        }
        $allowed = array_map('strtolower', (array) config('auth.disposable_emails.allow', []));
        $domains = self::domains();
        $labels = explode('.', $domain);
        // The domain itself, then each parent domain (but never a bare top-level domain).
        for ($i = 0; $i < count($labels) - 1; $i++) {
            $candidate = implode('.', array_slice($labels, $i));
            if (in_array($candidate, $allowed, true)) {
                return false;
            }
            if (isset($domains[$candidate])) {
                return true;
            }
        }

        return false;
    }

    /** Listed in DISPOSABLE_EMAILS_ALLOW (or a subdomain of one): never treated as temp mail. */
    public static function isAllowed(string $domain): bool
    {
        $domain = mb_strtolower(trim($domain, '. '), 'UTF-8');
        foreach (array_map('strtolower', (array) config('auth.disposable_emails.allow', [])) as $allowed) {
            if ($domain === $allowed || str_ends_with($domain, '.'.$allowed)) {
                return true;
            }
        }

        return false;
    }

    /**
     * Domains from list text: one per line, comments (#) and blank lines skipped.
     *
     * @return list<string>
     */
    public static function parse(string $text): array
    {
        $domains = [];
        foreach (preg_split('/\R/', $text) ?: [] as $line) {
            $line = mb_strtolower(trim((string) preg_replace('/#.*/', '', $line)), 'UTF-8');
            if (preg_match('/^[a-z0-9-]+(\.[a-z0-9-]+)+$/', $line)) {
                $domains[] = $line;
            }
        }

        return array_values(array_unique($domains));
    }

    /** Forgets the loaded list (after an update, and between tests). */
    public static function flush(): void
    {
        self::$domains = null;
    }

    /** @return array<string, true> */
    private static function domains(): array
    {
        if (self::$domains !== null) {
            return self::$domains;
        }
        $disk = Storage::disk('local');
        $text = $disk->exists(self::STORED_LIST) ? (string) $disk->get(self::STORED_LIST) : '';
        if ($text === '') {
            $text = (string) @file_get_contents(resource_path(self::BUNDLED_LIST));
        }
        $list = [...self::parse($text), ...array_map('strtolower', (array) config('auth.disposable_emails.extra', []))];

        return self::$domains = array_fill_keys($list, true);
    }
}
