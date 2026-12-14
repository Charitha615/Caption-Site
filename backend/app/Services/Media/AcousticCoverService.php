<?php

namespace App\Services\Media;

use App\Exceptions\VideoProcessingException;
use App\Services\Rendering\ProcessRunner;
use Illuminate\Support\Str;

/**
 * Audio editor presets with FFmpeg: a softer, acoustic-style version of a song (slowed down,
 * pitch drops with it, warmer EQ, gentle compression and reverb), sped up / nightcore, lo-fi, 8D,
 * bass boost, or a clean voice (background noise removed, voice EQ'd, de-essed and levelled).
 * It changes the original recording; it does not play new instruments.
 *
 * Speed and pitch: by default the song is played faster or slower, so pitch follows speed (the
 * "slowed" sound). With keep_pitch the tempo changes alone. The pitch slider shifts by semitones
 * on top of either, without changing the tempo.
 */
class AcousticCoverService
{
    /** Longest part of a song that is processed, in seconds. */
    public const MAX_SECONDS = 900;

    /** Length of a preview clip of the original, in seconds. */
    public const PREVIEW_SECONDS = 30;

    public const MIN_SPEED = 0.7;

    public const MAX_SPEED = 1.3;

    /** Pitch shift range, in semitones either way. */
    public const MAX_PITCH = 6;

    private const RATE = 44100;

    /**
     * tone: the EQ character (acoustic, bright, lofi, bass, phone, voice); noise: background-noise removal (0–100);
     * polish: voice EQ (less mud, clearer presence, softer "s"); pan8d: sound circles the listener; trim_silence: shortens long pauses.
     *
     * @var array<string, array{label: string, suffix: string, tone: string, speed: float, keep_pitch: bool, pitch: int, reverb: int, noise: int, polish: bool, pan8d: bool, trim_silence: bool, lowpass: int, bass_cut: float}>
     */
    public const PRESETS = [
        'soft_acoustic' => ['label' => 'Soft acoustic', 'suffix' => 'acoustic', 'tone' => 'acoustic', 'speed' => 0.95, 'keep_pitch' => false, 'pitch' => 0, 'reverb' => 35, 'noise' => 0, 'polish' => false, 'pan8d' => false, 'trim_silence' => false, 'lowpass' => 11000, 'bass_cut' => 4.0],
        'slowed_reverb' => ['label' => 'Slowed + reverb', 'suffix' => 'slowed-reverb', 'tone' => 'acoustic', 'speed' => 0.85, 'keep_pitch' => false, 'pitch' => 0, 'reverb' => 70, 'noise' => 0, 'polish' => false, 'pan8d' => false, 'trim_silence' => false, 'lowpass' => 9500, 'bass_cut' => 0.0],
        'sped_up' => ['label' => 'Sped up', 'suffix' => 'sped-up', 'tone' => 'bright', 'speed' => 1.2, 'keep_pitch' => false, 'pitch' => 0, 'reverb' => 10, 'noise' => 0, 'polish' => false, 'pan8d' => false, 'trim_silence' => false, 'lowpass' => 16000, 'bass_cut' => 0.0],
        'lofi' => ['label' => 'Lo-fi', 'suffix' => 'lofi', 'tone' => 'lofi', 'speed' => 0.92, 'keep_pitch' => false, 'pitch' => 0, 'reverb' => 25, 'noise' => 0, 'polish' => false, 'pan8d' => false, 'trim_silence' => false, 'lowpass' => 5000, 'bass_cut' => 0.0],
        'eight_d' => ['label' => '8D audio', 'suffix' => '8d', 'tone' => 'bright', 'speed' => 1.0, 'keep_pitch' => false, 'pitch' => 0, 'reverb' => 40, 'noise' => 0, 'polish' => false, 'pan8d' => true, 'trim_silence' => false, 'lowpass' => 16000, 'bass_cut' => 0.0],
        'bass_boost' => ['label' => 'Bass boost', 'suffix' => 'bass-boost', 'tone' => 'bass', 'speed' => 1.0, 'keep_pitch' => false, 'pitch' => 0, 'reverb' => 0, 'noise' => 0, 'polish' => false, 'pan8d' => false, 'trim_silence' => false, 'lowpass' => 16000, 'bass_cut' => 0.0],
        'clean_voice' => ['label' => 'Clean voice', 'suffix' => 'clean-voice', 'tone' => 'voice', 'speed' => 1.0, 'keep_pitch' => false, 'pitch' => 0, 'reverb' => 0, 'noise' => 60, 'polish' => true, 'pan8d' => false, 'trim_silence' => false, 'lowpass' => 15000, 'bass_cut' => 0.0],
        'podcast' => ['label' => 'Podcast voice', 'suffix' => 'podcast', 'tone' => 'voice', 'speed' => 1.0, 'keep_pitch' => true, 'pitch' => 0, 'reverb' => 0, 'noise' => 50, 'polish' => true, 'pan8d' => false, 'trim_silence' => true, 'lowpass' => 15000, 'bass_cut' => 0.0],
        'phone' => ['label' => 'Phone / radio', 'suffix' => 'phone', 'tone' => 'phone', 'speed' => 1.0, 'keep_pitch' => false, 'pitch' => 0, 'reverb' => 0, 'noise' => 30, 'polish' => false, 'pan8d' => false, 'trim_silence' => false, 'lowpass' => 3400, 'bass_cut' => 0.0],
    ];

    public function __construct(private ProcessRunner $runner) {}

    /** Bars in a waveform overview. */
    public const PEAK_BUCKETS = 600;

    /**
     * @param  array<string, mixed>  $options  overrides of the preset (speed, keep_pitch, pitch, reverb, noise, polish, pan8d, trim_silence)
     * @param  array{start: float, length: float}|null  $window  only this part of the input (a preview or a trim)
     * @param  bool  $fadeOut  fade the last second (a trim that ends before the song does)
     * @param  bool  $keepVideo  write an MP4 with the input's video and the new sound (trim_silence is then off: it would break sync)
     * @return string path of the MP3 or MP4 written (the caller deletes it)
     */
    public function render(string $inputPath, string $preset, array $options = [], ?array $window = null, bool $fadeOut = false, bool $keepVideo = false, bool $preview = false): string
    {
        if ($keepVideo) {
            $options['trim_silence'] = false;
        }
        $filter = $this->filter($preset, $options);
        $speed = $this->speed($preset, $options);
        $trimsSilence = (bool) ($options['trim_silence'] ?? self::PRESETS[$preset]['trim_silence'] ?? false);
        if ($fadeOut && $window && ! $trimsSilence) {
            $outputLength = $window['length'] / $speed;
            $filter .= ',afade=t=out:st='.$this->number(max(0, $outputLength - 1), allowZero: true).':d=1';
        }

        return $this->encode($inputPath, $filter, $window, $preset, $keepVideo ? $speed : null, $preview);
    }

    /** The overall tempo change of a preset with its overrides (1 = unchanged). */
    public function speed(string $preset, array $options = []): float
    {
        $settings = self::PRESETS[$preset] ?? self::PRESETS['soft_acoustic'];

        return max(self::MIN_SPEED, min(self::MAX_SPEED, (float) ($options['speed'] ?? $settings['speed'])));
    }

    /** Whether the input has a real video stream (cover art in an MP3 doesn't count). */
    public function hasVideo(string $inputPath): bool
    {
        $result = $this->runner->run([
            (string) config('captions.ffprobe_binary'), '-v', 'error', '-select_streams', 'v',
            '-show_entries', 'stream=codec_type:stream_disposition=attached_pic', '-of', 'json',
            $inputPath,
        ], timeout: 60);
        $streams = json_decode($result['stdout'], true)['streams'] ?? [];

        foreach (is_array($streams) ? $streams : [] as $stream) {
            if (($stream['codec_type'] ?? '') === 'video' && (int) ($stream['disposition']['attached_pic'] ?? 0) === 0) {
                return true;
            }
        }

        return false;
    }

    /**
     * Waveform overview of the whole input: PEAK_BUCKETS loudness values from 0 to 100, from a 2 kHz mono copy
     * (enough to draw, cheap to read). Empty when the input can't be read.
     *
     * @return list<int>
     */
    public function peaks(string $inputPath): array
    {
        $result = $this->runner->run([
            (string) config('captions.ffmpeg_binary'), '-hide_banner', '-nostdin', '-v', 'error',
            '-t', (string) self::MAX_SECONDS, '-i', $inputPath,
            '-vn', '-map', '0:a:0', '-ac', '1', '-ar', '2000', '-f', 'u8', '-',
        ], timeout: 120);
        $samples = $result['stdout'];
        if ($result['exitCode'] !== 0 || $samples === '') {
            return [];
        }

        $size = max(1, (int) ceil(strlen($samples) / self::PEAK_BUCKETS));
        $peaks = [];
        foreach (str_split($samples, $size) as $chunk) {
            // Distinct byte values, sorted: the first and last are the bucket's lowest and highest sample.
            $values = count_chars($chunk, 3);
            $swing = max(ord($values[strlen($values) - 1]) - 128, 128 - ord($values[0]));
            $peaks[] = (int) round(min(128, max(0, $swing)) / 128 * 100);
        }

        return $peaks;
    }

    /** The untouched input for the same window, at the same loudness as the edited clip, for a fair before / after. */
    public function renderOriginal(string $inputPath, array $window): string
    {
        return $this->encode($inputPath, 'aresample='.self::RATE.',loudnorm=I=-14:TP=-1.5:LRA=11,aresample='.self::RATE, $window, 'original', preview: true);
    }

    /** Length of the input in seconds, or 0 when it can't be read. */
    public function duration(string $inputPath): float
    {
        $result = $this->runner->run([
            (string) config('captions.ffprobe_binary'), '-v', 'error',
            '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1',
            $inputPath,
        ], timeout: 60);

        return $result['exitCode'] === 0 ? max(0.0, (float) trim($result['stdout'])) : 0.0;
    }

    /**
     * Where a preview starts: the asked-for second; else the start of a trim; else about a third of the way
     * in (past most intros). Kept inside the trimmed part, so a full clip fits before its end.
     */
    public static function previewStart(?float $asked, float $duration, ?float $trimStart = null, ?float $trimEnd = null): float
    {
        $from = max(0.0, $trimStart ?? 0.0);
        $to = $trimEnd !== null && ($duration <= 0 || $trimEnd < $duration) ? $trimEnd : $duration;
        $latest = max($from, $to - self::PREVIEW_SECONDS);
        $start = $asked ?? ($trimStart !== null ? $from : ($duration > self::PREVIEW_SECONDS * 2 ? $duration * 0.33 : 0.0));

        return round(max($from, min($latest, $start)), 2);
    }

    /**
     * The FFmpeg audio filter chain for a preset, with optional overrides.
     *
     * @param  array<string, mixed>  $options
     */
    public function filter(string $preset, array $options = []): string
    {
        $s = self::PRESETS[$preset] ?? self::PRESETS['soft_acoustic'];
        $speed = $this->speed($preset, $options);
        $keepPitch = (bool) ($options['keep_pitch'] ?? $s['keep_pitch']);
        $pitch = max(-self::MAX_PITCH, min(self::MAX_PITCH, (int) ($options['pitch'] ?? $s['pitch'])));
        $wet = max(0, min(100, (int) ($options['reverb'] ?? $s['reverb']))) / 100;
        $noise = max(0, min(100, (int) ($options['noise'] ?? $s['noise'])));
        $polish = (bool) ($options['polish'] ?? $s['polish']);
        $pan8d = (bool) ($options['pan8d'] ?? $s['pan8d']);
        $trimSilence = (bool) ($options['trim_silence'] ?? $s['trim_silence']);
        $tone = $s['tone'];
        $rate = self::RATE;

        $filters = ["aresample={$rate}"];

        // Speed and pitch. Playing the samples at another rate moves tempo and pitch together;
        // atempo then corrects the tempo for whatever part of that change should be pitch only.
        $pitchRatio = 2 ** ($pitch / 12);
        $rateFactor = ($keepPitch ? 1.0 : $speed) * $pitchRatio;
        if (abs($rateFactor - 1) > 0.001) {
            $filters[] = 'asetrate='.(int) round($rate * $rateFactor);
            $filters[] = "aresample={$rate}";
        }
        array_push($filters, ...$this->atempo($speed / $rateFactor));

        // Rumble (traffic, fans, mic handling) sits below the voice; cut more of it when polishing.
        $filters[] = 'highpass=f='.match (true) {
            $tone === 'phone' => 300,
            $polish => 80,
            $tone === 'bass' => 25,
            default => 45,
        };
        if ($noise > 0) {
            // FFT denoiser that learns the noise as it goes: hiss, hum, fans, room tone. 4–24 dB less noise.
            $filters[] = 'afftdn=nr='.$this->number(4 + $noise * 0.2).':nf=-40:tn=1';
        }
        if ($trimSilence) {
            // Pauses longer than half a second become 0.3 s; quiet starts are cut.
            $filters[] = 'silenceremove=start_periods=1:start_threshold=-45dB:stop_periods=-1:stop_duration=0.5:stop_threshold=-45dB:stop_silence=0.3';
        }
        $filters[] = "lowpass=f={$s['lowpass']}";
        if ($polish) {
            // Less boxy mud, clearer presence, a little air, then soften harsh "s" sounds.
            $filters[] = 'equalizer=f=300:t=q:w=1:g=-3';
            $filters[] = 'equalizer=f=3000:t=q:w=1:g=3';
            $filters[] = 'equalizer=f=10000:t=q:w=1:g=2';
            $filters[] = 'deesser=i=0.4';
        }
        array_push($filters, ...match (true) {
            // Warmer body, softer harsh highs (cymbals, sibilance). Polish replaces it.
            $tone === 'acoustic' && ! $polish => ['equalizer=f=250:t=q:w=1:g=2', 'equalizer=f=3500:t=q:w=1.2:g=-4'],
            // Dull, warm and a little crunchy, like an old tape.
            $tone === 'lofi' => ['equalizer=f=200:t=q:w=1:g=3', 'equalizer=f=2500:t=q:w=1:g=-3', 'acrusher=bits=10:mode=log:aa=1:mix=0.25'],
            // Deep low end, kept from distorting by the limiter and compressor after it.
            $tone === 'bass' => ['bass=g=9:f=70:w=0.6', 'equalizer=f=250:t=q:w=1:g=-2'],
            // Narrow band with a pushed middle.
            $tone === 'phone' => ['equalizer=f=1500:t=q:w=1:g=5', 'acrusher=bits=12:mode=log:aa=1:mix=0.15'],
            // A touch of sparkle for sped-up and 8D.
            $tone === 'bright' => ['equalizer=f=8000:t=q:w=1:g=1.5'],
            default => [],
        });
        if ($s['bass_cut'] > 0) {
            $filters[] = 'bass=g=-'.$this->number($s['bass_cut']).':f=90';
        }
        $filters[] = match (true) {
            $polish => 'acompressor=threshold=-20dB:ratio=3:attack=10:release=150:makeup=2',
            $tone === 'phone' => 'acompressor=threshold=-24dB:ratio=5:attack=5:release=100:makeup=3',
            default => 'acompressor=threshold=-18dB:ratio=2.5:attack=20:release=250',
        };
        if ($wet > 0) {
            $decays = implode('|', array_map(fn (float $d) => $this->number($d * $wet), [0.5, 0.38, 0.27, 0.18]));
            $filters[] = "aecho=0.85:0.9:45|90|140|200:{$decays}";
        }
        if ($pan8d) {
            // Sound travels around the head, one circle about every 12 seconds (best on headphones).
            $filters[] = 'apulsator=hz=0.08:amount=0.85:mode=sine';
        }
        $filters[] = 'loudnorm=I=-14:TP=-1.5:LRA=11';
        $filters[] = "aresample={$rate}";
        $filters[] = 'afade=t=in:d=0.5';

        return implode(',', $filters);
    }

    /**
     * atempo steps for a tempo change, each kept inside 0.5–2 (the range every FFmpeg version accepts).
     *
     * @return list<string>
     */
    private function atempo(float $tempo): array
    {
        $steps = [];
        while ($tempo < 0.5) {
            $steps[] = 'atempo=0.5';
            $tempo /= 0.5;
        }
        while ($tempo > 2.0) {
            $steps[] = 'atempo=2';
            $tempo /= 2.0;
        }
        if (abs($tempo - 1) > 0.001) {
            $steps[] = 'atempo='.rtrim(rtrim(number_format($tempo, 4, '.', ''), '0'), '.');
        }

        return $steps;
    }

    /**
     * @param  array{start: float, length: float}|null  $window
     * @param  float|null  $videoSpeed  write an MP4 with the video retimed by this much; null for an MP3
     */
    private function encode(string $inputPath, string $filter, ?array $window, string $label, ?float $videoSpeed = null, bool $preview = false): string
    {
        $output = storage_path('app/tmp/acoustic-'.Str::random(16).($videoSpeed !== null ? '.mp4' : '.mp3'));
        if (! is_dir(dirname($output))) {
            mkdir(dirname($output), 0775, true);
        }

        $range = $window
            ? ['-ss', $this->number($window['start'], allowZero: true), '-t', $this->number($window['length'])]
            : ['-t', (string) self::MAX_SECONDS];
        if ($videoSpeed === null) {
            $streams = ['-vn', '-map', '0:a:0', '-ac', '2', '-af', $filter, '-c:a', 'libmp3lame', '-b:a', $preview ? '128k' : '192k'];
        } else {
            // The picture can be copied as it is unless it has to be retimed, or cut at an exact frame (stream copy cuts at keyframes).
            $video = abs($videoSpeed - 1) < 0.001 && $window === null
                ? ['-c:v', 'copy']
                : [...(abs($videoSpeed - 1) < 0.001 ? [] : ['-vf', 'setpts=PTS/'.rtrim(rtrim(number_format($videoSpeed, 4, '.', ''), '0'), '.')]),
                    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p'];
            $streams = ['-map', '0:v:0', '-map', '0:a:0', ...$video, '-ac', '2', '-af', $filter,
                '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart'];
        }
        $command = [
            (string) config('captions.ffmpeg_binary'), '-hide_banner', '-nostdin', '-y',
            ...$range, '-i', $inputPath,
            ...$streams,
            $output,
        ];
        $result = $this->runner->run($command, timeout: $preview ? 120 : ($videoSpeed !== null ? 1500 : 600));

        if ($result['exitCode'] !== 0 || ! is_file($output) || filesize($output) === 0) {
            @unlink($output);
            throw new VideoProcessingException(
                'This file could not be processed. Try another audio or video file.',
                ['stderr' => Str::limit($result['stderr'], 2000), 'preset' => $label],
            );
        }

        return $output;
    }

    private function number(float $value, bool $allowZero = false): string
    {
        return rtrim(rtrim(number_format($allowZero ? max($value, 0) : max($value, 0.01), 2, '.', ''), '0'), '.') ?: '0';
    }
}
