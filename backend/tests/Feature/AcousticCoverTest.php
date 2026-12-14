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
        $this->assertFileDoesNotExist($this->ffmpegCalls[0][array_search('-i', $this->ffmpegCalls[0], true) + 1]);
        $this->assertDatabaseHas('usage_records', ['action' => 'acoustic_cover']);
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
}
