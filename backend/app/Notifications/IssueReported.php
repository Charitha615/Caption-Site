<?php

namespace App\Notifications;

use App\Models\IssueReport;
use Illuminate\Bus\Queueable;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;
use Illuminate\Support\Str;

/** To admins: a user reported a problem from an editor. */
class IssueReported extends Notification
{
    use Queueable;

    public function __construct(public IssueReport $report) {}

    /** @return array<int, string> */
    public function via(object $notifiable): array
    {
        return ['mail'];
    }

    public function toMail(object $notifiable): MailMessage
    {
        $r = $this->report;
        $brand = (string) config('brand.name');
        $where = ['caption-studio' => 'Caption Studio', 'video-editor' => 'the video editor'][$r->source] ?? 'the app';

        return (new MailMessage)
            ->subject("New problem report from {$r->user->name}")
            ->greeting('A user reported a problem')
            ->line("{$r->user->name} ({$r->user->email}) in {$where}:")
            ->line('“'.Str::limit($r->description, 300).'”')
            ->line($r->attachment_path ? 'A '.(str_starts_with((string) $r->attachment_mime, 'video/') ? 'screen recording' : 'screenshot').' is attached in the admin page.' : 'No screenshot attached.')
            ->action('Open problem reports', rtrim((string) config('brand.website'), '/').'/admin/issues')
            ->salutation("— {$brand}");
    }
}
