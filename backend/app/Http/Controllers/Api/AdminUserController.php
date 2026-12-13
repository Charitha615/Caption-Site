<?php

namespace App\Http\Controllers\Api;

use App\Actions\Projects\DeleteProjectAction;
use App\Http\Controllers\Controller;
use App\Http\Resources\SessionResource;
use App\Models\Payment;
use App\Models\Project;
use App\Models\UsageRecord;
use App\Models\User;
use App\Notifications\InApp\PlanChanged;
use App\Services\Billing\TrialService;
use App\Services\Usage\UsageService;
use App\Support\AppLog;
use App\Traits\ApiResponseTrait;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Password;

/**
 * Admins: everyone who has registered, their plan, and account resets.
 *
 * The admin can give any plan in config/plans.php, including `unlimited`, which is never
 * sold: it is only given here, to special users.
 */
class AdminUserController extends Controller
{
    use ApiResponseTrait;

    public function __construct(protected UsageService $usage) {}

    public function index(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'search' => ['nullable', 'string', 'max:120'],
            'plan' => ['nullable', Rule::in(array_keys(config('plans.plans')))],
            'segment' => ['nullable', Rule::in(User::SEGMENTS)],
            'sort' => ['nullable', Rule::in(['newest', 'active', 'usage'])],
        ]);

        $users = $this->withActivity(User::query())
            ->when($filters['search'] ?? null, function ($query, string $search) {
                $query->where(fn ($q) => $q->where('name', 'like', "%{$search}%")->orWhere('email', 'like', "%{$search}%")
                    ->orWhere('whatsapp_number', 'like', "%{$search}%")->orWhere('signup_source', $search)->orWhere('signup_campaign', $search));
            })
            ->when($filters['plan'] ?? null, fn ($query, string $plan) => $query->onPlan($plan))
            ->when($filters['segment'] ?? null, fn ($query, string $segment) => $query->inSegment($segment))
            ->when(
                $filters['sort'] ?? 'newest',
                fn ($query, string $sort) => match ($sort) {
                    'active' => $query->orderByRaw('last_active_at IS NULL')->orderByDesc('last_active_at'),
                    'usage' => $query->orderByDesc('actions_30d'),
                    default => $query->latest(),
                },
            )
            ->orderByDesc('id')
            ->paginate(30);

        return $this->successResponse([
            'users' => $users->getCollection()->map(fn (User $user) => $this->present($user)),
            'plans' => collect(config('plans.plans'))->map(fn ($plan, $key) => ['key' => $key, 'label' => $plan['label']])->values(),
            'meta' => ['current_page' => $users->currentPage(), 'last_page' => $users->lastPage(), 'total' => $users->total()],
        ], 'Users retrieved');
    }

    /** How many users are in each group, and the most active users of the last 30 days. */
    public function insights(): JsonResponse
    {
        $segments = [];
        foreach (User::SEGMENTS as $segment) {
            $segments[$segment] = User::query()->inSegment($segment)->count();
        }
        $top = $this->withActivity(User::query())
            ->whereHas('usageRecords', fn (Builder $r) => $r->where('created_at', '>=', now()->subDays(30)))
            ->orderByDesc('actions_30d')
            ->limit(8)
            ->get()
            ->map(fn (User $user) => $this->present($user));

        return $this->successResponse([
            'total' => User::count(),
            'segments' => $segments,
            'top' => $top,
            'thresholds' => ['power' => User::POWER_ACTIONS, 'offer' => User::OFFER_ACTIONS],
        ], 'User insights retrieved');
    }

    public function show(User $user): JsonResponse
    {
        $user = $this->withActivity(User::query())->whereKey($user->id)->firstOrFail();

        return $this->successResponse([
            'user' => $this->present($user) + ['usage' => $this->usage->summary($user), 'details' => $this->details($user)],
        ], 'User retrieved');
    }

    /** Sets the plan. No end date = the plan never ends (always so for Free). */
    public function updatePlan(Request $request, User $user): JsonResponse
    {
        $data = $request->validate([
            'plan' => ['required', Rule::in(array_keys(config('plans.plans')))],
            'expires_at' => ['nullable', 'date', 'after:now'],
        ]);
        $isDefault = $data['plan'] === config('plans.default');

        $before = $user->planKey();
        $user->switchPlan($data['plan'], $isDefault || empty($data['expires_at']) ? null : Carbon::parse($data['expires_at'])->endOfDay());
        if ($data['plan'] !== $before || ! $isDefault) {
            $user->notify(new PlanChanged((string) config("plans.plans.{$data['plan']}.label"), $user->plan_expires_at));
        }
        $this->usage->forget($user->id);
        AppLog::info('admin.user_plan_changed', ['admin' => $request->user()->uuid, 'user' => $user->uuid, 'plan' => $data['plan'], 'until' => $user->plan_expires_at?->toDateString()]);

        return $this->show($user->refresh());
    }

    /** Sets a new password the admin gives the user, and signs them out everywhere. */
    public function resetPassword(Request $request, User $user): JsonResponse
    {
        $password = $request->validate([
            'password' => ['required', 'string', 'max:255', Password::min(8)->letters()->numbers()],
        ])['password'];

        $user->update(['password' => $password]);
        $user->tokens()->delete();
        AppLog::info('admin.user_password_reset', ['admin' => $request->user()->uuid, 'user' => $user->uuid]);

        return $this->successResponse(null, 'Password changed. The user was signed out of every device.');
    }

    /** A fresh month: usage so far stops counting against this month's and today's limits. */
    public function resetUsage(Request $request, User $user): JsonResponse
    {
        $user->forceFill(['usage_reset_at' => now()])->save();
        $this->usage->forget($user->id);
        AppLog::info('admin.user_usage_reset', ['admin' => $request->user()->uuid, 'user' => $user->uuid]);

        return $this->show($user->refresh());
    }

    /** Every device this user is signed in on, newest activity first, for the admin manage panel. */
    public function sessions(User $user): JsonResponse
    {
        $sessions = $user->tokens()
            ->where(fn ($query) => $query->whereNull('expires_at')->orWhere('expires_at', '>', now()))
            ->orderByRaw('COALESCE(last_used_at, created_at) DESC')
            ->get();

        return $this->successResponse(['sessions' => SessionResource::collection($sessions)], 'Sessions retrieved');
    }

    /** Signs out one of the user's devices. */
    public function signOutSession(Request $request, User $user, int $session): JsonResponse
    {
        $token = $user->tokens()->whereKey($session)->first();
        if (! $token) {
            return $this->errorResponse('That device is already signed out.', 404);
        }

        $token->delete();
        AppLog::info('admin.user_session_revoked', ['admin' => $request->user()->uuid, 'user' => $user->uuid, 'token' => $session]);

        return $this->successResponse(null, 'Device signed out.');
    }

    public function signOutEverywhere(Request $request, User $user): JsonResponse
    {
        $count = $user->tokens()->delete();
        AppLog::info('admin.user_signed_out', ['admin' => $request->user()->uuid, 'user' => $user->uuid, 'sessions' => $count]);

        return $this->successResponse(['sessions' => $count], 'Signed out of every device.');
    }

    /** Deletes every project with its videos, captions and exports. The account stays. */
    public function deleteProjects(Request $request, User $user, DeleteProjectAction $deleteProject): JsonResponse
    {
        $count = 0;
        Project::where('user_id', $user->id)->each(function (Project $project) use ($deleteProject, &$count) {
            $deleteProject->execute($project);
            $count++;
        });
        $this->usage->forget($user->id);
        AppLog::info('admin.user_projects_deleted', ['admin' => $request->user()->uuid, 'user' => $user->uuid, 'projects' => $count]);

        return $this->successResponse(['projects' => $count], "Deleted {$count} projects.");
    }

    /**
     * Projects, last activity and 30-day actions for each user.
     *
     * @param  Builder<User>  $query
     * @return Builder<User>
     */
    private function withActivity(Builder $query): Builder
    {
        return $query
            ->withCount(['projects', 'videoProjects', 'usageRecords as actions_30d' => fn (Builder $r) => $r->where('created_at', '>=', now()->subDays(30))])
            ->withMax('tokens as last_active_at', 'last_used_at');
    }

    /**
     * Everything the admin may want to know about one user.
     *
     * @return array<string, mixed>
     */
    private function details(User $user): array
    {
        $since = now()->subDays(29)->startOfDay();
        $perDay = UsageRecord::query()->where('user_id', $user->id)->where('created_at', '>=', $since)
            ->get(['created_at'])
            ->countBy(fn (UsageRecord $r) => $r->created_at->toDateString());
        $days = [];
        for ($d = $since->copy(); $d->lte(now()); $d->addDay()) {
            $days[] = ['date' => $d->toDateString(), 'actions' => (int) ($perDay[$d->toDateString()] ?? 0)];
        }
        $totals = UsageRecord::query()->where('user_id', $user->id)
            ->selectRaw('action, count(*) as times, sum(quantity) as amount')->groupBy('action')->get()
            ->mapWithKeys(fn ($row) => [$row->action => ['times' => (int) $row->times, 'amount' => round((float) $row->amount, 1)]]);
        $approved = $user->payments()->where('status', Payment::STATUS_APPROVED);
        $review = $user->review;

        return [
            'whatsapp_number' => $user->whatsapp_number,
            'whatsapp_opt_in' => (bool) $user->whatsapp_opt_in,
            'email_updates' => (bool) $user->email_updates,
            'email_verified' => $user->email_verified_at !== null,
            'google' => $user->google_id !== null,
            'ai_key' => $user->aiKeyStatus(),
            'first_action_at' => UsageRecord::query()->where('user_id', $user->id)->min('created_at'),
            'last_action_at' => UsageRecord::query()->where('user_id', $user->id)->max('created_at'),
            'actions_total' => (int) $totals->sum('times'),
            'totals' => $totals,
            'activity' => $days,
            'paid_total' => (int) (clone $approved)->sum('amount'),
            'payments_count' => (clone $approved)->count(),
            'payments' => $user->payments()->latest('id')->limit(10)->get()->map(fn (Payment $p) => [
                'reference' => $p->reference, 'amount' => (int) $p->amount, 'currency' => $p->currency, 'period' => $p->period,
                'status' => $p->status, 'created_at' => $p->created_at?->toISOString(),
            ]),
            'recent_projects' => $user->projects()->latest('id')->limit(5)->get(['name', 'status', 'duration', 'created_at'])->map(fn (Project $p) => [
                'name' => $p->name, 'status' => $p->status, 'duration' => $p->duration !== null ? (float) $p->duration : null, 'created_at' => $p->created_at?->toISOString(),
            ]),
            'recent_video_projects' => $user->videoProjects()->latest('updated_at')->limit(5)->get(['name', 'duration', 'updated_at'])->map(fn ($p) => [
                'name' => $p->name, 'duration' => $p->duration !== null ? (float) $p->duration : null, 'updated_at' => $p->updated_at?->toISOString(),
            ]),
            'issues_count' => $user->issueReports()->count(),
            'review' => $review ? ['rating' => (int) $review->rating, 'body' => $review->body] : null,
        ];
    }

    /**
     * @return array{uuid: string, name: string, email: string, role: string, avatar_url: ?string, plan: string, plan_label: string, stored_plan: ?string, plan_expires_at: ?string, projects_count: int, video_projects_count: int, actions_30d: int, last_active_at: ?string, usage_reset_at: ?string, on_trial: bool, trial_started_at: ?string, created_at: ?string, signup: array{source: ?string, medium: ?string, campaign: ?string}}
     */
    private function present(User $user): array
    {
        $plan = $user->planKey();

        return [
            'uuid' => $user->uuid,
            'name' => $user->name,
            'email' => $user->email,
            'role' => $user->role,
            'avatar_url' => $user->avatar_url,
            'plan' => $plan,
            'plan_label' => config("plans.plans.{$plan}.label"),
            'stored_plan' => $user->plan,
            'plan_expires_at' => $plan !== config('plans.default') ? $user->plan_expires_at?->toISOString() : null,
            'projects_count' => (int) $user->projects_count,
            'video_projects_count' => (int) $user->video_projects_count,
            'actions_30d' => (int) $user->actions_30d,
            'last_active_at' => $user->last_active_at ? Carbon::parse($user->last_active_at)->toISOString() : null,
            'usage_reset_at' => $user->usage_reset_at?->toISOString(),
            'on_trial' => app(TrialService::class)->isOnTrial($user),
            'trial_started_at' => $user->trial_started_at?->toISOString(),
            'created_at' => $user->created_at?->toISOString(),
            'signup' => ['source' => $user->signup_source, 'medium' => $user->signup_medium, 'campaign' => $user->signup_campaign],
        ];
    }
}
