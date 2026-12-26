<?php

namespace Tests\Feature;

use App\Models\MediaFile;
use App\Models\Project;
use App\Models\User;
use App\Services\Media\AcousticCoverService;
use App\Services\Rendering\ProcessRunner;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/** Acoustic covers: admins only while in development, then Pro and Unlimited. */
class AcousticCoverTest extends TestCase
{
    use RefreshDatabase;

    /** @var list<list<string>> */
    private array $ffmpegCalls = [];

    private bool $ffmpegFails = false;

    /** @var list<list<string>> */
    private array $ytDlpCalls = [];

    private bool $ytDlpFails = false;

    private string $probedDuration = '200.5';

    private string $sideVolume = '-24.0';

    /** @var list<array<string, mixed>> */
    private array $videoStreams = [];

    protected function setUp(): void
    {
        parent::setUp();
        $test = $this;
        $this->app->instance(ProcessRunner::class, new class($test) extends ProcessRunner
        {
            public function __construct(private AcousticCoverTest $test) {}

            public function run(array $command, ?callable $onStdout = null, ?callable $shouldStop = null, ?float $timeout = null): array
            {
                return $this->test->fakeFfmpeg($command);
            }
        });
    }

    /**
     * @param  list<string>  $command
     * @return array{exitCode: int, stdout: string, stderr: string, stopped: bool}
     */
    public function fakeFfmpeg(array $command): array
    {
        if ($command[0] === config('captions.ytdlp_binary')) {
            $this->ytDlpCalls[] = $command;
            if ($this->ytDlpFails) {
                return ['exitCode' => 1, 'stdout' => '', 'stderr' => 'ERROR: Video unavailable', 'stopped' => false];
            }
            $template = $command[array_search('-o', $command, true) + 1];
            $path = str_replace(['%(title).80s', '%(id)s', '%(ext)s'], ['My_Song', 'dQw4w9WgXcQ', 'm4a'], $template);
            file_put_contents($path, "\x00\x00\x00\x20ftypM4A \x00\x00\x00\x00M4A mp42isom".str_repeat("\x00", 64));

            return ['exitCode' => 0, 'stdout' => $path, 'stderr' => '', 'stopped' => false];
        }
        if ($command[0] === config('captions.ffprobe_binary')) {
            $stdout = in_array('-select_streams', $command, true)
                ? json_encode(['streams' => $this->videoStreams])
                : $this->probedDuration."\n";

            return ['exitCode' => 0, 'stdout' => $stdout, 'stderr' => '', 'stopped' => false];
        }
        if (in_array('null', $command, true)) {
            return ['exitCode' => 0, 'stdout' => '', 'stderr' => "[Parsed_volumedetect_2] mean_volume: {$this->sideVolume} dB", 'stopped' => false];
        }
        if (end($command) === '-') {
            // Waveform read: 2 kHz unsigned 8-bit samples on stdout. Quiet first half, loud second half.
            return ['exitCode' => 0, 'stdout' => str_repeat(chr(128), 6000).str_repeat(chr(0).chr(255), 3000), 'stderr' => '', 'stopped' => false];
        }
        $this->ffmpegCalls[] = $command;
        if ($this->ffmpegFails) {
            return ['exitCode' => 1, 'stdout' => '', 'stderr' => 'Invalid data found when processing input', 'stopped' => false];
        }
        file_put_contents(end($command), 'ID3mp3');

        return ['exitCode' => 0, 'stdout' => '', 'stderr' => '', 'stopped' => false];
    }

    /** @param array<string, string> $headers */
    private function cover(array $headers, array $data = []): TestResponse
    {
        return $this->withHeaders($headers)->post('/api/audio-tools/acoustic-cover', $data + [
            'file' => UploadedFile::fake()->create('My Song.mp3', 500, 'audio/mpeg'),
            'preset' => 'slowed_reverb',
            'confirm_rights' => '1',
        ], ['Accept' => 'application/json']);
    }

    public function test_admins_can_use_it_while_in_development(): void
    {
        config(['plans.released.acoustic_cover' => false]);
        [, $headers] = $this->userWithToken(['role' => 'admin']);

        $response = $this->cover($headers);

        $response->assertOk()->assertHeader('Content-Type', 'audio/mpeg');
        $this->assertStringContainsString('My Song (slowed-reverb).mp3', (string) $response->headers->get('Content-Disposition'));
        $this->assertContains('-vn', $this->ffmpegCalls[0]);
        $this->assertDatabaseHas('usage_records', ['action' => 'acoustic_cover']);
    }

    public function test_pro_users_wait_until_it_is_released(): void
    {
        config(['plans.released.acoustic_cover' => false]);
        [, $headers] = $this->userWithToken(['plan' => 'pro', 'plan_expires_at' => now()->addMonth()]);

        $this->cover($headers)->assertForbidden();
        $this->assertSame([], $this->ffmpegCalls);
        $this->withHeaders($headers)->getJson('/api/me')
            ->assertJsonPath('data.user.audio_tools', ['released' => false, 'available' => false]);
    }

    public function test_once_released_pro_can_use_it_and_free_cannot(): void
    {
        config(['plans.released.acoustic_cover' => true]);
        [, $pro] = $this->userWithToken(['plan' => 'pro', 'plan_expires_at' => now()->addMonth()]);
        [, $free] = $this->userWithToken();

        $this->cover($pro)->assertOk();
        $this->app['auth']->forgetGuards();
        $this->cover($free)->assertForbidden();
    }

    public function test_it_needs_a_rights_confirmation_and_a_known_preset(): void
    {
        [, $headers] = $this->userWithToken(['role' => 'admin']);

        $this->cover($headers, ['confirm_rights' => '0', 'preset' => 'rock'])
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['confirm_rights', 'preset']);
    }

    public function test_a_file_ffmpeg_cannot_read_gets_a_friendly_error(): void
    {
        $this->ffmpegFails = true;
        [, $headers] = $this->userWithToken(['role' => 'admin']);

        $this->cover($headers)->assertUnprocessable()
            ->assertJsonMissing(['stderr' => 'Invalid data found when processing input']);
    }

    public function test_filter_applies_speed_and_reverb(): void
    {
        $service = app(AcousticCoverService::class);

        $this->assertStringContainsString('asetrate=37485', $service->filter('slowed_reverb'));
        $this->assertStringContainsString('asetrate=35280', $service->filter('soft_acoustic', ['speed' => 0.8]));
        $this->assertStringNotContainsString('aecho', $service->filter('soft_acoustic', ['reverb' => 0]));
        $this->assertStringContainsString('asetrate=30870', $service->filter('soft_acoustic', ['speed' => 0.1]));
        $this->assertStringNotContainsString('afftdn', $service->filter('soft_acoustic'));
    }

    public function test_clean_voice_removes_noise_and_polishes_the_voice_without_slowing_it(): void
    {
        $service = app(AcousticCoverService::class);

        $clean = $service->filter('clean_voice');
        $this->assertStringContainsString('afftdn=nr=16:', $clean);
        $this->assertStringContainsString('deesser', $clean);
        $this->assertStringNotContainsString('asetrate', $clean);
        $this->assertStringNotContainsString('aecho', $clean);

        $acousticPolished = $service->filter('soft_acoustic', ['noise' => 100, 'polish' => true]);
        $this->assertStringContainsString('afftdn=nr=24:', $acousticPolished);
        $this->assertStringContainsString('deesser', $acousticPolished);
    }

    public function test_clean_voice_downloads_with_its_own_name(): void
    {
        [, $headers] = $this->userWithToken(['role' => 'admin']);

        $response = $this->cover($headers, ['preset' => 'clean_voice', 'noise' => '80', 'polish' => '1']);

        $response->assertOk();
        $this->assertStringContainsString('My Song (clean-voice).mp3', (string) $response->headers->get('Content-Disposition'));
        $this->assertStringContainsString('afftdn=nr=20:', $this->ffmpegCalls[0][array_search('-af', $this->ffmpegCalls[0], true) + 1]);
    }

    public function test_a_youtube_link_is_downloaded_as_audio_and_converted(): void
    {
        [, $headers] = $this->userWithToken(['role' => 'admin']);

        $response = $this->withHeaders($headers)->postJson('/api/audio-tools/acoustic-cover', [
            'url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            'preset' => 'soft_acoustic',
            'confirm_rights' => true,
        ]);

        $response->assertOk()->assertHeader('Content-Type', 'audio/mpeg');
        $this->assertStringContainsString('My_Song (acoustic).mp3', (string) $response->headers->get('Content-Disposition'));
        $this->assertSame('ba[ext=m4a]/ba/b', $this->ytDlpCalls[0][array_search('-f', $this->ytDlpCalls[0], true) + 1]);
        $this->assertSame(['--', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'], array_slice($this->ytDlpCalls[0], -2));
        $this->assertDatabaseHas('usage_records', ['action' => 'acoustic_cover']);

        // The same link again (e.g. full version after a preview) reuses the download.
        $this->withHeaders($headers)->postJson('/api/audio-tools/acoustic-cover', [
            'url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'preset' => 'lofi', 'confirm_rights' => true,
        ])->assertOk();
        $this->assertCount(1, $this->ytDlpCalls);
        $input = $this->ffmpegCalls[1][array_search('-i', $this->ffmpegCalls[1], true) + 1];
        $this->assertSame($this->ffmpegCalls[0][array_search('-i', $this->ffmpegCalls[0], true) + 1], $input);
        $this->assertStringContainsString('audio-link-', $input);
        @unlink($input);
    }

    public function test_a_youtube_link_that_cannot_be_read_gets_a_friendly_error(): void
    {
        $this->ytDlpFails = true;
        [, $headers] = $this->userWithToken(['role' => 'admin']);

        $this->withHeaders($headers)->postJson('/api/audio-tools/acoustic-cover', [
            'url' => 'https://youtu.be/dQw4w9WgXcQ', 'preset' => 'soft_acoustic', 'confirm_rights' => true,
        ])->assertUnprocessable()->assertJsonPath('message', 'We couldn’t get the audio from this YouTube link. Check that the video is public, or upload the file instead.');
        $this->assertSame([], $this->ffmpegCalls);
    }

    public function test_it_needs_a_file_or_a_link(): void
    {
        [, $headers] = $this->userWithToken(['role' => 'admin']);

        $this->withHeaders($headers)->postJson('/api/audio-tools/acoustic-cover', ['preset' => 'soft_acoustic', 'confirm_rights' => true])
            ->assertUnprocessable()->assertJsonValidationErrors(['file', 'url']);
    }

    public function test_a_preview_returns_an_edited_and_an_original_clip_without_counting_a_song(): void
    {
        [, $headers] = $this->userWithToken(['role' => 'admin']);

        $response = $this->cover($headers, ['preview' => '1']);

        $response->assertOk()
            ->assertJsonPath('data.start', 66.17)
            ->assertJsonPath('data.length', 30)
            ->assertJsonPath('data.peaks', null)
            ->assertJsonPath('data.duration', 200.5);
        $this->assertStringStartsWith('data:audio/mpeg;base64,', $response->json('data.edited'));
        $this->assertStringStartsWith('data:audio/mpeg;base64,', $response->json('data.original'));
        $this->assertCount(2, $this->ffmpegCalls);
        foreach ($this->ffmpegCalls as $call) {
            $this->assertSame(['-ss', '66.17', '-t', '30'], array_slice($call, 4, 4));
            $this->assertFileDoesNotExist(end($call));
        }
        $this->assertStringContainsString('aecho', $this->ffmpegCalls[0][array_search('-af', $this->ffmpegCalls[0], true) + 1]);
        $this->assertStringNotContainsString('aecho', $this->ffmpegCalls[1][array_search('-af', $this->ffmpegCalls[1], true) + 1]);
        $this->assertDatabaseMissing('usage_records', ['action' => 'acoustic_cover']);
    }

    public function test_a_preview_start_is_kept_inside_the_song(): void
    {
        $this->assertSame(170.5, AcousticCoverService::previewStart(500, 200.5));
        $this->assertSame(12.0, AcousticCoverService::previewStart(12, 200.5));
        $this->assertSame(0.0, AcousticCoverService::previewStart(null, 45));
        $this->assertSame(0.0, AcousticCoverService::previewStart(10, 20));
        $this->assertSame(0.0, AcousticCoverService::previewStart(null, 0));
    }

    public function test_pitch_can_change_without_the_tempo_and_tempo_without_the_pitch(): void
    {
        $service = app(AcousticCoverService::class);

        // Sped up, pitch follows: faster playback only.
        $spedUp = $service->filter('sped_up');
        $this->assertStringContainsString('asetrate=52920', $spedUp);
        $this->assertStringNotContainsString('atempo', $spedUp);

        // Keep pitch: tempo only.
        $keep = $service->filter('soft_acoustic', ['speed' => 0.8, 'keep_pitch' => true]);
        $this->assertStringNotContainsString('asetrate', $keep);
        $this->assertStringContainsString('atempo=0.8', $keep);

        // +12 would be an octave; +6 semitones at normal speed: rate up, tempo back down.
        $up = $service->filter('clean_voice', ['pitch' => 6]);
        $this->assertStringContainsString('asetrate=62367', $up);
        $this->assertStringContainsString('atempo=0.7071', $up);

        // Slowest speed with the highest pitch needs a tempo change below 0.5: split into steps.
        $steps = $service->filter('soft_acoustic', ['speed' => 0.7, 'keep_pitch' => true, 'pitch' => 6]);
        $this->assertStringContainsString('atempo=0.5,atempo=0.9899', $steps);
    }

    public function test_the_new_presets_have_their_own_sound_and_name(): void
    {
        $service = app(AcousticCoverService::class);

        $this->assertStringContainsString('apulsator', $service->filter('eight_d'));
        $this->assertStringNotContainsString('apulsator', $service->filter('soft_acoustic'));
        $this->assertStringContainsString('acrusher', $service->filter('lofi'));
        $this->assertStringContainsString('bass=g=9', $service->filter('bass_boost'));
        $this->assertStringContainsString('silenceremove', $service->filter('podcast'));
        $this->assertStringContainsString('highpass=f=300', $service->filter('phone'));
        $this->assertStringContainsString('lowpass=f=3400', $service->filter('phone'));

        [, $headers] = $this->userWithToken(['role' => 'admin']);
        $response = $this->cover($headers, ['preset' => 'eight_d', 'speed' => '1.3', 'pitch' => '-6', 'keep_pitch' => '1']);
        $response->assertOk();
        $this->assertStringContainsString('My Song (8d).mp3', (string) $response->headers->get('Content-Disposition'));

        $this->cover($headers, ['speed' => '1.5', 'pitch' => '7'])
            ->assertUnprocessable()->assertJsonValidationErrors(['speed', 'pitch']);
    }

    private function af(int $call): string
    {
        return $this->ffmpegCalls[$call][array_search('-af', $this->ffmpegCalls[$call], true) + 1];
    }

    public function test_a_trimmed_version_keeps_only_that_part_and_fades_out(): void
    {
        [, $headers] = $this->userWithToken(['role' => 'admin']);

        $this->cover($headers, ['trim_start' => '20', 'trim_end' => '80', 'speed' => '0.8'])->assertOk();

        $this->assertSame(['-ss', '20', '-t', '60'], array_slice($this->ffmpegCalls[0], 4, 4));
        // 60 s of song at 80% speed is 75 s long: the fade starts a second before.
        $this->assertStringEndsWith('afade=t=out:st=74:d=1', $this->af(0));
        $this->assertDatabaseHas('usage_records', ['action' => 'acoustic_cover']);

        $this->cover($headers, ['trim_start' => '30', 'trim_end' => '30.5'])
            ->assertUnprocessable()->assertJsonPath('message', 'Keep at least one second of the song.');
        $this->cover($headers, ['trim_start' => '30', 'trim_end' => '10'])
            ->assertUnprocessable()->assertJsonValidationErrors(['trim_end']);
    }

    public function test_a_preview_stays_inside_the_trim_and_can_bring_the_waveform(): void
    {
        [, $headers] = $this->userWithToken(['role' => 'admin']);

        $response = $this->cover($headers, ['preview' => '1', 'peaks' => '1', 'trim_start' => '100', 'trim_end' => '112']);

        $response->assertOk()->assertJsonPath('data.start', 100)->assertJsonPath('data.length', 12);
        $this->assertSame(['-ss', '100', '-t', '12'], array_slice($this->ffmpegCalls[0], 4, 4));
        $peaks = $response->json('data.peaks');
        $this->assertCount(AcousticCoverService::PEAK_BUCKETS, $peaks);
        $this->assertSame(0, $peaks[0]);
        $this->assertSame(100, end($peaks));
    }

    public function test_keep_video_returns_an_mp4_copying_or_retiming_the_picture(): void
    {
        $this->videoStreams = [['codec_type' => 'video', 'disposition' => ['attached_pic' => 0]]];
        [, $headers] = $this->userWithToken(['role' => 'admin']);

        // Same speed, whole song: the picture is copied.
        $response = $this->cover($headers, ['preset' => 'bass_boost', 'keep_video' => '1', 'trim_silence' => '1']);
        $response->assertOk()->assertHeader('Content-Type', 'video/mp4');
        $this->assertStringContainsString('My Song (bass-boost).mp4', (string) $response->headers->get('Content-Disposition'));
        $copy = $this->ffmpegCalls[0];
        $this->assertSame(['-map', '0:v:0', '-map', '0:a:0', '-c:v', 'copy'], array_slice($copy, array_search('-map', $copy, true), 6));
        $this->assertStringEndsWith('.mp4', end($copy));
        $this->assertStringNotContainsString('silenceremove', $this->af(0));

        // Slowed: the picture slows with the sound.
        $this->cover($headers, ['keep_video' => '1'])->assertOk();
        $this->assertContains('setpts=PTS/0.85', $this->ffmpegCalls[1]);
        $this->assertContains('libx264', $this->ffmpegCalls[1]);
    }

    public function test_keep_video_needs_a_video(): void
    {
        $this->videoStreams = [['codec_type' => 'video', 'disposition' => ['attached_pic' => 1]]];
        [, $headers] = $this->userWithToken(['role' => 'admin']);

        $this->cover($headers, ['keep_video' => '1'])->assertUnprocessable()
            ->assertJsonPath('message', 'This song has no video to keep (YouTube links give audio only). Turn off “Keep video” to get the sound only.');
        $this->assertSame([], $this->ffmpegCalls);
    }

    private const UPLOAD = '3f0c1f0e-8a43-4c1c-9a55-0d6a3b1f2c77';

    private function sendChunk(array $headers, string $body, int $offset, int $size): TestResponse
    {
        $query = http_build_query(['offset' => $offset, 'size' => $size, 'name' => 'My Song.mp3']);

        return $this->call('PUT', '/api/audio-tools/uploads/'.self::UPLOAD."?{$query}", [], [], [],
            $this->transformHeadersToServerVars($headers + ['Accept' => 'application/json', 'Content-Type' => 'application/octet-stream']), $body);
    }

    private function forgetUploads(): void
    {
        array_map('unlink', glob(storage_path('app/tmp/audio-upload-*')) ?: []);
    }

    public function test_a_song_sent_in_chunks_is_used_for_the_preview_and_the_full_version(): void
    {
        [$user, $headers] = $this->userWithToken(['plan' => 'pro', 'plan_expires_at' => now()->addMonth()]);
        $song = "ID3\x03\x00\x00\x00\x00\x00\x00".str_repeat("\xFF\xFB\x90\x00".str_repeat("\x00", 413), 6);
        $size = strlen($song);
        try {
            $this->sendChunk($headers, substr($song, 0, 1000), 0, $size)->assertOk()->assertJsonPath('data.complete', false);
            // The same chunk again (its reply was lost) does not damage the file.
            $this->sendChunk($headers, substr($song, 0, 1000), 0, $size)->assertOk();
            $this->sendChunk($headers, substr($song, 1000), 1000, $size)->assertOk()->assertJsonPath('data.complete', true);

            $stored = storage_path('app/tmp/audio-upload-'.hash('sha256', $user->id.'|'.self::UPLOAD).'.bin');
            $this->assertSame($song, file_get_contents($stored));

            $this->cover($headers, ['file' => null, 'upload_id' => self::UPLOAD, 'preview' => '1'])->assertOk();
            $response = $this->cover($headers, ['file' => null, 'upload_id' => self::UPLOAD])->assertOk();
            $this->assertStringContainsString('My Song (slowed-reverb).mp3', (string) $response->headers->get('Content-Disposition'));
            $this->assertContains($stored, end($this->ffmpegCalls));

            // Another user can't use it.
            $this->app['auth']->forgetGuards();
            [, $other] = $this->userWithToken(['role' => 'admin']);
            $this->cover($other, ['file' => null, 'upload_id' => self::UPLOAD])->assertStatus(410);
        } finally {
            $this->forgetUploads();
        }
    }

    public function test_chunked_uploads_refuse_gaps_big_files_wrong_types_and_free_users(): void
    {
        [, $headers] = $this->userWithToken(['role' => 'admin']);
        try {
            $this->sendChunk($headers, 'abc', 10, 20)->assertUnprocessable();
            $this->sendChunk($headers, 'abc', 0, 201 * 1048576)->assertUnprocessable();
            $this->sendChunk($headers, '<?php echo 1;', 0, 13)->assertUnprocessable();
            $this->app['auth']->forgetGuards();
            [, $free] = $this->userWithToken();
            $this->sendChunk($free, 'abc', 0, 3)->assertForbidden();
        } finally {
            $this->forgetUploads();
        }
    }

    public function test_it_is_released_by_default(): void
    {
        $this->assertTrue(config('plans.released.acoustic_cover'));
    }

    public function test_the_new_sound_settings_reach_ffmpeg(): void
    {
        [, $headers] = $this->userWithToken(['role' => 'admin']);

        $response = $this->cover($headers, ['preset' => 'none', 'bass' => '6', 'treble' => '-4', 'fade_in' => '0', 'fade_out' => '3', 'format' => 'wav']);

        $response->assertOk()->assertHeader('Content-Type', 'audio/wav');
        $this->assertStringContainsString('My Song (edited).wav', (string) $response->headers->get('Content-Disposition'));
        $call = implode(' ', $this->ffmpegCalls[0]);
        foreach (['bass=g=6:f=100', 'treble=g=-4:f=6000', 'afade=t=out:st=197.5:d=3', 'pcm_s16le'] as $part) {
            $this->assertStringContainsString($part, $call);
        }
        $this->assertStringNotContainsString('afade=t=in', $call);
    }

    public function test_vocals_are_only_removed_from_stereo_songs(): void
    {
        [, $headers] = $this->userWithToken(['role' => 'admin']);

        $this->cover($headers, ['preset' => 'karaoke'])->assertOk();
        $this->assertStringContainsString('c0=c0-c1', implode(' ', $this->ffmpegCalls[0]));

        $this->sideVolume = '-91.0';
        $this->cover($headers, ['preset' => 'karaoke'])->assertUnprocessable();
        $this->assertCount(1, $this->ffmpegCalls);
    }

    public function test_background_music_is_mixed_under_the_voice(): void
    {
        [$user, $headers] = $this->userWithToken(['role' => 'admin']);
        $music = "ID3\x03\x00\x00\x00\x00\x00\x00".str_repeat("\xFF\xFB\x90\x00".str_repeat("\x00", 413), 2);
        try {
            $this->sendChunk($headers, $music, 0, strlen($music))->assertOk();
            $this->cover($headers, ['preset' => 'podcast', 'music_upload_id' => self::UPLOAD, 'music_volume' => '40'])->assertOk();
            $call = implode(' ', $this->ffmpegCalls[0]);
            $this->assertStringContainsString('audio-upload-'.hash('sha256', $user->id.'|'.self::UPLOAD), $call);
            $this->assertStringContainsString('volume=0.4', $call);
            $this->assertStringContainsString('sidechaincompress', $call);
        } finally {
            $this->forgetUploads();
        }
    }

    /** @return array{0: Project, 1: MediaFile} */
    private function captionProject(User $user, array $attributes = []): array
    {
        Storage::fake('local');
        config(['captions.media_disk' => 'local']);
        $project = Project::factory()->create(['user_id' => $user->id, ...$attributes + ['name' => 'My vlog', 'status' => Project::STATUS_READY]]);
        Storage::disk('local')->put("media/{$project->uuid}/upload.mp4", 'original video');
        $media = $project->mediaFiles()->create([
            'file_path' => "media/{$project->uuid}/upload.mp4", 'file_name' => 'upload.mp4', 'original_name' => 'vlog.mp4',
            'disk' => 'local', 'mime_type' => 'video/mp4', 'file_size' => 14, 'metadata' => ['fps' => 30],
        ]);

        return [$project, $media];
    }

    private const SOUND = ['preset' => 'slowed_reverb', 'speed' => '0.8', 'trim_silence' => '1', 'confirm_rights' => '1'];

    public function test_a_caption_project_gets_a_new_sound_of_the_same_length_and_can_get_its_own_back(): void
    {
        [$user, $headers] = $this->userWithToken(['plan' => 'pro', 'plan_expires_at' => now()->addMonth()]);
        [$project, $media] = $this->captionProject($user);
        $disk = Storage::disk('local');

        $this->withHeaders($headers)->postJson("/api/projects/{$project->uuid}/sound", self::SOUND)
            ->assertOk()->assertJsonPath('data.project.sound_edited', true);

        $first = $media->fresh()->file_path;
        $this->assertNotSame($media->file_path, $first);
        $disk->assertExists([$first, $media->file_path]);
        $call = implode(' ', $this->ffmpegCalls[0]);
        // Captions stay in time: no speed change, nothing cut.
        $this->assertStringNotContainsString('asetrate', $call);
        $this->assertStringNotContainsString('atempo', $call);
        $this->assertStringNotContainsString('silenceremove', $call);
        $this->assertStringContainsString('-c:v copy', $call);

        // A second edit starts from the upload again and replaces the first.
        $this->withHeaders($headers)->postJson("/api/projects/{$project->uuid}/sound", ['preset' => 'clean_voice'] + self::SOUND)->assertOk();
        $this->assertContains($disk->path($media->file_path), $this->ffmpegCalls[1]);
        $disk->assertMissing($first);
        $second = $media->fresh()->file_path;

        $this->withHeaders($headers)->deleteJson("/api/projects/{$project->uuid}/sound")
            ->assertOk()->assertJsonPath('data.project.sound_edited', false);
        $restored = $media->fresh();
        $this->assertSame([$media->file_path, 14, ['fps' => 30]], [$restored->file_path, $restored->file_size, $restored->metadata]);
        $disk->assertExists($media->file_path);
        $disk->assertMissing($second);
    }

    public function test_deleting_a_project_with_an_edited_sound_removes_both_videos(): void
    {
        [$user, $headers] = $this->userWithToken(['plan' => 'pro', 'plan_expires_at' => now()->addMonth()]);
        [$project] = $this->captionProject($user);
        $this->withHeaders($headers)->postJson("/api/projects/{$project->uuid}/sound", self::SOUND)->assertOk();
        $this->assertCount(2, Storage::disk('local')->files("media/{$project->uuid}"));

        $this->withHeaders($headers)->deleteJson("/api/projects/{$project->uuid}")->assertSuccessful();
        $this->assertSame([], Storage::disk('local')->files("media/{$project->uuid}"));
    }

    public function test_a_project_sound_cannot_be_changed_by_others_while_busy_or_on_free(): void
    {
        [$user, $headers] = $this->userWithToken(['plan' => 'pro', 'plan_expires_at' => now()->addMonth()]);
        [$project, $media] = $this->captionProject($user, ['status' => Project::STATUS_TRANSCRIBING]);
        $url = "/api/projects/{$project->uuid}/sound";
        $this->withHeaders($headers)->postJson($url, self::SOUND)->assertStatus(409);

        $project->update(['status' => Project::STATUS_READY]);
        $this->app['auth']->forgetGuards();
        [, $other] = $this->userWithToken(['plan' => 'pro', 'plan_expires_at' => now()->addMonth()]);
        $this->withHeaders($other)->postJson($url, self::SOUND)->assertForbidden();
        $this->withHeaders($other)->deleteJson($url)->assertForbidden();
        $this->cover($other, ['file' => null, 'project_id' => $project->uuid])->assertForbidden();

        $this->app['auth']->forgetGuards();
        $user->forceFill(['plan_expires_at' => now()->subDay()])->save();
        $this->withHeaders($headers)->postJson($url, self::SOUND)->assertForbidden();
        $this->assertSame($media->file_path, $media->fresh()->file_path);
    }
}
