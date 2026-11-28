<?php

namespace App\Http\Requests\Auth;

use App\Rules\NotDisposableEmail;
use App\Support\PhoneNumber;
use App\Support\SignupAttribution;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rules\Password;

class RegisterRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'name' => ['required', 'string', 'max:255'],
            'email' => ['required', 'string', 'email', 'max:255', 'unique:users,email', new NotDisposableEmail],
            'password' => ['required', 'string', 'max:255', Password::min(8)->letters()->numbers()],
            'whatsapp_number' => PhoneNumber::rules(),
            'whatsapp_opt_in' => ['nullable', 'boolean'],
            ...SignupAttribution::rules(),
        ];
    }
}
