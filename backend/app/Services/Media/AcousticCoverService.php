<?php

namespace App\Services\Media;

use App\Exceptions\VideoProcessingException;
use App\Services\Rendering\ProcessRunner;
use Illuminate\Support\Str;

/**
 * Turns a song (audio or video file) into a softer, acoustic-style version with FFmpeg:
 * slowed down (pitch drops with it), warmer EQ, gentle compression and reverb.
 * It changes the original recording; it does not play new instruments.
 */
class AcousticCoverService
{
    /** Longest part of a song that is processed, in seconds. */
    public const MAX_SECONDS = 900;

    /**
     * @var array<string, array{label: string, speed: float, reverb: int, lowpass: int, bass_cut: float}>
     */
    public const PRESETS = [
        'soft_acoustic' => ['label' => 'Soft acoustic', 'speed' => 0.95, 'reverb' => 35, 'lowpass' => 11000, 'bass_cut' => 4.0],
        'slowed_reverb' => ['label' => 'Slowed + reverb', 'speed' => 0.85, 'reverb' => 70, 'lowpass' => 9500, 'bass_cut' => 0.0],
    ];

    public function __construct(private ProcessRunner $runner) {}

    /**
     * @param  float|null  $speed  0.7–1.0, overrides the preset's speed
     * @param  int|null  $reverb  0–100, overrides the preset's reverb
     * @return string path of the MP3 written (the caller deletes it)
     */
    public function render(string $inputPath, string $preset, ?float $speed = null, ?int $reverb = null): string
    {
        $output = storage_path('app/tmp/acoustic-'.Str::random(16).'.mp3');
        if (! is_dir(dirname($output))) {
            mkdir(dirname($output), 0775, true);
        }

        $command = [
            (string) config('captions.ffmpeg_binary'), '-hide_banner', '-nostdin', '-y',
            '-t', (string) self::MAX_SECONDS, '-i', $inputPath,
            '-vn', '-map', '0:a:0', '-ac', '2',
            '-af', $this->filter($preset, $speed, $reverb),
            '-c:a', 'libmp3lame', '-b:a', '192k',
            $output,
        ];
        $result = $this->runner->run($command, timeout: 600);

        if ($result['exitCode'] !== 0 || ! is_file($output) || filesize($output) === 0) {
            @unlink($output);
            throw new VideoProcessingException(
                'This file could not be turned into an acoustic version. Try another audio or video file.',
                ['stderr' => Str::limit($result['stderr'], 2000), 'preset' => $preset],
            );
        }

        return $output;
    }

    /** The FFmpeg audio filter chain for a preset, with optional speed and reverb overrides. */
    public function filter(string $preset, ?float $speed = null, ?int $reverb = null): string
    {
        $settings = self::PRESETS[$preset] ?? self::PRESETS['soft_acoustic'];
        $speed = max(0.7, min(1.0, $speed ?? $settings['speed']));
        $wet = max(0, min(100, $reverb ?? $settings['reverb'])) / 100;
        $rate = 44100;

        $filters = [
            "aresample={$rate}",
            // Slowed: play the samples slower, so tempo and pitch drop together.
            'asetrate='.(int) round($rate * $speed),
            "aresample={$rate}",
            'highpass=f=45',
            "lowpass=f={$settings['lowpass']}",
            // Warmer body, softer harsh highs (cymbals, sibilance).
            'equalizer=f=250:t=q:w=1:g=2',
            'equalizer=f=3500:t=q:w=1.2:g=-4',
        ];
        if ($settings['bass_cut'] > 0) {
            $filters[] = 'bass=g=-'.$this->number($settings['bass_cut']).':f=90';
        }
        $filters[] = 'acompressor=threshold=-18dB:ratio=2.5:attack=20:release=250';
        if ($wet > 0) {
            $decays = implode('|', array_map(fn (float $d) => $this->number($d * $wet), [0.5, 0.38, 0.27, 0.18]));
            $filters[] = "aecho=0.85:0.9:45|90|140|200:{$decays}";
        }
        $filters[] = 'loudnorm=I=-14:TP=-1.5:LRA=11';
        $filters[] = "aresample={$rate}";
        $filters[] = 'afade=t=in:d=0.5';

        return implode(',', $filters);
    }

    private function number(float $value): string
    {
        return rtrim(rtrim(number_format(max($value, 0.01), 2, '.', ''), '0'), '.');
    }
}
