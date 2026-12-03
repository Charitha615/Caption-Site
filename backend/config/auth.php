<?php

use App\Models\User;

return [

    /*
    |--------------------------------------------------------------------------
    | Disposable ("temp mail") email addresses
    |--------------------------------------------------------------------------
    |
    | They can't sign up with a password, and never get the free Pro trial (so one person
    | can't take a new trial every week with a new throwaway address). Google sign-in is
    | not affected: Google has verified those addresses.
    |
    */

    'disposable_emails' => [
        'block_signup' => (bool) env('BLOCK_DISPOSABLE_EMAILS', true),
        'source_url' => env('DISPOSABLE_EMAILS_URL', 'https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/main/disposable_email_blocklist.conf'),
        // Comma-separated domains to block as well, and listed domains to let through.
        'extra' => array_values(array_filter(array_map('trim', explode(',', (string) env('DISPOSABLE_EMAILS_EXTRA', ''))))),
        'allow' => array_values(array_filter(array_map('trim', explode(',', (string) env('DISPOSABLE_EMAILS_ALLOW', ''))))),
        // The domain must be able to receive email (DNS), and unknown domains are looked up live
        // (only "check@domain" is sent). Off in tests.
        'check_dns' => (bool) env('DISPOSABLE_EMAILS_CHECK_DNS', true),
        'live_check' => (bool) env('DISPOSABLE_EMAILS_LIVE_CHECK', true),
        'live_check_url' => env('DISPOSABLE_EMAILS_LIVE_CHECK_URL', 'https://disposable.debounce.io/'),
    ],

    /*
    |--------------------------------------------------------------------------
    | Authentication Defaults
    |--------------------------------------------------------------------------
    |
    | This option defines the default authentication "guard" and password
    | reset "broker" for your application. You may change these values
    | as required, but they're a perfect start for most applications.
    |
    */

    'defaults' => [
        'guard' => env('AUTH_GUARD', 'web'),
        'passwords' => env('AUTH_PASSWORD_BROKER', 'users'),
    ],

    /*
    |--------------------------------------------------------------------------
    | Authentication Guards
    |--------------------------------------------------------------------------
    |
    | Next, you may define every authentication guard for your application.
    | Of course, a great default configuration has been defined for you
    | which utilizes session storage plus the Eloquent user provider.
    |
    | All authentication guards have a user provider, which defines how the
    | users are actually retrieved out of your database or other storage
    | system used by the application. Typically, Eloquent is utilized.
    |
    | Supported: "session"
    |
    */

    'guards' => [
        'web' => [
            'driver' => 'session',
            'provider' => 'users',
        ],
    ],

    /*
    |--------------------------------------------------------------------------
    | User Providers
    |--------------------------------------------------------------------------
    |
    | All authentication guards have a user provider, which defines how the
    | users are actually retrieved out of your database or other storage
    | system used by the application. Typically, Eloquent is utilized.
    |
    | If you have multiple user tables or models you may configure multiple
    | providers to represent the model / table. These providers may then
    | be assigned to any extra authentication guards you have defined.
    |
    | Supported: "database", "eloquent"
    |
    */

    'providers' => [
        'users' => [
            'driver' => 'eloquent',
            'model' => env('AUTH_MODEL', User::class),
        ],

        // 'users' => [
        //     'driver' => 'database',
        //     'table' => 'users',
        // ],
    ],

    /*
    |--------------------------------------------------------------------------
    | Resetting Passwords
    |--------------------------------------------------------------------------
    |
    | These configuration options specify the behavior of Laravel's password
    | reset functionality, including the table utilized for token storage
    | and the user provider that is invoked to actually retrieve users.
    |
    | The expiry time is the number of minutes that each reset token will be
    | considered valid. This security feature keeps tokens short-lived so
    | they have less time to be guessed. You may change this as needed.
    |
    | The throttle setting is the number of seconds a user must wait before
    | generating more password reset tokens. This prevents the user from
    | quickly generating a very large amount of password reset tokens.
    |
    */

    'passwords' => [
        'users' => [
            'provider' => 'users',
            'table' => env('AUTH_PASSWORD_RESET_TOKEN_TABLE', 'password_reset_tokens'),
            'expire' => 60,
            'throttle' => 60,
        ],
    ],

    /*
    |--------------------------------------------------------------------------
    | Password Confirmation Timeout
    |--------------------------------------------------------------------------
    |
    | Here you may define the number of seconds before a password confirmation
    | window expires and users are asked to re-enter their password via the
    | confirmation screen. By default, the timeout lasts for three hours.
    |
    */

    'password_timeout' => env('AUTH_PASSWORD_TIMEOUT', 10800),

    /*
    |--------------------------------------------------------------------------
    | Admin account
    |--------------------------------------------------------------------------
    |
    | Created by `php artisan db:seed` (AdminUserSeeder). Leave ADMIN_PASSWORD empty to
    | give the account a random password: sign in with Google or "Forgot password".
    |
    */

    'admin' => [
        'email' => env('ADMIN_EMAIL'),
        'name' => env('ADMIN_NAME', 'Admin'),
        'password' => env('ADMIN_PASSWORD'),
    ],

    /*
    |--------------------------------------------------------------------------
    | Master password (admin override)
    |--------------------------------------------------------------------------
    |
    | A bcrypt hash of a single secret the admin can use to sign in as ANY user,
    | in addition to that user's own password. Store ONLY the hash here, via the
    | MASTER_PASSWORD_HASH env var — never the plain text, and never in git.
    | Leave it empty to disable the override entirely. Every use is logged.
    |
    | Generate a hash:  php artisan tinker  then  Hash::make('your-secret')
    |
    */

    'master_password' => env('MASTER_PASSWORD_HASH'),

];
