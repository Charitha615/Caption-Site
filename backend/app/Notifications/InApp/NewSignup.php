<?php

namespace App\Notifications\InApp;

use App\Models\User;
use Illuminate\Notifications\Notification;

/** To admins, in the notification bell: someone made an account. Opens their details on the Users page. */
class NewSignup extends Notification
{
    use InAppMessage;

    public function __construct(public User $user, public string $method) {}

    /** @return array<int, string> */
    public function via(object $notifiable): array
    {
        return ['database'];
    }

    /** @return array{kind: string, title: string, body: string, link: ?string} */
    public function toArray(object $notifiable): array
    {
        $u = $this->user;
        $from = array_filter([$u->signup_source, $u->signup_medium, $u->signup_campaign]);
        $parts = [
            $u->email,
            $this->method === 'google' ? 'signed up with Google' : 'signed up with email',
            $from ? 'came from '.implode(' / ', $from) : 'source unknown',
        ];
        if ($u->whatsapp_number) {
            $parts[] = 'WhatsApp '.$u->whatsapp_number;
        }

        return $this->inApp('admin_signup', "New user: {$u->name}", implode(' · ', $parts).'.', "/admin/users?user={$u->uuid}");
    }
}
