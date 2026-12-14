<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Services\Media\AcousticCoverService;
use App\Services\Media\LinkDownloader;
use App\Services\Usage\UsageService;
use App\Support\AppLog;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Symfony\Component\HttpFoundation\BinaryFileResponse;

/**
 * Audio tools: a soft acoustic / slowed + reverb / clean voice version of a song or recording (an uploaded file, or a YouTube,
 * TikTok or direct link), sent back as an MP3. Nothing is stored.
 */
class AudioToolController extends Controller
{
    /** Largest song file accepted, in MB. */
    private const MAX_UPLOAD_MB = 200;

    public function acousticCover(Request $request, AcousticCoverService $covers, LinkDownloader $downloader, UsageService $usage): BinaryFileResponse
    {
        $validated = $request->validate([
            'file' => ['required_without:url', 'prohibits:url', 'file', 'max:'.(self::MAX_UPLOAD_MB * 1024), 'mimetypes:audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/wave,audio/mp4,audio/x-m4a,audio/aac,audio/ogg,audio/flac,audio/x-flac,audio/webm,video/mp4,video/quicktime,video/webm,video/x-matroska'],
            'url' => ['required_without:file', 'nullable', 'string', 'max:2000', 'url:http,https'],
            'preset' => ['required', Rule::in(array_keys(AcousticCoverService::PRESETS))],
            'speed' => ['nullable', 'numeric', 'between:0.7,1'],
            'reverb' => ['nullable', 'integer', 'between:0,100'],
            'noise' => ['nullable', 'integer', 'between:0,100'],
            'polish' => ['nullable', 'boolean'],
            'confirm_rights' => ['accepted'],
        ], [
            'file.mimetypes' => 'Choose an audio file (MP3, WAV, M4A…) or a video file (MP4, MOV, WebM).',
            'file.required_without' => 'Choose a song file or paste a link.',
            'url.url' => 'Paste a full link, starting with https://',
            'file.max' => 'Files up to '.self::MAX_UPLOAD_MB.' MB can be used.',
            'confirm_rights.accepted' => 'Confirm that you own this song or have permission to use it.',
        ]);

        $user = $request->user();
        $file = $request->file('file');
        if ($file) {
            $input = $file->getRealPath();
            $name = pathinfo($file->getClientOriginalName(), PATHINFO_FILENAME);
            $bytes = (int) $file->getSize();
        } else {
            $download = $downloader->downloadAudio($validated['url'], self::MAX_UPLOAD_MB * 1048576);
            $input = $download['path'];
            // yt-dlp names: "youtube-<title>-<11-char id>", "tiktok-<author>-<numeric id>".
            $name = (string) preg_replace(['/^(youtube|tiktok)-/', '/-([A-Za-z0-9_-]{11}|\d{6,})$/'], '', pathinfo($download['name'], PATHINFO_FILENAME));
            $bytes = $download['bytes'];
        }

        try {
            $path = $covers->render($input, $validated['preset'], [
                'speed' => isset($validated['speed']) ? (float) $validated['speed'] : null,
                'reverb' => isset($validated['reverb']) ? (int) $validated['reverb'] : null,
                'noise' => isset($validated['noise']) ? (int) $validated['noise'] : null,
                'polish' => isset($validated['polish']) ? (bool) $validated['polish'] : null,
            ]);
        } finally {
            if (! $file) {
                @unlink($input);
            }
        }

        $source = $file ? 'upload' : (LinkDownloader::isYouTube($validated['url']) ? 'youtube' : (string) parse_url($validated['url'], PHP_URL_HOST));
        $usage->record($user, 'acoustic_cover', 1, 'songs', metadata: ['preset' => $validated['preset'], 'source' => $source]);
        AppLog::info('audio.acoustic_cover', ['user' => $user->id, 'preset' => $validated['preset'], 'source' => $source, 'bytes' => $bytes]);

        $name = $name ?: 'song';
        $suffix = AcousticCoverService::PRESETS[$validated['preset']]['suffix'];

        return response()
            ->download($path, "{$name} ({$suffix}).mp3", ['Content-Type' => 'audio/mpeg', 'Cache-Control' => 'no-store'])
            ->deleteFileAfterSend();
    }
}
