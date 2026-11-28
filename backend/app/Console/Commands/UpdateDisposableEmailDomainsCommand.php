<?php

namespace App\Console\Commands;

use App\Support\AppLog;
use App\Support\DisposableEmail;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;

/** Downloads the latest disposable-email domain list (new temp-mail sites appear every week). */
class UpdateDisposableEmailDomainsCommand extends Command
{
    protected $signature = 'emails:update-disposable-domains';

    protected $description = 'Download the latest list of disposable (temp mail) email domains';

    /** Fewer domains than this means the download is broken: keep the current list. */
    private const MIN_DOMAINS = 1000;

    /** Mailboxes real people use: a list that contains one of these is wrong. */
    private const NEVER_DISPOSABLE = ['gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'icloud.com'];

    public function handle(): int
    {
        $url = (string) config('auth.disposable_emails.source_url');
        $response = Http::timeout(30)->get($url);
        if (! $response->successful()) {
            $this->error("Could not download the list ({$response->status()}).");
            AppLog::warning('emails.disposable_update_failed', ['status' => $response->status()]);

            return self::FAILURE;
        }
        $domains = DisposableEmail::parse($response->body());
        if (count($domains) < self::MIN_DOMAINS || array_intersect($domains, self::NEVER_DISPOSABLE) !== []) {
            $this->error('The downloaded list looks wrong; the current list was kept.');
            AppLog::warning('emails.disposable_update_rejected', ['domains' => count($domains)]);

            return self::FAILURE;
        }

        Storage::disk('local')->put(DisposableEmail::STORED_LIST, implode("\n", $domains)."\n");
        DisposableEmail::flush();
        $this->info(count($domains).' disposable domains saved.');
        AppLog::info('emails.disposable_updated', ['domains' => count($domains)]);

        return self::SUCCESS;
    }
}
