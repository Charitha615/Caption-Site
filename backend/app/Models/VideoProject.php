<?php

namespace App\Models;

use Database\Factories\VideoProjectFactory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;

/** A video editor project saved to the account: its layout only, never the media files. */
class VideoProject extends Model
{
    /** @use HasFactory<VideoProjectFactory> */
    use HasFactory;

    protected $fillable = ['name', 'aspect', 'duration', 'clip_count', 'data', 'thumb'];

    protected static function booted(): void
    {
        static::creating(function (VideoProject $project) {
            $project->uuid ??= (string) Str::uuid();
            $project->last_active_at ??= now();
        });
    }

    protected function casts(): array
    {
        return ['duration' => 'float', 'clip_count' => 'integer', 'last_active_at' => 'datetime'];
    }

    /** Opening the project keeps it from being deleted as inactive (written at most every 10 minutes). */
    public function markActive(): void
    {
        if ($this->last_active_at && $this->last_active_at->gt(now()->subMinutes(10))) {
            return;
        }
        $this->last_active_at = now();
        static::withoutTimestamps(fn () => $this->saveQuietly());
    }

    /** When the project is deleted for being unused, or null when that is turned off. */
    public function deletesAt(): ?Carbon
    {
        $days = (int) config('captions.inactive_project_days');

        return $days > 0 ? ($this->last_active_at ?? $this->updated_at ?? now())->copy()->addDays($days) : null;
    }

    /** Days until deletesAt(), a part day counting as one (0 once it has passed), or null when turned off. */
    public function daysUntilDeletion(): ?int
    {
        $at = $this->deletesAt();

        return $at ? max(0, (int) ceil(now()->diffInDays($at, false))) : null;
    }

    public function getRouteKeyName(): string
    {
        return 'uuid';
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
