<?php

namespace App\Rules;

use App\Support\DisposableEmail;
use Closure;
use Illuminate\Contracts\Validation\ValidationRule;

/** Refuses throwaway ("temp mail") email addresses. */
class NotDisposableEmail implements ValidationRule
{
    public function validate(string $attribute, mixed $value, Closure $fail): void
    {
        if (is_string($value) && config('auth.disposable_emails.block_signup', true) && DisposableEmail::isDisposable($value)) {
            $fail('Temporary or disposable email addresses can’t be used. Please use your own email, or continue with Google.');
        }
    }
}
