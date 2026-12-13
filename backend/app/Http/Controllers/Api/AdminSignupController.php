<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\MarketingLink;
use App\Models\Payment;
use App\Models\UsageRecord;
use App\Models\User;
use App\Traits\ApiResponseTrait;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Validation\Rule;

/**
 * Admins: where sign-ups come from (UTM source / medium / campaign), how many of them really used
 * the app, how many went Pro and what they paid, and who they are.
 */
class AdminSignupController extends Controller
{
    use ApiResponseTrait;

    /** Allowed periods in days; 0 means all time. */
    public const PERIODS = [7, 30, 90, 0];

    public function index(Request $request): JsonResponse
    {
        $days = (int) ($request->validate(['days' => ['nullable', 'integer', Rule::in(self::PERIODS)]])['days'] ?? 30);

        $paidUserIds = Payment::query()->where('status', Payment::STATUS_APPROVED)->select('user_id');
        $usedUserIds = UsageRecord::query()->select('user_id');

        $linkNames = MarketingLink::query()->get()->mapWithKeys(fn (MarketingLink $l) => ["{$l->source}|{$l->medium}|{$l->campaign}" => $l->name]);

        $users = User::query()->when($days > 0, fn ($q) => $q->where('created_at', '>=', now()->subDays($days)));

        // Approved payments of these users, summed per source.
        $revenue = Payment::query()
            ->join('users', 'users.id', '=', 'payments.user_id')
            ->where('payments.status', Payment::STATUS_APPROVED)
            ->when($days > 0, fn ($q) => $q->where('users.created_at', '>=', now()->subDays($days)))
            ->selectRaw('users.signup_source as s, users.signup_medium as m, users.signup_campaign as c, sum(payments.amount) as total')
            ->groupBy('users.signup_source', 'users.signup_medium', 'users.signup_campaign')
            ->get()
            ->mapWithKeys(fn ($r) => ["{$r->s}|{$r->m}|{$r->c}" => (int) $r->total]);

        $rows = (clone $users)
            ->select('signup_source', 'signup_medium', 'signup_campaign')
            ->selectRaw('count(*) as signups')
            ->selectRaw('sum(case when id in ('.$paidUserIds->toSql().') then 1 else 0 end) as paid', $paidUserIds->getBindings())
            ->selectRaw('sum(case when id in ('.$usedUserIds->toSql().') then 1 else 0 end) as active', $usedUserIds->getBindings())
            ->selectRaw('max(created_at) as last_signup_at')
            ->groupBy('signup_source', 'signup_medium', 'signup_campaign')
            ->orderByDesc('signups')
            ->limit(200)
            ->get()
            ->map(fn ($row) => [
                'source' => $row->signup_source,
                'medium' => $row->signup_medium,
                'campaign' => $row->signup_campaign,
                'link_name' => $linkNames["{$row->signup_source}|{$row->signup_medium}|{$row->signup_campaign}"] ?? null,
                'signups' => (int) $row->signups,
                'active' => (int) $row->active,
                'paid' => (int) $row->paid,
                'revenue' => $revenue["{$row->signup_source}|{$row->signup_medium}|{$row->signup_campaign}"] ?? 0,
                'last_signup_at' => $row->last_signup_at ? Carbon::parse($row->last_signup_at)->toISOString() : null,
            ]);

        return $this->successResponse([
            'days' => $days,
            'totals' => [
                'signups' => (clone $users)->count(),
                'paid' => (clone $users)->whereIn('id', $paidUserIds)->count(),
                'tracked' => (clone $users)->whereNotNull('signup_source')->count(),
                'active' => (clone $users)->whereIn('id', $usedUserIds)->count(),
                'revenue' => (int) Payment::query()->where('status', Payment::STATUS_APPROVED)->whereIn('user_id', (clone $users)->select('id'))->sum('amount'),
            ],
            'currency' => config('billing.currency'),
            'daily' => $this->daily($days),
            'sources' => $rows,
        ], 'Sign-up sources retrieved');
    }

    /** The people who came from one source (one row of the report), newest first. */
    public function users(Request $request): JsonResponse
    {
        $data = $request->validate([
            'days' => ['nullable', 'integer', Rule::in(self::PERIODS)],
            'source' => ['nullable', 'string', 'max:100'],
            'medium' => ['nullable', 'string', 'max:100'],
            'campaign' => ['nullable', 'string', 'max:100'],
        ]);
        $days = (int) ($data['days'] ?? 30);
        $match = fn (Builder $q, string $column, ?string $value) => $value === null || $value === '' ? $q->whereNull($column) : $q->where($column, $value);

        $users = User::query()
            ->when($days > 0, fn ($q) => $q->where('created_at', '>=', now()->subDays($days)))
            ->where(fn (Builder $q) => $match($q, 'signup_source', $data['source'] ?? null))
            ->where(fn (Builder $q) => $match($q, 'signup_medium', $data['medium'] ?? null))
            ->where(fn (Builder $q) => $match($q, 'signup_campaign', $data['campaign'] ?? null))
            ->withCount(['projects', 'videoProjects', 'usageRecords as actions'])
            ->withSum(['payments as paid_amount' => fn (Builder $p) => $p->where('status', Payment::STATUS_APPROVED)], 'amount')
            ->latest()
            ->limit(100)
            ->get()
            ->map(fn (User $u) => [
                'uuid' => $u->uuid,
                'name' => $u->name,
                'email' => $u->email,
                'plan' => $u->planKey(),
                'plan_label' => config('plans.plans.'.$u->planKey().'.label'),
                'projects' => (int) $u->projects_count + (int) $u->video_projects_count,
                'actions' => (int) $u->actions,
                'paid' => (int) $u->paid_amount,
                'created_at' => $u->created_at?->toISOString(),
            ]);

        return $this->successResponse(['users' => $users], 'Sign-ups retrieved');
    }

    /**
     * Sign-ups per day for the period (the last 90 days for "all time"), with no gaps.
     *
     * @return list<array{date: string, signups: int}>
     */
    private function daily(int $days): array
    {
        $from = now()->subDays(($days ?: 90) - 1)->startOfDay();
        $counts = User::query()->where('created_at', '>=', $from)->get(['created_at'])
            ->countBy(fn (User $u) => $u->created_at->toDateString());
        $out = [];
        for ($d = $from->copy(); $d->lte(now()); $d->addDay()) {
            $out[] = ['date' => $d->toDateString(), 'signups' => (int) ($counts[$d->toDateString()] ?? 0)];
        }

        return $out;
    }
}
