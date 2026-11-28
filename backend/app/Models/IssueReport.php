<?php

namespace App\Models;

use Database\Factories\IssueReportFactory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * A problem a user reported from an editor: open until an admin works on it and resolves it
 * (the user is notified with the admin's answer). The attachment, when given, is a private file.
 */
class IssueReport extends Model
{
    /** @use HasFactory<IssueReportFactory> */
    use HasFactory;

    public const STATUS_OPEN = 'open';

    public const STATUS_IN_PROGRESS = 'in_progress';

    public const STATUS_RESOLVED = 'resolved';

    public const STATUSES = [self::STATUS_OPEN, self::STATUS_IN_PROGRESS, self::STATUS_RESOLVED];

    public const SOURCES = ['caption-studio', 'video-editor', 'app'];

    /** Private disk for screenshots and recordings (like payment slips). */
    public const DISK = 'local';

    protected $attributes = ['status' => self::STATUS_OPEN];

    /** Status, the answer and the attachment fields are set by the controllers only. */
    protected $fillable = ['uuid', 'source', 'description', 'page_url', 'context'];

    protected function casts(): array
    {
        return [
            'context' => 'array',
            'attachment_size' => 'integer',
            'resolved_at' => 'datetime',
        ];
    }

    public function getRouteKeyName(): string
    {
        return 'uuid';
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function resolver(): BelongsTo
    {
        return $this->belongsTo(User::class, 'resolved_by');
    }
}
