<?php

namespace App\Rules;

use App\Services\Auth\EmailDomainChecker;
use Closure;
use Illuminate\Contracts\Validation\ValidationRule;

/** Refuses throwaway ("temp mail") addresses and domains that can't receive email. */
class NotDisposableEmail implements ValidationRule
{
    public function validate(string $attribute, mixed $value, Closure $fail): void
    {
        if (! is_string($value) || ! config('auth.disposable_emails.block_signup', true)) {
            return;
        }
        $checker = app(EmailDomainChecker::class);
        if ($message = $checker->message($checker->check($value))) {
            $fail($message);
        }
    }
}
