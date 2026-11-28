<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/**
 * A reported problem. The attachment is never exposed as a path: `attachment` tells the app to
 * fetch it from the attachment endpoint. `user` and `context` are included for admins only.
 */
class IssueReportResource extends JsonResource
{
    private bool $admin = false;

    public function forAdmin(): static
    {
        $this->admin = true;

        return $this;
    }

    public function toArray(Request $request): array
    {
        return [
            'uuid' => $this->uuid,
            'source' => $this->source,
            'description' => $this->description,
            'status' => $this->status,
            'admin_reply' => $this->admin_reply,
            'attachment' => $this->attachment_path ? ['mime' => $this->attachment_mime, 'size' => $this->attachment_size] : null,
            'created_at' => $this->created_at?->toISOString(),
            'resolved_at' => $this->resolved_at?->toISOString(),
            $this->mergeWhen($this->admin, fn () => [
                'page_url' => $this->page_url,
                'context' => $this->context,
                'user' => $this->user ? ['uuid' => $this->user->uuid, 'name' => $this->user->name, 'email' => $this->user->email, 'plan' => $this->user->planKey()] : null,
            ]),
        ];
    }
}
