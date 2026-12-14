<?php

namespace App\Models;

use App\Notifications\ResetPasswordNotification;
use App\Services\AI\GeminiQuota;
use App\Support\AppLog;
use Database\Factories\UserFactory;
use Illuminate\Contracts\Encryption\DecryptException;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Str;
use Laravel\Sanctum\HasApiTokens;

class User extends Authenticatable
{
    /** @use HasFactory<UserFactory> */
    use HasApiTokens, HasFactory, Notifiable, SoftDeletes;

    protected $fillable = [
        'uuid',
        'name',
        'email',
        'password',
        'avatar_url',
    ];

    /** `plan` and `role` are never mass-assigned from requests (see RegisterUserAction). */
    protected $hidden = [
        'password',
        'remember_token',
        'gemini_api_key',
        'gemini_key_hash',
    ];

    public const AI_KEY_UNVERIFIED = 'unverified';

    public const AI_KEY_VALID = 'valid';

    public const AI_KEY_INVALID = 'invalid';

    /** The own key's project is on Google's free tier (a 429 named a "-FreeTier" quota, or the Verify probe). */
    public const AI_KEY_TIER_FREE = 'free';

    /** The own key's project has billing on (the Verify probe reached a model with no free tier). */
    public const AI_KEY_TIER_PAID = 'paid';

    protected $attributes = [
        'role' => 'user',
    ];

    protected static function boot(): void
    {
        parent::boot();

        static::creating(function (User $user) {
            if (empty($user->uuid)) {
                $user->uuid = (string) Str::uuid();
            }
        });

        // A new or removed key: remember its hash (to match Gemini's answers to the user) and
        // forget what was known about the old key's tier.
        static::saving(function (User $user) {
            if (! $user->isDirty('gemini_api_key')) {
                return;
            }
            $key = $user->hasAiKey() ? (string) $user->gemini_api_key : '';
            $user->gemini_key_hash = $key !== '' ? GeminiQuota::hashKey($key) : null;
            if (! $user->isDirty('gemini_key_tier')) {
                $user->gemini_key_tier = null;
                $user->gemini_key_tier_checked_at = null;
            }
        });
    }

    protected function casts(): array
    {
        return [
            'email_verified_at' => 'datetime',
            'password' => 'hashed',
            // Encrypted at rest with APP_KEY. Never serialised (see $hidden).
            'gemini_api_key' => 'encrypted',
            'gemini_key_checked_at' => 'datetime',
            'gemini_key_tier_checked_at' => 'datetime',
            'plan_started_at' => 'datetime',
            'trial_started_at' => 'datetime',
            'plan_expires_at' => 'datetime',
            'plan_reminded_at' => 'datetime',
            'usage_reset_at' => 'datetime',
            'whatsapp_opt_in' => 'boolean',
            'email_updates' => 'boolean',
        ];
    }

    public function projects(): HasMany
    {
        return $this->hasMany(Project::class);
    }

    public function captionStyles(): HasMany
    {
        return $this->hasMany(CaptionStyle::class);
    }

    public function exports(): HasMany
    {
        return $this->hasMany(Export::class);
    }

    public function usageRecords(): HasMany
    {
        return $this->hasMany(UsageRecord::class);
    }

    public function payments(): HasMany
    {
        return $this->hasMany(Payment::class);
    }

    public function videoProjects(): HasMany
    {
        return $this->hasMany(VideoProject::class);
    }

    /** Length of one usage cycle: limits like "caption minutes per month" reset every this many days. */
    public const USAGE_CYCLE_DAYS = 30;

    /**
     * Start of the current 30-day usage cycle. Cycles count from when the current plan was
     * switched on, or from registration; after a paid plan ends, from its end date.
     */
    public function usageCycleStart(?Carbon $now = null): Carbon
    {
        $now ??= Carbon::now();
        $lapsed = $this->plan && $this->plan !== config('plans.default') && $this->planKey() === config('plans.default');
        $anchor = ($lapsed ? $this->plan_expires_at : ($this->plan_started_at ?? $this->created_at)) ?? $now;
        if ($anchor->greaterThan($now)) {
            return $now->copy();
        }
        $cycleSeconds = self::USAGE_CYCLE_DAYS * 86400;
        $cycles = intdiv((int) $anchor->diffInSeconds($now, true), $cycleSeconds);

        return $anchor->copy()->addSeconds($cycles * $cycleSeconds);
    }

    /** Switches to a plan. A new plan (not a renewal of the current one) starts a new usage cycle. */
    public function switchPlan(string $plan, ?Carbon $expiresAt): void
    {
        $isNewPlan = $plan !== $this->planKey();
        $this->forceFill([
            'plan' => $plan,
            'plan_started_at' => $isNewPlan ? Carbon::now() : ($this->plan_started_at ?? $this->created_at),
            'plan_expires_at' => $expiresAt,
            'plan_reminded_at' => null,
        ])->save();
    }

    /**
     * Users whose plan in force now is `$plan` (a paid plan past its end date counts as the default plan).
     *
     * @param  Builder<User>  $query
     */
    public function scopeOnPlan(Builder $query, string $plan): void
    {
        $default = config('plans.default');
        $query->where(function (Builder $q) use ($plan, $default) {
            if ($plan === $default) {
                $q->where('plan', $default)->orWhereNull('plan')
                    ->orWhere(fn (Builder $e) => $e->whereNotNull('plan_expires_at')->where('plan_expires_at', '<=', now()));
            } else {
                $q->where('plan', $plan)->where(fn (Builder $e) => $e->whereNull('plan_expires_at')->orWhere('plan_expires_at', '>', now()));
            }
        });
    }

    /**
     * Pro users who pay `$period` ('monthly' or 'yearly'): on Pro now, and their latest approved payment
     * was for that period. Pro given by an admin without a payment is in neither.
     *
     * @param  Builder<User>  $query
     */
    public function scopeOnBillingPeriod(Builder $query, string $period): void
    {
        $query->onPlan('pro')->where(
            Payment::query()->select('period')->whereColumn('payments.user_id', 'users.id')
                ->where('status', Payment::STATUS_APPROVED)->latest('id')->limit(1),
            $period,
        );
    }

    /**
     * Groups of users by how they use the site, so the admin knows whom to help, thank or make an
     * offer to. "Actions" are usage records (captions made, AI requests, exports, renders, uploads).
     */
    public const SEGMENTS = ['new', 'never_used', 'active', 'power', 'free_heavy', 'dormant', 'pro_ending', 'lapsed'];

    /** Actions in 30 days that make a user a power user. */
    public const POWER_ACTIONS = 15;

    /** Actions in 30 days that make a Free user worth an offer. */
    public const OFFER_ACTIONS = 5;

    /**
     * Users in one group (see SEGMENTS).
     *
     * @param  Builder<User>  $query
     */
    public function scopeInSegment(Builder $query, string $segment): void
    {
        $month = now()->subDays(30);
        $recentActions = fn (Builder $r) => $r->where('created_at', '>=', $month);
        $default = config('plans.default');

        match ($segment) {
            // Joined in the last 7 days.
            'new' => $query->where('created_at', '>=', now()->subDays(7)),
            // Made an account but never made anything.
            'never_used' => $query->doesntHave('projects')->doesntHave('videoProjects')->doesntHave('usageRecords'),
            // Opened the app in the last 7 days.
            'active' => $query->whereHas('tokens', fn (Builder $t) => $t->where('last_used_at', '>=', now()->subDays(7))),
            'power' => $query->whereHas('usageRecords', $recentActions, '>=', self::POWER_ACTIONS),
            // Free users who use it a lot: the best people for an offer.
            'free_heavy' => $query->onPlan($default)->whereHas('usageRecords', $recentActions, '>=', self::OFFER_ACTIONS),
            // Used it before, nothing for 30 days.
            'dormant' => $query->where(fn (Builder $u) => $u->has('usageRecords')->orHas('projects'))
                ->whereDoesntHave('usageRecords', $recentActions)
                ->whereDoesntHave('tokens', fn (Builder $t) => $t->where('last_used_at', '>=', $month)),
            // A paid plan ending in the next 14 days.
            'pro_ending' => $query->where('plan', '!=', $default)->whereNotNull('plan_expires_at')->whereBetween('plan_expires_at', [now(), now()->addDays(14)]),
            // A paid plan that has ended (win them back).
            'lapsed' => $query->where('plan', '!=', $default)->whereNotNull('plan_expires_at')->where('plan_expires_at', '<=', now()),
        };
    }

    /** The plan in force now: a paid plan whose end date has passed counts as the default plan. */
    public function planKey(): string
    {
        $plan = $this->plan ?: config('plans.default');
        if (! array_key_exists($plan, config('plans.plans'))) {
            return config('plans.default');
        }
        if ($plan !== config('plans.default') && $this->plan_expires_at && $this->plan_expires_at->isPast()) {
            return config('plans.default');
        }

        return $plan;
    }

    /**
     * What the current plan includes (see config/plans.php `features`).
     *
     * @return array{max_export_height: int, watermark: bool, premium_styles: bool, editor_ai: bool, priority_support: bool, acoustic_cover: bool}
     */
    public function planFeatures(): array
    {
        return config('plans.plans.'.$this->planKey().'.features');
    }

    public function hasFeature(string $feature): bool
    {
        return (bool) ($this->planFeatures()[$feature] ?? false);
    }

    /** The plan's AI runs on the platform's Gemini key (Pro), and that key is set up. */
    public function aiIncludedWithPlan(): bool
    {
        return $this->hasFeature('server_ai_key') && ! empty(config('ai.gemini.api_key'));
    }

    /**
     * A key saved under a different APP_KEY (e.g. a database copied from another machine)
     * cannot be decrypted: treat it as "no key" so the user simply adds it again, instead
     * of every request that touches the user failing.
     */
    public function hasAiKey(): bool
    {
        try {
            return ! empty($this->gemini_api_key);
        } catch (DecryptException) {
            AppLog::warning('ai_key.undecryptable', ['user' => $this->id]);

            return false;
        }
    }

    /**
     * Drops a stored key that was encrypted under a different APP_KEY, before the key is
     * replaced or removed: Eloquent decrypts the old value to detect changes, which would
     * otherwise fail ("The MAC is invalid") and block the user from ever saving a new key.
     */
    public function forgetUndecryptableAiKey(): void
    {
        $raw = $this->getAttributes()['gemini_api_key'] ?? null;
        if ($raw === null) {
            return;
        }
        try {
            Crypt::decryptString($raw);
        } catch (DecryptException) {
            AppLog::warning('ai_key.undecryptable_cleared', ['user' => $this->id]);
            // It can never be read again: clear it in the database too, then continue normally.
            static::query()->whereKey($this->getKey())->update(['gemini_api_key' => null]);
            $this->setRawAttributes(['gemini_api_key' => null] + $this->getAttributes(), true);
        }
    }

    /** Public, non-secret description of the user's AI key. */
    public function aiKeyStatus(): array
    {
        return [
            'configured' => $this->hasAiKey(),
            'hint' => $this->hasAiKey() ? $this->gemini_key_hint : null,
            'status' => $this->hasAiKey() ? ($this->gemini_key_status ?: self::AI_KEY_UNVERIFIED) : null,
            'checked_at' => $this->gemini_key_checked_at?->toISOString(),
            // free | paid | null (not known yet — limits treat it like free)
            'tier' => $this->hasAiKey() ? $this->gemini_key_tier : null,
        ];
    }

    public function review(): HasOne
    {
        return $this->hasOne(Review::class);
    }

    public function issueReports(): HasMany
    {
        return $this->hasMany(IssueReport::class);
    }

    /** Acoustic covers: admins while in development; once released, plans that include it (Pro, Unlimited). */
    public function canUseAcousticCover(): bool
    {
        return $this->isAdmin() || (config('plans.released.acoustic_cover') && $this->hasFeature('acoustic_cover'));
    }

    public function isAdmin(): bool
    {
        return $this->role === 'admin';
    }

    public function settings(): HasMany
    {
        return $this->hasMany(Setting::class);
    }

    /** "Forgot password" email, with a link to the frontend's reset page. */
    public function sendPasswordResetNotification($token): void
    {
        $this->notify(new ResetPasswordNotification($token));
    }
}
