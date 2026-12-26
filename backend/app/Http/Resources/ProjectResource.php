<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class ProjectResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->id,
            'uuid' => $this->uuid,
            'name' => $this->name,
            'description' => $this->description,
            'has_script' => filled($this->script),
            'vocabulary' => $this->vocabulary,
            'status' => $this->status,
            'processing_error' => $this->status === 'failed' ? $this->processing_error : null,
            'duration' => $this->duration,
            'width' => $this->width,
            'height' => $this->height,
            'fps' => $this->fps,
            'language' => $this->language,
            'thumbnail' => $this->thumbnailUrl(),
            'video_url' => $this->primaryMediaFile?->streamUrl(),
            // The Audio Editor changed this video's sound; the original can be put back.
            'sound_edited' => $this->primaryMediaFile?->originalSound() !== null,
            'settings' => $this->settings,
            'captions_count' => $this->whenCounted('captions', $this->captions_count),
            'media_files_count' => $this->whenCounted('mediaFiles', $this->media_files_count),
            // Deleted after this many idle days; any use restarts the count (null = never).
            'days_left' => $this->daysUntilDeletion(),
            'deletes_at' => $this->deletesAt()?->toISOString(),
            'created_at' => $this->created_at?->toISOString(),
            'updated_at' => $this->updated_at?->toISOString(),
        ];
    }
}
