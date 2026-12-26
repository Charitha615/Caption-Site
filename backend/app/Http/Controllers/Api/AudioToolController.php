<?php

namespace App\Http\Controllers\Api;

use App\Exceptions\UserFacingException;
use App\Http\Controllers\Controller;
use App\Http\Resources\ProjectResource;
use App\Models\Project;
use App\Models\User;
use App\Services\Media\AcousticCoverService;
use App\Services\Media\LinkDownloader;
use App\Services\Media\ProjectSoundService;
use App\Services\Usage\UsageService;
use App\Support\AppLog;
use Illuminate\Contracts\Cache\LockTimeoutException;
use Illuminate\Foundation\Auth\Access\AuthorizesRequests;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Validation\Rule;
use Symfony\Component\HttpFoundation\BinaryFileResponse;

/**
 * Audio tools: an edited version of a song or recording (soft acoustic, slowed + reverb, sped up, lo-fi, 8D, bass boost,
 * clean / podcast voice, phone) from an uploaded file or a YouTube, TikTok or direct link, sent back as an MP3.
 *
 * The app sends files in small chunks first (upload), then refers to them by `upload_id`, so web server body limits don't
 * matter and a preview followed by the full version sends the song once.
 *
 * A song can also be a caption project's video (project_id); saveToProject gives that video its new sound. Background music is
 * uploaded the same way as a song and named by music_upload_id.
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
    use AuthorizesRequests;

    public function __construct(
        private AcousticCoverService $covers,
        private LinkDownloader $downloader,
        private ProjectSoundService $sounds,
        private UsageService $usage,
    ) {}

    /** Largest song file accepted, in MB. */
    private const MAX_UPLOAD_MB = 200;

    /** Largest chunk accepted, in bytes (the app sends 5 MB ones). */
    private const MAX_CHUNK_BYTES = 8 * 1048576;

    /** File types accepted, checked from the file's bytes. */
    private const MIME_TYPES = [
        'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/x-hx-aac-adts',
        'audio/ogg', 'audio/flac', 'audio/x-flac', 'audio/webm', 'video/mp4', 'video/quicktime', 'video/webm', 'video/x-matroska',
    ];

    private const WRONG_TYPE = 'Choose an audio file (MP3, WAV, M4A…) or a video file (MP4, MOV, WebM).';

    /**
     * One chunk of a song (raw body), appended at `offset`. The last one completes the upload. Sending a chunk again
     * after a lost reply is safe. The tmp pruner removes uploads that are no longer used.
     */
    public function upload(Request $request, string $upload): JsonResponse
    {
        $max = self::MAX_UPLOAD_MB * 1048576;
        $validated = $request->validate([
            'offset' => ['required', 'integer', 'min:0', 'lt:size'],
            'size' => ['required', 'integer', 'min:1', "max:{$max}"],
            'name' => ['required', 'string', 'max:255'],
        ], ['size.max' => 'Files up to '.self::MAX_UPLOAD_MB.' MB can be used.']);
        $offset = (int) $validated['offset'];
        $size = (int) $validated['size'];
        $chunk = $request->getContent();
        $length = strlen($chunk);
        if ($length === 0 || $length > self::MAX_CHUNK_BYTES || $offset + $length > $size) {
            throw new UserFacingException('Part of the upload was damaged. Please try again.');
        }

        $key = $this->uploadKey($request->user(), $upload);
        if (! is_dir(dirname($key))) {
            mkdir(dirname($key), 0775, true);
        }
        $complete = Cache::lock('audio-upload:'.basename($key), 30)->block(10, function () use ($key, $offset, $size, $chunk, $length, $validated) {
            if (is_file("{$key}.json")) {
                return true;
            }
            $part = "{$key}.part";
            clearstatcache(true, $part);
            if ($offset > (is_file($part) ? filesize($part) : 0)) {
                throw new UserFacingException('The upload was interrupted. Please try again.');
            }
            $handle = fopen($part, 'c');
            ftruncate($handle, $offset);
            fseek($handle, $offset);
            $written = fwrite($handle, $chunk);
            fclose($handle);
            if ($written !== $length) {
                throw new UserFacingException('The upload could not be saved. Please try again.');
            }
            if ($offset + $length < $size) {
                return false;
            }
            if (! in_array((new \finfo(FILEINFO_MIME_TYPE))->file($part), [...self::MIME_TYPES, 'application/octet-stream'], true)) {
                @unlink($part);
                throw new UserFacingException(self::WRONG_TYPE);
            }
            rename($part, "{$key}.bin");
            file_put_contents("{$key}.json", json_encode([
                'path' => "{$key}.bin",
                'name' => pathinfo(str_replace(['/', '\\'], '-', $validated['name']), PATHINFO_FILENAME),
                'bytes' => $size,
            ]));

            return true;
        });

        return response()->json(['data' => ['complete' => $complete]]);
    }

    public function acousticCover(Request $request): BinaryFileResponse|JsonResponse
    {
        $seconds = $request->boolean('preview') ? 600 : ($request->boolean('keep_video') ? 2100 : 1200);

        return $this->oneAtATime($request->user(), $seconds, fn () => $this->edit($request));
    }

    /** Gives a caption project's video a new sound. Its captions stay as they are. */
    public function saveToProject(Request $request, Project $project): JsonResponse
    {
        $this->authorize('update', $project);
        $validated = $request->validate($this->settingRules());

        $this->oneAtATime($request->user(), 2100, function () use ($request, $project, $validated) {
            $music = $this->music($request->user(), $validated);
            $options = $this->options($validated);
            if ($this->removesVocals($validated)) {
                $this->sounds->withOriginal($project, fn (string $path) => $this->ensureStereo($path));
            }
            $this->sounds->apply($project, $validated['preset'], $options, $music);
        });
        $this->usage->record($request->user(), 'acoustic_cover', 1, 'songs', $project, ['preset' => $validated['preset'], 'source' => 'project', 'video' => true, 'trimmed' => false]);

        return response()->json(['data' => ['project' => new ProjectResource($project->fresh())]]);
    }

    /** Puts a caption project's original sound back. */
    public function restoreProjectSound(Request $request, Project $project): JsonResponse
    {
        $this->authorize('update', $project);
        $this->oneAtATime($request->user(), 60, fn () => $this->sounds->restore($project));

        return response()->json(['data' => ['project' => new ProjectResource($project->fresh())]]);
    }

    /**
     * Edits run while the user waits, so each user gets one at a time: they share the web server with everyone else.
     *
     * @template T
     *
     * @param  callable(): T  $callback
     * @return T
     */
    private function oneAtATime(User $user, int $seconds, callable $callback): mixed
    {
        try {
            return Cache::lock('audio-tool:'.$user->id, $seconds)->block(10, $callback);
        } catch (LockTimeoutException) {
            throw new UserFacingException('Your last song is still being processed. Try again in a moment.', status: 429, errorCode: 'audio_tool_busy');
        }
    }

    /** @return array<string, array<int, mixed>> */
    private function settingRules(): array
    {
        return [
            'preset' => ['required', Rule::in(array_keys(AcousticCoverService::PRESETS))],
            'speed' => ['nullable', 'numeric', 'between:'.AcousticCoverService::MIN_SPEED.','.AcousticCoverService::MAX_SPEED],
            'keep_pitch' => ['nullable', 'boolean'],
            'pitch' => ['nullable', 'integer', 'between:-'.AcousticCoverService::MAX_PITCH.','.AcousticCoverService::MAX_PITCH],
            'reverb' => ['nullable', 'integer', 'between:0,100'],
            'noise' => ['nullable', 'integer', 'between:0,100'],
            'polish' => ['nullable', 'boolean'],
            'pan8d' => ['nullable', 'boolean'],
            'trim_silence' => ['nullable', 'boolean'],
            'remove_vocals' => ['nullable', 'boolean'],
            'bass' => ['nullable', 'integer', 'between:-'.AcousticCoverService::MAX_TONE.','.AcousticCoverService::MAX_TONE],
            'treble' => ['nullable', 'integer', 'between:-'.AcousticCoverService::MAX_TONE.','.AcousticCoverService::MAX_TONE],
            'fade_in' => ['nullable', 'numeric', 'between:0,'.AcousticCoverService::MAX_FADE],
            'fade_out' => ['nullable', 'numeric', 'between:0,'.AcousticCoverService::MAX_FADE],
            'music_upload_id' => ['nullable', 'uuid'],
            'music_volume' => ['nullable', 'integer', 'between:0,100'],
            'music_duck' => ['nullable', 'boolean'],
            'confirm_rights' => ['accepted'],
        ];
    }

    private function edit(Request $request): BinaryFileResponse|JsonResponse
    {
        $validated = $request->validate([
            'file' => ['required_without_all:url,upload_id,project_id', 'nullable', 'prohibits:url,upload_id,project_id', 'file', 'max:'.(self::MAX_UPLOAD_MB * 1024), 'mimetypes:'.implode(',', self::MIME_TYPES)],
            'upload_id' => ['nullable', 'uuid', 'prohibits:url,project_id'],
            'project_id' => ['nullable', 'uuid', 'prohibits:url'],
            'url' => ['required_without_all:file,upload_id,project_id', 'nullable', 'string', 'max:2000', 'url:http,https'],
            ...$this->settingRules(),
            'format' => ['nullable', Rule::in(array_keys(AcousticCoverService::FORMATS))],
            'preview' => ['nullable', 'boolean'],
            'preview_start' => ['nullable', 'numeric', 'min:0', 'max:'.AcousticCoverService::MAX_SECONDS],
            'peaks' => ['nullable', 'boolean'],
            'trim_start' => ['nullable', 'numeric', 'min:0', 'max:86400'],
            'trim_end' => ['nullable', 'numeric', 'gt:trim_start', 'max:86400'],
            'keep_video' => ['nullable', 'boolean'],
        ], [
            'file.mimetypes' => self::WRONG_TYPE,
            'file.required_without_all' => 'Choose a song file or paste a link.',
            'url.url' => 'Paste a full link, starting with https://',
            'file.max' => 'Files up to '.self::MAX_UPLOAD_MB.' MB can be used.',
            'confirm_rights.accepted' => 'Confirm that you own this song or have permission to use it.',
            'trim_end.gt' => 'The end of the trim must come after its start.',
        ]);
        $user = $request->user();

        if (isset($validated['project_id'])) {
            $project = Project::query()->where('uuid', $validated['project_id'])->firstOrFail();
            $this->authorize('view', $project);

            return $this->sounds->withOriginal($project, fn (string $path) => $this->produce($request, $validated, $path, $project->name, 'project'));
        }
        if ($file = $request->file('file')) {
            return $this->produce($request, $validated, $file->getRealPath(), pathinfo($file->getClientOriginalName(), PATHINFO_FILENAME), 'upload');
        }
        if (isset($validated['upload_id'])) {
            $song = $this->uploadedSong($user, $validated['upload_id']);

            return $this->produce($request, $validated, $song['path'], $song['name'], 'upload');
        }
        $song = $this->linkedSong($user, $validated['url'], $this->downloader);
        $source = LinkDownloader::isYouTube($validated['url']) ? 'youtube' : (string) parse_url($validated['url'], PHP_URL_HOST);

        return $this->produce($request, $validated, $song['path'], $song['name'], $source);
    }

    /**
     * The preview or finished file for a song on this server.
     *
     * @param  array<string, mixed>  $validated
     */
    private function produce(Request $request, array $validated, string $input, string $name, string $source): BinaryFileResponse|JsonResponse
    {
        $user = $request->user();
        $trimStart = isset($validated['trim_start']) ? (float) $validated['trim_start'] : null;
        $trimEnd = isset($validated['trim_end']) ? (float) $validated['trim_end'] : null;
        if ($trimEnd !== null && $trimEnd - ($trimStart ?? 0) < 1) {
            throw new UserFacingException('Keep at least one second of the song.');
        }
        $options = $this->options($validated);
        $music = $this->music($user, $validated);
        if ($this->removesVocals($validated)) {
            $this->ensureStereo($input);
        }

        if ($request->boolean('preview')) {
            return $this->preview($this->covers, $input, $validated, $options, $user, $source, $trimStart, $trimEnd, $music);
        }

        $keepVideo = $request->boolean('keep_video');
        if ($keepVideo && ! $this->covers->hasVideo($input)) {
            throw new UserFacingException('This song has no video to keep (YouTube links give audio only). Turn off “Keep video” to get the sound only.');
        }
        $window = null;
        $fadeOut = false;
        if ($trimStart !== null || $trimEnd !== null) {
            $start = $trimStart ?? 0.0;
            $length = min((float) AcousticCoverService::MAX_SECONDS, ($trimEnd ?? $start + AcousticCoverService::MAX_SECONDS) - $start);
            $window = ['start' => $start, 'length' => $length];
            $fadeOut = $trimEnd !== null;
        }

        $format = $validated['format'] ?? 'mp3';
        $path = $this->covers->render($input, $validated['preset'], $options, $window, $fadeOut, $keepVideo, music: $music, format: $format);

        $this->usage->record($user, 'acoustic_cover', 1, 'songs', metadata: ['preset' => $validated['preset'], 'source' => $source, 'video' => $keepVideo, 'trimmed' => $window !== null]);
        AppLog::info('audio.acoustic_cover', ['user' => $user->id, 'preset' => $validated['preset'], 'source' => $source, 'video' => $keepVideo, 'music' => $music !== null]);

        // Project names can hold characters a file name can't.
        $name = trim(str_replace(['/', '\\', '%'], '-', $name)) ?: 'song';
        $suffix = AcousticCoverService::PRESETS[$validated['preset']]['suffix'];
        [$extension, $mime] = $keepVideo ? ['mp4', 'video/mp4'] : [$format, AcousticCoverService::FORMATS[$format][0]];

        return response()
            ->download($path, "{$name} ({$suffix}).{$extension}", ['Content-Type' => $mime, 'Cache-Control' => 'no-store'])
            ->deleteFileAfterSend();
    }

    /**
     * The sound settings that were sent, with their types.
     *
     * @param  array<string, mixed>  $validated
     * @return array<string, float|int|bool>
     */
    private function options(array $validated): array
    {
        $types = [
            'speed' => 'float', 'pitch' => 'int', 'reverb' => 'int', 'noise' => 'int', 'bass' => 'int', 'treble' => 'int', 'fade_in' => 'float', 'fade_out' => 'float',
            'keep_pitch' => 'bool', 'polish' => 'bool', 'pan8d' => 'bool', 'trim_silence' => 'bool', 'remove_vocals' => 'bool',
        ];
        $options = [];
        foreach ($types as $key => $type) {
            if (isset($validated[$key])) {
                $options[$key] = match ($type) {
                    'float' => (float) $validated[$key],
                    'int' => (int) $validated[$key],
                    'bool' => filter_var($validated[$key], FILTER_VALIDATE_BOOLEAN),
                };
            }
        }

        return $options;
    }

    /**
     * @param  array<string, mixed>  $validated
     * @return array{path: string, volume: int, duck: bool}|null
     */
    private function music(User $user, array $validated): ?array
    {
        if (! isset($validated['music_upload_id'])) {
            return null;
        }

        return [
            'path' => $this->uploadedSong($user, $validated['music_upload_id'])['path'],
            'volume' => (int) ($validated['music_volume'] ?? 35),
            'duck' => filter_var($validated['music_duck'] ?? true, FILTER_VALIDATE_BOOLEAN),
        ];
    }

    /** @param  array<string, mixed>  $validated */
    private function removesVocals(array $validated): bool
    {
        return filter_var($validated['remove_vocals'] ?? AcousticCoverService::PRESETS[$validated['preset']]['remove_vocals'], FILTER_VALIDATE_BOOLEAN);
    }

    private function ensureStereo(string $path): void
    {
        if (! $this->covers->hasStereoSound($path)) {
            throw new UserFacingException('Vocals can only be removed from a stereo song. This one has the same sound on both sides, so nothing would be left.');
        }
    }

    /** @return array{path: string, name: string, bytes: int} */
    private function uploadedSong(User $user, string $upload): array
    {
        return $this->storedSong($this->uploadKey($user, $upload))
            ?? throw new UserFacingException('This upload has expired. Please try again.', status: 410, errorCode: 'upload_expired');
    }

    /**
     * A clip of up to 30 seconds inside the trim, edited and original, as data URLs, and the song's waveform when asked
     * for (peaks). Not counted as a song.
     *
     * @param  array<string, mixed>  $validated
     * @param  array<string, mixed>  $options
     * @param  array{path: string, volume: int, duck: bool}|null  $music
     */
    private function preview(AcousticCoverService $covers, string $input, array $validated, array $options, User $user, string $source, ?float $trimStart, ?float $trimEnd, ?array $music): JsonResponse
    {
        $duration = $covers->duration($input);
        $start = AcousticCoverService::previewStart(isset($validated['preview_start']) ? (float) $validated['preview_start'] : null, $duration, $trimStart, $trimEnd);
        $end = min($trimEnd ?? INF, $duration > 0 ? $duration : INF, $start + AcousticCoverService::PREVIEW_SECONDS);
        $length = round(is_finite($end) ? max(1.0, $end - $start) : (float) AcousticCoverService::PREVIEW_SECONDS, 2);
        $window = ['start' => $start, 'length' => $length];

        $paths = [];
        try {
            $paths['edited'] = $covers->render($input, $validated['preset'], $options, $window, preview: true, music: $music);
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
        if ($meta = $this->storedSong($key)) {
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

    private function uploadKey(User $user, string $upload): string
    {
        return storage_path('app/tmp/audio-upload-'.hash('sha256', $user->id.'|'.strtolower($upload)));
    }

    /**
     * A song already on the server, kept for longer each time it is used.
     *
     * @return array{path: string, name: string, bytes: int}|null
     */
    private function storedSong(string $key): ?array
    {
        $meta = is_file("{$key}.json") ? json_decode((string) file_get_contents("{$key}.json"), true) : null;
        if (! is_array($meta) || ! is_file($meta['path'] ?? '')) {
            return null;
        }
        touch($meta['path']);
        touch("{$key}.json");

        return $meta;
    }
}
