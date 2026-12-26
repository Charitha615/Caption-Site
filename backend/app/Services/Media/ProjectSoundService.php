<?php

namespace App\Services\Media;

use App\Exceptions\UserFacingException;
use App\Models\Export;
use App\Models\MediaFile;
use App\Models\Project;
use App\Services\Usage\UsageService;
use App\Support\AppLog;
use Illuminate\Support\Str;

/**
 * The Audio Editor on a caption project's own video: gives the video a new sound of the same length, so its captions stay
 * in time. The upload is kept, every edit starts from it (effects never pile up), and it can be put back.
 */
class ProjectSoundService
{
    public function __construct(
        private MediaStorage $storage,
        private AcousticCoverService $covers,
        private UsageService $usage,
    ) {}

    /**
     * Runs the callback with a local copy of the project's video, with its original sound.
     *
     * @template T
     *
     * @param  callable(string $path): T  $callback
     * @return T
     */
    public function withOriginal(Project $project, callable $callback): mixed
    {
        $media = $this->media($project);

        return $this->storage->withLocalCopy($media->disk, $media->originalSound()['file_path'] ?? $media->file_path, $callback);
    }

    /**
     * @param  array<string, mixed>  $options
     * @param  array{path: string, volume: int, duck: bool}|null  $music
     */
    public function apply(Project $project, string $preset, array $options, ?array $music): void
    {
        $this->ensureIdle($project);
        $media = $this->media($project);
        // Captions follow the video's clock: same speed, nothing cut.
        $options = ['speed' => 1.0, 'trim_silence' => false] + $options;

        $edited = $this->withOriginal($project, function (string $path) use ($preset, $options, $music) {
            if ($this->covers->duration($path) > AcousticCoverService::MAX_SECONDS) {
                throw new UserFacingException('Videos up to '.(AcousticCoverService::MAX_SECONDS / 60).' minutes can get a new sound.');
            }

            return $this->covers->render($path, $preset, $options, keepVideo: true, music: $music);
        });

        try {
            $bytes = (int) filesize($edited);
            $original = $media->originalSound() ?? [
                'file_path' => $media->file_path,
                'file_name' => $media->file_name,
                'mime_type' => $media->mime_type,
                'file_size' => (int) $media->file_size,
            ];
            // Counted before this edit: the original, plus an earlier edit that this one replaces.
            $this->usage->ensureCanStore($project->user, max(0, $original['file_size'] + $bytes - (int) $media->file_size));
            // The project may have changed while the sound was being made.
            $this->ensureIdle($project->fresh());
            if ($media->fresh()?->file_path !== $media->file_path) {
                throw new UserFacingException('This project’s video was changed in the meantime. Please try again.', status: 409);
            }

            $replaced = $media->originalSound() ? $media->file_path : null;
            $name = Str::uuid().'.mp4';
            $path = "media/{$project->uuid}/{$name}";
            $this->storage->moveLocalFile($edited, $path, $media->disk);
        } finally {
            @unlink($edited);
        }

        $media->update([
            'file_path' => $path,
            'file_name' => $name,
            'mime_type' => 'video/mp4',
            // Both files are stored, so both count.
            'file_size' => $original['file_size'] + $bytes,
            'metadata' => array_merge($media->metadata ?? [], ['original_sound' => $original]),
        ]);
        $this->storage->delete($media->disk, $replaced);
        AppLog::info('project.sound_edited', ['project' => $project->uuid, 'preset' => $preset, 'bytes' => $bytes]);
    }

    /** Puts the uploaded video back, with its own sound. */
    public function restore(Project $project): void
    {
        $this->ensureIdle($project);
        $media = $this->media($project);
        $original = $media->originalSound();
        if (! $original) {
            return;
        }
        $edited = $media->file_path;
        $metadata = $media->metadata;
        unset($metadata['original_sound']);
        $media->update([...$original, 'metadata' => $metadata]);
        $this->storage->delete($media->disk, $edited);
        AppLog::info('project.sound_restored', ['project' => $project->uuid]);
    }

    private function media(Project $project): MediaFile
    {
        return $project->primaryMediaFile ?? throw new UserFacingException('This project has no video yet.');
    }

    private function ensureIdle(Project $project): void
    {
        $exporting = $project->exports()->whereIn('status', [Export::STATUS_QUEUED, Export::STATUS_PROCESSING])->exists();
        if ($project->isProcessing() || $exporting) {
            throw new UserFacingException('This project is busy with captions or an export. Try again when it finishes.', status: 409);
        }
    }
}
