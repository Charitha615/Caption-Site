<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Resources\IssueReportResource;
use App\Models\IssueReport;
use App\Models\User;
use App\Notifications\InApp\IssueResolved;
use App\Notifications\IssueReported;
use App\Support\AppLog;
use App\Traits\ApiResponseTrait;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * "Report a problem": users send what went wrong (with a screenshot or a short screen
 * recording) from the editors; admins work through the reports and resolve them, which tells
 * the user in their notifications.
 */
class IssueReportController extends Controller
{
    use ApiResponseTrait;

    /** Context keys kept from the browser (anything else is dropped). */
    private const CONTEXT_KEYS = ['browser', 'platform', 'screen', 'viewport', 'language', 'project', 'app_version', 'time_zone'];

    public function store(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'source' => ['required', Rule::in(IssueReport::SOURCES)],
            'description' => ['required', 'string', 'min:5', 'max:3000'],
            'page_url' => ['nullable', 'string', 'max:500'],
            'context' => ['nullable', 'array', 'max:20'],
            'context.*' => ['nullable', 'string', 'max:300'],
            'attachment' => ['nullable', 'file', 'mimes:'.implode(',', config('support.attachment_types')), 'max:'.config('support.attachment_max_kb')],
        ], [
            'attachment.max' => 'The screenshot or recording is too big. Keep recordings short (about 30 seconds).',
            'attachment.mimes' => 'Attach a picture (PNG, JPG) or a short video (MP4, WebM, MOV).',
        ]);
        /** @var User $user */
        $user = $request->user();

        $report = new IssueReport([
            'uuid' => (string) Str::uuid(),
            'source' => $validated['source'],
            'description' => trim($validated['description']),
            'page_url' => $validated['page_url'] ?? null,
            'context' => array_intersect_key($validated['context'] ?? [], array_flip(self::CONTEXT_KEYS)) ?: null,
        ]);
        $report->user()->associate($user);
        if ($file = $request->file('attachment')) {
            $report->forceFill([
                'attachment_path' => $file->store("issues/{$user->uuid}", IssueReport::DISK),
                'attachment_mime' => $file->getMimeType(),
                'attachment_size' => $file->getSize(),
            ]);
        }
        $report->save();

        AppLog::info('support.issue_reported', ['user' => $user->uuid, 'issue' => $report->uuid, 'source' => $report->source, 'attachment' => $report->attachment_mime]);
        Notification::send(User::where('role', 'admin')->get(), new IssueReported($report));

        return $this->successResponse(['issue' => new IssueReportResource($report)], 'Thanks! Your report was sent.', 201);
    }

    /** The user's own reports, newest first. */
    public function mine(Request $request): JsonResponse
    {
        $reports = $request->user()->issueReports()->latest()->limit(50)->get();

        return $this->successResponse(['issues' => IssueReportResource::collection($reports)], 'Your reports');
    }

    /** The screenshot or recording, for the reporter or an admin. */
    public function attachment(Request $request, IssueReport $issue): StreamedResponse
    {
        /** @var User $user */
        $user = $request->user();
        abort_unless($issue->user_id === $user->id || $user->isAdmin(), 404);
        abort_unless($issue->attachment_path && Storage::disk(IssueReport::DISK)->exists($issue->attachment_path), 404);

        return Storage::disk(IssueReport::DISK)->response($issue->attachment_path, 'issue-'.$issue->uuid.'.'.pathinfo($issue->attachment_path, PATHINFO_EXTENSION), [
            'Content-Type' => $issue->attachment_mime ?: 'application/octet-stream',
            'X-Content-Type-Options' => 'nosniff',
            'Cache-Control' => 'private, no-store',
        ]);
    }

    /** Admins: reports by status (open first), with a count per status. */
    public function adminIndex(Request $request): JsonResponse
    {
        $status = $request->validate(['status' => ['nullable', Rule::in(IssueReport::STATUSES)]])['status'] ?? IssueReport::STATUS_OPEN;
        $reports = IssueReport::where('status', $status)->with('user')->latest()->paginate(30);

        return $this->successResponse([
            'issues' => $reports->getCollection()->map(fn ($r) => (new IssueReportResource($r))->forAdmin()),
            'counts' => IssueReport::query()->selectRaw('status, count(*) as total')->groupBy('status')->pluck('total', 'status'),
            'meta' => ['current_page' => $reports->currentPage(), 'last_page' => $reports->lastPage(), 'total' => $reports->total()],
        ], 'Problem reports');
    }

    /** Admins: move a report along; resolving it tells the user, with the answer. */
    public function update(Request $request, IssueReport $issue): JsonResponse
    {
        $validated = $request->validate([
            'status' => ['required', Rule::in(IssueReport::STATUSES)],
            'reply' => ['nullable', 'string', 'max:2000'],
        ]);
        $wasResolved = $issue->status === IssueReport::STATUS_RESOLVED;
        $resolving = $validated['status'] === IssueReport::STATUS_RESOLVED;

        $issue->forceFill([
            'status' => $validated['status'],
            'admin_reply' => array_key_exists('reply', $validated) ? (trim((string) $validated['reply']) ?: null) : $issue->admin_reply,
            'resolved_at' => $resolving ? ($wasResolved ? $issue->resolved_at : now()) : null,
            'resolved_by' => $resolving ? ($wasResolved ? $issue->resolved_by : $request->user()->id) : null,
        ])->save();

        if ($resolving && ! $wasResolved) {
            $issue->user?->notify(new IssueResolved($issue));
        }
        AppLog::info('support.issue_updated', ['admin' => $request->user()->uuid, 'issue' => $issue->uuid, 'status' => $issue->status]);

        return $this->successResponse(['issue' => (new IssueReportResource($issue->load('user')))->forAdmin()], $resolving ? 'Resolved — the user was told.' : 'Updated');
    }
}
