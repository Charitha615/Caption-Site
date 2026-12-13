<?php

namespace App\Actions\Auth;

use App\Models\Setting;
use App\Models\User;
use App\Notifications\InApp\NewSignup;
use App\Notifications\InApp\Welcome;
use Illuminate\Support\Facades\Notification;

/** First steps for a new account: a welcome notification, the app tour on first visit, and a heads-up to the admins. */
class WelcomeNewUser
{
    /** @param  'email'|'google'  $method  how the account was made */
    public function execute(User $user, string $method = 'email'): void
    {
        Setting::updateOrCreate(['user_id' => $user->id, 'key' => 'tour_pending'], ['value' => ['v' => true]]);
        $user->notify(new Welcome);
        Notification::send(User::where('role', 'admin')->whereKeyNot($user->id)->get(), new NewSignup($user, $method));
    }
}
