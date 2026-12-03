<?php

namespace App\Console\Commands;

use App\Actions\Projects\DeleteProjectAction;
use App\Models\Project;
use App\Services\Usage\UsageService;
use App\Support\AppLog;
use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;

#[Signature('projects:prune-inactive {--dry-run : List the projects without deleting them}')]
#[Description('Delete projects (and their videos and exports) their owner has not opened or changed for captions.inactive_project_days')]
class PruneInactiveProjects extends Command
{
    public function handle(DeleteProjectAction $deleteProject, UsageService $usage): int
    {
        $days = (int) config('captions.inactive_project_days');
        if ($days <= 0) {
            $this->info('Deleting inactive projects is turned off.');

            return self::SUCCESS;
        }

        $dry = (bool) $this->option('dry-run');
        $count = 0;
        Project::query()
            ->where('last_active_at', '<', now()->subDays($days))
            // Never pull files from under a running job.
            ->whereNotIn('status', Project::BUSY_STATUSES)
            ->chunkById(100, function ($projects) use ($deleteProject, $usage, $dry, &$count) {
                foreach ($projects as $project) {
                    $count++;
                    if ($dry) {
                        $this->line("{$project->uuid}  {$project->name}  (last active {$project->last_active_at})");

                        continue;
                    }
                    $deleteProject->execute($project);
                    $usage->forget($project->user_id);
                    AppLog::info('project.pruned_inactive', ['project' => $project->uuid, 'user' => $project->user_id, 'last_active_at' => $project->last_active_at?->toISOString()]);
                }
            });

        $this->info(($dry ? 'Would delete' : 'Deleted')." {$count} inactive project".($count === 1 ? '' : 's').'.');

        return self::SUCCESS;
    }
}
