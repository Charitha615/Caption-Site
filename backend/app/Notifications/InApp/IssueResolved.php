<?php

namespace App\Notifications\InApp;

use App\Models\IssueReport;
use Illuminate\Notifications\Notification;
use Illuminate\Support\Str;

/** To the user: the problem they reported was looked at and resolved, with the admin's answer. */
class IssueResolved extends Notification
{
    use InAppMessage;

    public function __construct(public IssueReport $report) {}

    /** @return array<int, string> */
    public function via(object $notifiable): array
    {
        return ['database'];
    }

    /** @return array{kind: string, title: string, body: string, link: ?string} */
    public function toArray(object $notifiable): array
    {
        $reported = Str::limit(trim(preg_replace('/\s+/u', ' ', $this->report->description) ?? ''), 80);
        $reply = trim((string) $this->report->admin_reply);

        return $this->inApp(
            'issue_resolved',
            'The problem you reported is resolved ✅',
            ($reply !== '' ? $reply : 'Thank you for reporting it. It is fixed now.')."\n\nYou reported: “{$reported}”",
            '/support',
        );
    }
}
