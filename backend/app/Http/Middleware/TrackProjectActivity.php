<?php

namespace App\Http\Middleware;

use App\Models\Project;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Any successful request on a project by its owner (opening it, editing captions, exporting,
 * polling its status) keeps it from being deleted as inactive.
 */
class TrackProjectActivity
{
    public function handle(Request $request, Closure $next): Response
    {
        $response = $next($request);

        $project = $request->route('project');
        if ($project instanceof Project && $response->isSuccessful() && $request->user()?->id === $project->user_id) {
            $project->markActive();
        }

        return $response;
    }
}
