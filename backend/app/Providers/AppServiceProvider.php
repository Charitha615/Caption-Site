<?php

namespace App\Providers;

use App\Models\User;
use App\Services\AI\AIProviderInterface;
use App\Services\AI\FakeAIProvider;
use App\Services\AI\GeminiAIProvider;
use App\Services\AI\GeminiQuota;
use App\Services\Caption\Contracts\SubtitleFormatterInterface;
use App\Services\Caption\SubtitleFormatterService;
use App\Services\Video\Contracts\VideoServiceInterface;
use App\Services\Video\FFmpegService;
use App\Support\AppLog;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Client\Events\ResponseReceived;
use Illuminate\Http\Middleware\TrustProxies;
use Illuminate\Http\Request;
use Illuminate\Queue\Events\JobFailed;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\URL;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        // Default/fallback provider. Per-user Gemini providers come from AIProviderFactory.
        $this->app->singleton(AIProviderInterface::class, fn ($app) => config('ai.provider') === 'fake'
            ? $app->make(FakeAIProvider::class)
            : $app->make(GeminiAIProvider::class));
        $this->app->singleton(VideoServiceInterface::class, FFmpegService::class);
        $this->app->singleton(SubtitleFormatterInterface::class, SubtitleFormatterService::class);
    }

    public function boot(): void
    {
        Gate::define('moderate-reviews', fn (User $user) => $user->isAdmin());
        Gate::define('manage-payments', fn (User $user) => $user->isAdmin());
        Gate::define('manage-users', fn (User $user) => $user->isAdmin());
        Gate::define('manage-issues', fn (User $user) => $user->isAdmin());
        Gate::define('manage-tutorials', fn (User $user) => $user->isAdmin());
        Gate::define('use-acoustic-cover', fn (User $user) => $user->canUseAcousticCover());

        // Signed media/download URLs must be generated with the public HTTPS scheme behind a proxy.
        if (str_starts_with((string) config('app.url'), 'https://')) {
            URL::forceScheme('https');
        }

        if ($proxies = config('app.trusted_proxies')) {
            TrustProxies::at($proxies === '*' ? '*' : array_map('trim', explode(',', $proxies)));
        }

        $this->configureRateLimiting();

        // Google may block a server's IPv6 address while its IPv4 one works; cURL races both.
        if (config('services.http_force_ipv4')) {
            Http::globalOptions(['force_ip_resolve' => 'v4']);
        }

        // Counts every Gemini call per key (as Google does) and learns which own keys are free tier.
        Event::listen(ResponseReceived::class, [GeminiQuota::class, 'onResponse']);

        Queue::failing(function (JobFailed $event) {
            AppLog::error('queue.job_failed', [
                'job' => $event->job->resolveName(),
                'queue' => $event->job->getQueue(),
                'connection' => $event->connectionName,
                'attempts' => $event->job->attempts(),
            ], $event->exception);
        });
    }

    protected function configureRateLimiting(): void
    {
        $byUser = fn (Request $request) => $request->user()?->id ?: $request->ip();

        RateLimiter::for('api', fn (Request $request) => Limit::perMinute(240)->by($byUser($request)));

        // Brute-force protection: per email+IP, plus a wider per-IP ceiling.
        RateLimiter::for('login', fn (Request $request) => [
            Limit::perMinute(5)->by(strtolower((string) $request->input('email')).'|'.$request->ip()),
            Limit::perMinute(20)->by('login-ip|'.$request->ip()),
        ]);
        RateLimiter::for('register', fn (Request $request) => Limit::perHour(10)->by($request->ip()));
        // Forgot/reset password: few tries per email+IP (the broker also allows one email per minute per account).
        RateLimiter::for('password-reset', fn (Request $request) => [
            Limit::perMinute(3)->by('pw-reset|'.strtolower((string) $request->input('email')).'|'.$request->ip()),
            Limit::perHour(20)->by('pw-reset-ip|'.$request->ip()),
        ]);

        RateLimiter::for('polling', fn (Request $request) => Limit::perMinute(120)->by($byUser($request)));
        RateLimiter::for('autosave', fn (Request $request) => Limit::perMinute(120)->by($byUser($request)));
        RateLimiter::for('uploads', fn (Request $request) => Limit::perHour(60)->by($byUser($request)));
        // 600 chunks/min ≈ 3 GB/min at 5 MB chunks — generous, but bounds abuse.
        RateLimiter::for('upload-chunks', fn (Request $request) => Limit::perMinute(600)->by($byUser($request)));
        RateLimiter::for('ai-key', fn (Request $request) => Limit::perMinute(10)->by($byUser($request)));
        RateLimiter::for('ai', fn (Request $request) => Limit::perHour(20)->by($byUser($request)));
        // Video editor AI: captions arrive as many short parts, so the ceiling is per minute; daily AI limits still apply.
        RateLimiter::for('editor-ai', fn (Request $request) => [
            Limit::perMinute(40)->by($byUser($request)),
            Limit::perHour(600)->by('editor-ai-hour|'.$byUser($request)),
        ]);
        RateLimiter::for('exports', fn (Request $request) => Limit::perMinute(20)->by($byUser($request)));
        RateLimiter::for('media', fn (Request $request) => Limit::perMinute(600)->by($request->ip()));
        // Paid by the platform's Gemini key and open to visitors, so it is also capped for the whole site.
        RateLimiter::for('support-chat', function (Request $request) {
            $who = ($user = $request->user('sanctum')) ? 'user-'.$user->id : 'ip-'.$request->ip();

            return [
                Limit::perMinute((int) config('support.chat.per_minute'))->by('minute|'.$who),
                Limit::perDay((int) config('support.chat.per_day'))->by('day|'.$who),
                Limit::perDay((int) config('support.chat.site_per_day'))->by('site'),
            ];
        });
        RateLimiter::for('issue-reports', fn (Request $request) => Limit::perHour((int) config('support.reports_per_hour', 10))->by((string) $request->user()?->id));
    }
}
