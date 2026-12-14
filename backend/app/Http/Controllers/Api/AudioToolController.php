<?php

namespace App\Http\Controllers\Api;

use App\Exceptions\UserFacingException;
use App\Http\Controllers\Controller;
use App\Models\User;
use App\Services\Media\AcousticCoverService;
use App\Services\Media\LinkDownloader;
use App\Services\Usage\UsageService;
use App\Support\AppLog;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Symfony\Component\HttpFoundation\BinaryFileResponse;

/**
 * Audio tools: an edited version of a song or recording (soft acoustic, slowed + reverb, sped up, lo-fi, 8D, bass boost,
 * clean / podcast voice, phone) from an uploaded file or a YouTube, TikTok or direct link, sent back as an MP3.
 *
 * trim_start / trim_end keep only part of the song (the end fades out). keep_video returns an MP4 of a video input with the new
 * sound, the picture retimed to match the speed.
 *
 * With preview, only a 30-second clip is made (inside the trim), together with the same clip of the original at the same loudness, so the
 * two can be compared. Songs from links are kept for a short while (the tmp pruner removes them), so previewing and then
 * creating the full version downloads the song once.
 */
class AudioToolController extends Controller
{
    /** Largest song file accepted, in MB. */
    private const MAX_UPLOAD_MB = 200;

    public function acousticCover(Request $request, AcousticCoverService $covers, LinkDownloader $downloader, UsageService $usage): BinaryFileResponse|JsonResponse
    {
        $validated = $request->validate([
            'file' => ['required_without:url', 'prohibits:url', 'file', 'max:'.(self::MAX_UPLOAD_MB * 1024), 'mimetypes:audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/wave,audio/mp4,audio/x-m4a,audio/aac,audio/ogg,audio/flac,audio/x-flac,audio/webm,video/mp4,video/quicktime,video/webm,video/x-matroska'],
            'url' => ['required_without:file', 'nullable', 'string', 'max:2000', 'url:http,https'],
            'preset' => ['required', Rule::in(array_keys(AcousticCoverService::PRESETS))],
            'speed' => ['nullable', 'numeric', 'between:'.AcousticCoverService::MIN_SPEED.','.AcousticCoverService::MAX_SPEED],
            'keep_pitch' => ['nullable', 'boolean'],
            'pitch' => ['nullable', 'integer', 'between:-'.AcousticCoverService::MAX_PITCH.','.AcousticCoverService::MAX_PITCH],
            'reverb' => ['nullable', 'integer', 'between:0,100'],
            'noise' => ['nullable', 'integer', 'between:0,100'],
            'polish' => ['nullable', 'boolean'],
            'pan8d' => ['nullable', 'boolean'],
            'trim_silence' => ['nullable', 'boolean'],
            'preview' => ['nullable', 'boolean'],
            'preview_start' => ['nullable', 'numeric', 'min:0', 'max:'.AcousticCoverService::MAX_SECONDS],
            'peaks' => ['nullable', 'boolean'],
            'trim_start' => ['nullable', 'numeric', 'min:0', 'max:86400'],
            'trim_end' => ['nullable', 'numeric', 'gt:trim_start', 'max:86400'],
            'keep_video' => ['nullable', 'boolean'],
            'confirm_rights' => ['accepted'],
        ], [
            'file.mimetypes' => 'Choose an audio file (MP3, WAV, M4A…) or a video file (MP4, MOV, WebM).',
            'file.required_without' => 'Choose a song file or paste a link.',
            'url.url' => 'Paste a full link, starting with https://',
            'file.max' => 'Files up to '.self::MAX_UPLOAD_MB.' MB can be used.',
            'confirm_rights.accepted' => 'Confirm that you own this song or have permission to use it.',
            'trim_end.gt' => 'The end of the trim must come after its start.',
        ]);
        $trimStart = isset($validated['trim_start']) ? (float) $validated['trim_start'] : null;
        $trimEnd = isset($validated['trim_end']) ? (float) $validated['trim_end'] : null;
        if ($trimEnd !== null && $trimEnd - ($trimStart ?? 0) < 1) {
            throw new UserFacingException('Keep at least one second of the song.');
        }

        $user = $request->user();
        $file = $request->file('file');
        if ($file) {
            $input = $file->getRealPath();
            $name = pathinfo($file->getClientOriginalName(), PATHINFO_FILENAME);
            $bytes = (int) $file->getSize();
        } else {
            ['path' => $input, 'name' => $name, 'bytes' => $bytes] = $this->linkedSong($user, $validated['url'], $downloader);
        }

        $options = [];
        foreach (['speed' => 'float', 'pitch' => 'int', 'reverb' => 'int', 'noise' => 'int', 'keep_pitch' => 'bool', 'polish' => 'bool', 'pan8d' => 'bool', 'trim_silence' => 'bool'] as $key => $type) {
            if (isset($validated[$key])) {
                $options[$key] = match ($type) {
                    'float' => (float) $validated[$key],
                    'int' => (int) $validated[$key],
                    'bool' => filter_var($validated[$key], FILTER_VALIDATE_BOOLEAN),
                };
            }
        }
        $source = $file ? 'upload' : (LinkDownloader::isYouTube($validated['url']) ? 'youtube' : (string) parse_url($validated['url'], PHP_URL_HOST));

        if ($request->boolean('preview')) {
            return $this->preview($covers, $input, $validated, $options, $user, $source, $trimStart, $trimEnd);
        }

        $keepVideo = $request->boolean('keep_video');
        if ($keepVideo && ! $covers->hasVideo($input)) {
            throw new UserFacingException('This song has no video to keep (YouTube links give audio only). Turn off “Keep video” to get an MP3.');
        }
        $window = null;
        $fadeOut = false;
        if ($trimStart !== null || $trimEnd !== null) {
            $start = $trimStart ?? 0.0;
            $length = min((float) AcousticCoverService::MAX_SECONDS, ($trimEnd ?? $start + AcousticCoverService::MAX_SECONDS) - $start);
            $window = ['start' => $start, 'length' => $length];
            $fadeOut = $trimEnd !== null;
        }

        $path = $covers->render($input, $validated['preset'], $options, $window, $fadeOut, $keepVideo);

        $usage->record($user, 'acoustic_cover', 1, 'songs', metadata: ['preset' => $validated['preset'], 'source' => $source, 'video' => $keepVideo, 'trimmed' => $window !== null]);
        AppLog::info('audio.acoustic_cover', ['user' => $user->id, 'preset' => $validated['preset'], 'source' => $source, 'bytes' => $bytes, 'video' => $keepVideo]);

        $name = $name ?: 'song';
        $suffix = AcousticCoverService::PRESETS[$validated['preset']]['suffix'];
        [$extension, $mime] = $keepVideo ? ['mp4', 'video/mp4'] : ['mp3', 'audio/mpeg'];

        return response()
            ->download($path, "{$name} ({$suffix}).{$extension}", ['Content-Type' => $mime, 'Cache-Control' => 'no-store'])
            ->deleteFileAfterSend();
    }

    /**
     * A clip of up to 30 seconds inside the trim, edited and original, as data URLs, and the song's waveform when asked
     * for (peaks). Not counted as a song.
     *
     * @param  array<string, mixed>  $validated
     * @param  array<string, mixed>  $options
     */
    private function preview(AcousticCoverService $covers, string $input, array $validated, array $options, User $user, string $source, ?float $trimStart, ?float $trimEnd): JsonResponse
    {
        $duration = $covers->duration($input);
        $start = AcousticCoverService::previewStart(isset($validated['preview_start']) ? (float) $validated['preview_start'] : null, $duration, $trimStart, $trimEnd);
        $end = min($trimEnd ?? INF, $duration > 0 ? $duration : INF, $start + AcousticCoverService::PREVIEW_SECONDS);
        $length = round(is_finite($end) ? max(1.0, $end - $start) : (float) AcousticCoverService::PREVIEW_SECONDS, 2);
        $window = ['start' => $start, 'length' => $length];

        $paths = [];
        try {
            $paths['edited'] = $covers->render($input, $validated['preset'], $options, $window, preview: true);
            $paths['original'] = $covers->renderOriginal($input, $window);
            $clips = array_map(fn (string $path) => 'data:audio/mpeg;base64,'.base64_encode((string) file_get_contents($path)), $paths);
        } finally {
            array_map(fn (string $path) => @unlink($path), $paths);
        }

        AppLog::info('audio.acoustic_preview', ['user' => $user->id, 'preset' => $validated['preset'], 'source' => $source]);

        return response()->json([
            'data' => [
                'edited' => $clips['edited'],
                'original' => $clips['original'],
                'start' => $start,
                'length' => $length,
                'duration' => round($duration, 2),
                'peaks' => ($validated['peaks'] ?? false) ? $covers->peaks($input) : null,
            ],
        ], headers: ['Cache-Control' => 'no-store']);
    }

    /**
     * The song behind a link, downloaded once per user and link and then reused until the tmp pruner removes it.
     *
     * @return array{path: string, name: string, bytes: int}
     */
    private function linkedSong(User $user, string $url, LinkDownloader $downloader): array
    {
        $key = storage_path('app/tmp/audio-link-'.hash('sha256', $user->id.'|'.trim($url)));
        $meta = is_file("{$key}.json") ? json_decode((string) file_get_contents("{$key}.json"), true) : null;
        if (is_array($meta) && is_file($meta['path'] ?? '')) {
            touch($meta['path']);
            touch("{$key}.json");

            return $meta;
        }

        $download = $downloader->downloadAudio($url, self::MAX_UPLOAD_MB * 1048576);
        $extension = pathinfo($download['path'], PATHINFO_EXTENSION) ?: 'bin';
        $path = "{$key}.{$extension}";
        if (! is_dir(dirname($path))) {
            mkdir(dirname($path), 0775, true);
        }
        rename($download['path'], $path);
        // yt-dlp names: "youtube-<title>-<11-char id>", "tiktok-<author>-<numeric id>".
        $name = (string) preg_replace(['/^(youtube|tiktok)-/', '/-([A-Za-z0-9_-]{11}|\d{6,})$/'], '', pathinfo($download['name'], PATHINFO_FILENAME));
        $meta = ['path' => $path, 'name' => $name, 'bytes' => $download['bytes']];
        file_put_contents("{$key}.json", json_encode($meta));

        return $meta;
    }
}
