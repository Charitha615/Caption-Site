<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Str;

/** A how-to video on the Learn page (hosted on YouTube). */
class Tutorial extends Model
{
    /** The tools a video can be about (labels are in frontend services/tutorialService.ts). */
    public const CATEGORIES = ['start', 'captions', 'styles', 'video-editor', 'audio', 'ai', 'export', 'account'];

    protected $fillable = ['title', 'description', 'category', 'youtube_id', 'sort_order', 'is_published'];

    protected $casts = ['sort_order' => 'integer', 'is_published' => 'boolean'];

    protected static function booted(): void
    {
        static::creating(function (Tutorial $tutorial) {
            $tutorial->uuid ??= (string) Str::uuid();
        });
    }

    public function getRouteKeyName(): string
    {
        return 'uuid';
    }

    /** The video id in a YouTube link (watch, youtu.be, shorts, live or embed), or null for anything else. */
    public static function youtubeId(string $url): ?string
    {
        $url = trim($url);
        $parts = parse_url(preg_match('#^https?://#i', $url) ? $url : "https://{$url}");
        $host = preg_replace('/^(www|m|music)\./', '', strtolower($parts['host'] ?? ''));
        $path = $parts['path'] ?? '';
        parse_str($parts['query'] ?? '', $query);
        $id = match (true) {
            $host === 'youtu.be' => explode('/', ltrim($path, '/'))[0],
            ! in_array($host, ['youtube.com', 'youtube-nocookie.com'], true) => null,
            $path === '/watch' => $query['v'] ?? null,
            (bool) preg_match('#^/(?:shorts|embed|live)/([^/]+)#', $path, $m) => $m[1],
            default => null,
        };

        return is_string($id) && preg_match('/^[A-Za-z0-9_-]{11}$/', $id) ? $id : null;
    }
}
