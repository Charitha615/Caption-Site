<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\LiveNotice;
use App\Support\AppLog;
use App\Traits\ApiResponseTrait;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/**
 * The live notice: one site-wide banner the admin can raise for every signed-in user, shown on
 * whatever page they are on. Users poll the current notice through the notification bell's check;
 * admins raise and take it down here.
 */
class LiveNoticeController extends Controller
{
    use ApiResponseTrait;

    /** The notice to show right now, as the banner and the unread check read it. */
    public static function current(): ?array
    {
        $notice = LiveNotice::query()->current()->first();

        return $notice ? self::present($notice) : null;
    }

    /** Every notice raised, newest first, for the admin history list. */
    public function index(): JsonResponse
    {
        return $this->successResponse([
            'current' => self::current(),
            'notices' => LiveNotice::query()->latest()->limit(50)->get()->map(fn (LiveNotice $n) => self::present($n) + ['active' => $n->active]),
        ], 'Live notices retrieved');
    }

    /** Raise a new notice. Any notice already showing is taken down, so only the newest shows. */
    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'message' => ['required', 'string', 'max:500'],
            'level' => ['required', Rule::in(LiveNotice::LEVELS)],
            'dismissible' => ['required', 'boolean'],
            'expires_at' => ['nullable', 'date', 'after:now'],
        ]);

        LiveNotice::query()->where('active', true)->update(['active' => false]);

        $notice = LiveNotice::create([
            'message' => trim($data['message']),
            'level' => $data['level'],
            'dismissible' => $data['dismissible'],
            'active' => true,
            'starts_at' => now(),
            'expires_at' => $data['expires_at'] ?? null,
            'created_by' => $request->user()->id,
        ]);
        AppLog::info('admin.live_notice_raised', ['admin' => $request->user()->uuid, 'level' => $notice->level]);

        return $this->successResponse(['notice' => self::present($notice) + ['active' => true]], 'Live notice is now showing.', 201);
    }

    /** Take down whatever is showing: every active notice becomes inactive. */
    public function takeDown(Request $request): JsonResponse
    {
        $count = LiveNotice::query()->where('active', true)->update(['active' => false]);
        AppLog::info('admin.live_notice_taken_down', ['admin' => $request->user()->uuid, 'count' => $count]);

        return $this->successResponse(['taken_down' => $count], $count > 0 ? 'Live notice taken down.' : 'Nothing was showing.');
    }

    /**
     * @return array{id: int, message: string, level: string, dismissible: bool, expires_at: ?string, created_at: ?string}
     */
    private static function present(LiveNotice $n): array
    {
        return [
            'id' => $n->id,
            'message' => $n->message,
            'level' => $n->level,
            'dismissible' => $n->dismissible,
            'expires_at' => $n->expires_at?->toISOString(),
            'created_at' => $n->created_at?->toISOString(),
        ];
    }
}
