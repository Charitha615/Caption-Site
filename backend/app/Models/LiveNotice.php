<?php

namespace App\Models;

use Database\Factories\LiveNoticeFactory;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Carbon;

/**
 * A site-wide banner the admin broadcasts to every signed-in user, shown on whatever page they
 * are on (not only the notifications panel) — e.g. "Server updating soon, please save your work."
 *
 * @property int $id
 * @property string $message
 * @property string $level
 * @property bool $dismissible
 * @property bool $active
 * @property Carbon|null $starts_at
 * @property Carbon|null $expires_at
 * @property int|null $created_by
 */
class LiveNotice extends Model
{
    /** @use HasFactory<LiveNoticeFactory> */
    use HasFactory;

    public const LEVELS = ['info', 'warning', 'critical'];

    protected $fillable = ['message', 'level', 'dismissible', 'active', 'starts_at', 'expires_at', 'created_by'];

    protected function casts(): array
    {
        return [
            'dismissible' => 'boolean',
            'active' => 'boolean',
            'starts_at' => 'datetime',
            'expires_at' => 'datetime',
        ];
    }

    /**
     * The one notice to show right now: active, already started, not yet expired, newest first.
     *
     * @param  Builder<LiveNotice>  $query
     * @return Builder<LiveNotice>
     */
    public function scopeCurrent(Builder $query): Builder
    {
        return $query->where('active', true)
            ->where(fn (Builder $q) => $q->whereNull('starts_at')->orWhere('starts_at', '<=', now()))
            ->where(fn (Builder $q) => $q->whereNull('expires_at')->orWhere('expires_at', '>', now()))
            ->latest();
    }
}
