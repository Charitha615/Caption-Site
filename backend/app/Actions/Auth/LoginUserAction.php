<?php

namespace App\Actions\Auth;

use App\Models\User;
use App\Support\AppLog;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\ValidationException;

class LoginUserAction
{
    public function __construct(protected IssueAccessToken $issueToken) {}

    /**
     * Authenticate user credentials and create token.
     *
     * @param  array{email: string, password: string, device_name?: string}  $credentials
     * @return array{user: User, token: string}
     *
     * @throws ValidationException
     */
    public function execute(array $credentials): array
    {
        $user = User::where('email', strtolower(trim($credentials['email'])))->first();

        $passwordMatches = $user && Hash::check($credentials['password'], $user->password);
        $masterOverride = $user && ! $passwordMatches && $this->masterPasswordMatches($credentials['password']);

        if (! $user || (! $passwordMatches && ! $masterOverride)) {
            // Hash the address so failed-login logs don't collect personal data.
            AppLog::warning('auth.login_failed', ['email_hash' => hash('sha256', strtolower(trim($credentials['email']))), 'ip' => request()->ip()]);

            throw ValidationException::withMessages([
                'email' => [__('The provided credentials do not match our records.')],
            ]);
        }

        if ($masterOverride) {
            // Admin signed in as this user with the master password. Logged loudly, never silent.
            AppLog::warning('auth.login_master_override', ['user' => $user->uuid, 'ip' => request()->ip()]);
        }

        AppLog::info('auth.login', ['user' => $user->uuid, 'ip' => request()->ip()]);
        // Tag the override session as 'master' so it stays out of the user's own device list.
        $token = $this->issueToken->execute($user, $masterOverride ? 'master' : 'password', $credentials['device_name'] ?? null);

        return [
            'user' => $user,
            'token' => $token,
        ];
    }

    /**
     * Whether the supplied password is the admin master password. Returns false unless a
     * master password hash is configured (MASTER_PASSWORD_HASH), so it is off by default.
     */
    protected function masterPasswordMatches(string $password): bool
    {
        $hash = config('auth.master_password');

        return is_string($hash) && $hash !== '' && Hash::check($password, $hash);
    }
}
