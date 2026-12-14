<?php

namespace App\Services\Media;

use App\Exceptions\VideoProcessingException;
use App\Services\Rendering\ProcessRunner;
use Illuminate\Support\Str;

/**
 * Audio editor presets with FFmpeg: a softer, acoustic-style version of a song (slowed down,
 * pitch drops with it, warmer EQ, gentle compression and reverb), or a clean voice (background
 * noise removed, voice EQ'd, de-essed and levelled). It changes the original recording; it does
 * not play new instruments.
 */
class AcousticCoverService
{
    /** Longest part of a song that is processed, in seconds. */
    public const MAX_SECONDS = 900;

    /**
     * noise: background-noise removal (0–100); polish: voice EQ (less mud, clearer presence, softer "s").
     *
     * @var array<string, array{label: string, suffix: string, speed: float, reverb: int, noise: int, polish: bool, lowpass: int, bass_cut: float}>
     */
    public const PRESETS = [
        'soft_acoustic' => ['label' => 'Soft acoustic', 'suffix' => 'acoustic', 'speed' => 0.95, 'reverb' => 35, 'noise' => 0, 'polish' => false, 'lowpass' => 11000, 'bass_cut' => 4.0],
        'slowed_reverb' => ['label' => 'Slowed + reverb', 'suffix' => 'slowed-reverb', 'speed' => 0.85, 'reverb' => 70, 'noise' => 0, 'polish' => false, 'lowpass' => 9500, 'bass_cut' => 0.0],
        'clean_voice' => ['label' => 'Clean voice', 'suffix' => 'clean-voice', 'speed' => 1.0, 'reverb' => 0, 'noise' => 60, 'polish' => true, 'lowpass' => 15000, 'bass_cut' => 0.0],
    ];

    public function __construct(private ProcessRunner $runner) {}

    /**
     * @param  array{speed?: float|null, reverb?: int|null, noise?: int|null, polish?: bool|null}  $options  overrides of the preset
     * @return string path of the MP3 written (the caller deletes it)
     */
    public function render(string $inputPath, string $preset, array $options = []): string
    {
        $output = storage_path('app/tmp/acoustic-'.Str::random(16).'.mp3');
        if (! is_dir(dirname($output))) {
            mkdir(dirname($output), 0775, true);
        }

        $command = [
            (string) config('captions.ffmpeg_binary'), '-hide_banner', '-nostdin', '-y',
            '-t', (string) self::MAX_SECONDS, '-i', $inputPath,
            '-vn', '-map', '0:a:0', '-ac', '2',
            '-af', $this->filter($preset, $options),
            '-c:a', 'libmp3lame', '-b:a', '192k',
            $output,
        ];
        $result = $this->runner->run($command, timeout: 600);

        if ($result['exitCode'] !== 0 || ! is_file($output) || filesize($output) === 0) {
            @unlink($output);
            throw new VideoProcessingException(
                'This file could not be processed. Try another audio or video file.',
                ['stderr' => Str::limit($result['stderr'], 2000), 'preset' => $preset],
            );
        }

        return $output;
    }

    /**
     * The FFmpeg audio filter chain for a preset, with optional overrides.
     *
     * @param  array{speed?: float|null, reverb?: int|null, noise?: int|null, polish?: bool|null}  $options
     */
    public function filter(string $preset, array $options = []): string
    {
        $settings = self::PRESETS[$preset] ?? self::PRESETS['soft_acoustic'];
        $speed = max(0.7, min(1.0, $options['speed'] ?? $settings['speed']));
        $wet = max(0, min(100, $options['reverb'] ?? $settings['reverb'])) / 100;
        $noise = max(0, min(100, $options['noise'] ?? $settings['noise']));
        $polish = $options['polish'] ?? $settings['polish'];
        $rate = 44100;

        $filters = ["aresample={$rate}"];
        if ($speed < 1.0) {
            // Slowed: play the samples slower, so tempo and pitch drop together.
            $filters[] = 'asetrate='.(int) round($rate * $speed);
            $filters[] = "aresample={$rate}";
        }
        // Rumble (traffic, fans, mic handling) sits below the voice; cut more of it when polishing.
        $filters[] = 'highpass=f='.($polish ? 80 : 45);
        if ($noise > 0) {
            // FFT denoiser that learns the noise as it goes: hiss, hum, fans, room tone. 4–24 dB less noise.
            $filters[] = 'afftdn=nr='.$this->number(4 + $noise * 0.2).':nf=-40:tn=1';
        }
        $filters[] = "lowpass=f={$settings['lowpass']}";
        if ($polish) {
            // Less boxy mud, clearer presence, a little air, then soften harsh "s" sounds.
            $filters[] = 'equalizer=f=300:t=q:w=1:g=-3';
            $filters[] = 'equalizer=f=3000:t=q:w=1:g=3';
            $filters[] = 'equalizer=f=10000:t=q:w=1:g=2';
            $filters[] = 'deesser=i=0.4';
        } else {
            // Warmer body, softer harsh highs (cymbals, sibilance).
            $filters[] = 'equalizer=f=250:t=q:w=1:g=2';
            $filters[] = 'equalizer=f=3500:t=q:w=1.2:g=-4';
        }
        if ($settings['bass_cut'] > 0) {
            $filters[] = 'bass=g=-'.$this->number($settings['bass_cut']).':f=90';
        }
        $filters[] = $polish
            ? 'acompressor=threshold=-20dB:ratio=3:attack=10:release=150:makeup=2'
            : 'acompressor=threshold=-18dB:ratio=2.5:attack=20:release=250';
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
