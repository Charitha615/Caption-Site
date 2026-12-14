<?php

namespace Tests\Feature;

use App\Services\Media\AcousticCoverService;
use App\Services\Rendering\ProcessRunner;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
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
            ->assertJsonPath('message', 'This song has no video to keep (YouTube links give audio only). Turn off “Keep video” to get an MP3.');
        $this->assertSame([], $this->ffmpegCalls);
    }
}
