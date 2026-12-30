<?php

namespace App\Services\AI;

use App\Exceptions\UsageLimitExceededException;
use App\Models\Export;
use App\Models\Payment;
use App\Models\Project;
use App\Models\User;
use App\Services\Usage\UsageService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;

/**
 * What the support chat can see of the signed-in customer's own account: a list of problems found
 * (Google key, limits, failed videos and exports) and the figures behind it. Read-only.
 *
 * Limits are tested with the same UsageService checks the app itself uses, so the reason given in
 * the chat is the one that really blocks the customer. Name, email and the key are never included.
 */
class SupportAccountCheck
{
    private const RECENT = 3;

    public function __construct(private UsageService $usage, private AIProviderFactory $providers) {}

    public function describe(User $user): string
    {
        $projects = $user->projects()->withCount('captions')->with('primaryMediaFile')->latest('updated_at')->limit(self::RECENT)->get();
        $exports = $user->exports()->with('project')->latest()->limit(self::RECENT)->get();

        $problems = [
            ...$this->keyProblems($user),
            ...$this->limitProblems($user, $projects->first()),
            ...$projects->map(fn (Project $p) => $this->projectProblem($p))->filter()->all(),
            ...$exports->filter(fn (Export $e) => $e->status === Export::STATUS_FAILED)
                ->map(fn (Export $e) => "{$this->type($e)} export of {$this->name($e->project)} failed {$this->ago($e->updated_at)}: ".($e->error_message ?: 'no reason was saved').'.')->all(),
        ];

        return implode("\n", [
            'PROBLEMS FOUND:',
            ...($problems === [] ? ['- None. The key, the limits, recent videos and recent exports all look fine.'] : array_map(fn (string $p) => '- '.$p, $problems)),
            'DETAILS:',
            ...array_map(fn (string $d) => '- '.$d, [
                ...$this->details($user),
                ...($projects->isEmpty() ? ['No caption projects yet: no video has been uploaded for captions.'] : $projects->map(fn (Project $p) => $this->project($p))->all()),
                ...$exports->map(fn (Export $e) => "{$this->type($e)} export of {$this->name($e->project)}: {$e->status}, {$this->ago($e->updated_at)}.")->all(),
            ]),
        ]);
    }

    /** @return list<string> */
    private function keyProblems(User $user): array
    {
        if (! $this->providers->canCaption($user)) {
            return ['No Google API key is saved, and this plan needs one. Captions cannot be generated until a key is added.'];
        }
        if ($this->usage->ownKeySource($user) === null || $user->aiIncludedWithPlan()) {
            return [];
        }

        return match ($user->aiKeyStatus()['status']) {
            User::AI_KEY_INVALID => ['Google rejected the saved API key, so captions fail. A new key has to be copied from Google AI Studio and saved.'],
            User::AI_KEY_UNVERIFIED => ['A Google API key is saved but was never verified. Pressing Verify shows whether Google accepts it.'],
            default => [],
        };
    }

    /** @return list<string> */
    private function limitProblems(User $user, ?Project $latest): array
    {
        $isWaiting = $latest && $latest->captions_count === 0 && ! $latest->isProcessing() && $latest->primaryMediaFile;
        $seconds = $isWaiting ? (float) ($latest->primaryMediaFile->duration ?: $latest->duration ?: 0) : 0.0;
        $for = $isWaiting ? "Captions for {$this->name($latest)} are blocked: " : 'New captions are blocked: ';

        return array_values(array_filter([
            $this->blocked(fn () => $this->usage->ensureCaptionMinutesRemain($user, $seconds), $for),
            $this->blocked(fn () => $this->usage->ensureCanRequestAI($user), 'AI is blocked: '),
            $this->blocked(fn () => $this->usage->ensureCanExport($user, 'mp4'), 'Video (MP4) exports are blocked: '),
            $this->blocked(fn () => $this->usage->ensureCanExport($user, 'srt'), 'Subtitle file exports are blocked: '),
            $this->blocked(fn () => $this->usage->ensureCanStore($user, 1), 'Uploads are blocked: '),
        ]));
    }

    private function blocked(callable $check, string $prefix): ?string
    {
        try {
            $check();

            return null;
        } catch (UsageLimitExceededException $e) {
            return $prefix.$e->getMessage();
        }
    }

    private function projectProblem(Project $project): ?string
    {
        if ($project->status === Project::STATUS_FAILED) {
            return "Captioning {$this->name($project)} failed {$this->ago($project->updated_at)}: ".($project->processing_error ?: 'no reason was saved').'.';
        }
        if ($project->isProcessing() && $project->processing_error) {
            return "{$this->name($project)} is waiting: {$project->processing_error}";
        }
        if ($project->isProcessing() && $project->updated_at?->lt(now()->subMinutes(30))) {
            return "{$this->name($project)} has been processing without progress since {$this->ago($project->updated_at)}. It may be stuck; the team should look at it.";
        }

        return null;
    }

    /** @return list<string> */
    private function details(User $user): array
    {
        $s = $this->usage->summary($user);
        $of = fn (array $meter, string $unit = '') => $meter['used'].' of '.($meter['limit'] ?? 'unlimited').$unit;
        $key = $user->aiKeyStatus();
        $today = $s['ai_key']['caption_minutes_today'];
        $payment = $user->payments()->latest()->first();

        return array_values(array_filter([
            "Plan: {$s['plan']['label']}".($s['plan']['expires_at'] ? ', ends '.$this->date($s['plan']['expires_at']) : '')
                .($s['trial']['active'] ? ' (free trial)' : '').($s['trial']['eligible'] ? '. Can still start the free Pro trial' : '').'.',
            $user->aiIncludedWithPlan()
                ? 'AI is included in the plan; no own Google key is needed.'
                : 'Own Google API key: '.($key['configured'] ? "saved, status {$key['status']}, Google billing ".match ($key['tier']) {
                    User::AI_KEY_TIER_PAID => 'on', User::AI_KEY_TIER_FREE => 'off (free tier)', default => 'not known',
                } : 'not saved').'.',
            "Caption minutes this month: {$of($s['caption_minutes'])}. Video renders: {$of($s['renders'])}. Subtitle exports: {$of($s['exports'])}. These reset {$this->date($s['period']['resets_at'])}.",
            "AI requests today: {$of($s['ai_requests_today'])}.".($today['limit'] !== null ? " Caption minutes today on the free Google key: {$of($today)}." : ''),
            "Storage: {$of($s['storage_mb'], ' MB')}.",
            $payment ? "Latest Pro payment request: {$payment->status}, sent {$this->ago($payment->created_at)}".($payment->status === Payment::STATUS_PENDING ? ' (the team has not confirmed it yet)' : '').'.' : null,
        ]));
    }

    private function project(Project $project): string
    {
        $seconds = (float) ($project->primaryMediaFile?->duration ?: $project->duration ?: 0);
        $video = $project->primaryMediaFile ? 'video '.gmdate($seconds >= 3600 ? 'G:i:s' : 'i:s', (int) $seconds) : 'no video uploaded';

        return "Project {$this->name($project)}: {$project->status}, {$video}, {$project->captions_count} captions, last changed {$this->ago($project->updated_at)}.";
    }

    /** The customer's own title, shortened and on one line. */
    private function name(?Project $project): string
    {
        return $project ? '"'.Str::limit(str_replace('"', "'", Str::squish($project->name)), 60).'"' : 'a deleted project';
    }

    private function type(Export $export): string
    {
        return strtoupper($export->type);
    }

    private function ago(?Carbon $time): string
    {
        return $time?->diffForHumans() ?? 'at an unknown time';
    }

    private function date(string $time): string
    {
        return Carbon::parse($time)->setTimezone('Asia/Colombo')->format('j M Y, g:i A');
    }
}
