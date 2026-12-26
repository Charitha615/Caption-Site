<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Facades\URL;
use Illuminate\Support\Str;

class MediaFile extends Model
{
    use HasFactory, SoftDeletes;

    protected $fillable = [
        'uuid',
        'project_id',
        'file_path',
        'file_name',
        'original_name',
        'disk',
        'mime_type',
        'file_size',
        'duration',
        'width',
        'height',
        'audio_path',
        'metadata',
    ];

    /** Storage keys are internal and never serialised. */
    protected $hidden = ['id', 'project_id', 'file_path', 'audio_path', 'disk'];

    protected $casts = [
        'file_size' => 'integer',
        'duration' => 'float',
        'width' => 'integer',
        'height' => 'integer',
        'metadata' => 'array',
    ];

    protected static function boot(): void
    {
        parent::boot();

        static::creating(function (MediaFile $mediaFile) {
            if (empty($mediaFile->uuid)) {
                $mediaFile->uuid = (string) Str::uuid();
            }
        });
    }

    public function getRouteKeyName(): string
    {
        return 'uuid';
    }

    /**
     * The untouched upload, kept while the Audio Editor's version of the video is in use (see ProjectSoundService).
     *
     * @return array{file_path: string, file_name: string, mime_type: string|null, file_size: int}|null
     */
    public function originalSound(): ?array
    {
        return $this->metadata['original_sound'] ?? null;
    }

    /** Signed, expiring URL to the Range-capable stream endpoint (see MediaStreamController). */
    public function streamUrl(): string
    {
        return URL::temporarySignedRoute(
            'media.stream',
            now()->addMinutes((int) config('captions.stream_url_ttl_minutes', 720)),
            ['media' => $this->uuid],
        );
    }

    public function project(): BelongsTo
    {
        return $this->belongsTo(Project::class);
    }
}
