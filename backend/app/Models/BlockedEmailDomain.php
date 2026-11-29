<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** An email domain that can't sign up or get the trial (blocked by an admin, or found to be temp mail). */
class BlockedEmailDomain extends Model
{
    public const SOURCE_ADMIN = 'admin';

    public const SOURCE_AUTO = 'auto';

    /** Unblocked by an admin: never blocked automatically again. */
    public const SOURCE_ALLOWED = 'allowed';

    protected $fillable = ['domain', 'source', 'created_by'];

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    /** `Name.Example.COM.` → `name.example.com` */
    public static function normalize(string $domain): string
    {
        $domain = mb_strtolower(trim($domain), 'UTF-8');
        $domain = (string) preg_replace('#^(https?://)?(www\.)?|.*@#', '', $domain);

        return trim(explode('/', $domain)[0], '. ');
    }
}
