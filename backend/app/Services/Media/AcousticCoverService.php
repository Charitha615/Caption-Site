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

    /** Bass and treble range, in dB either way. */
    public const MAX_TONE = 12;

    /** Longest fade in or out, in seconds. */
    public const MAX_FADE = 10;

    /** Download formats: file extension => [MIME type, FFmpeg encoder arguments]. */
    public const FORMATS = [
        'mp3' => ['audio/mpeg', ['-c:a', 'libmp3lame', '-b:a', '192k']],
        'wav' => ['audio/wav', ['-c:a', 'pcm_s16le']],
        'm4a' => ['audio/mp4', ['-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart']],
    ];

    private const RATE = 44100;

    /**
     * tone: the EQ character (acoustic, bright, lofi, bass, phone, voice); noise: background-noise removal (0–100);
     * remove_vocals: takes out what is in the middle of a stereo song, usually the lead voice; polish: voice EQ (less mud, clearer presence, softer "s"); pan8d: sound circles the listener; trim_silence: shortens long pauses.
     *
     * @var array<string, array{label: string, suffix: string, tone: string, speed: float, keep_pitch: bool, pitch: int, reverb: int, noise: int, polish: bool, pan8d: bool, trim_silence: bool, remove_vocals: bool, lowpass: int, bass_cut: float}>
     */
    public const PRESETS = [
        'soft_acoustic' => ['label' => 'Soft acoustic', 'suffix' => 'acoustic', 'tone' => 'acoustic', 'speed' => 0.95, 'keep_pitch' => false, 'pitch' => 0, 'reverb' => 35, 'noise' => 0, 'polish' => false, 'pan8d' => false, 'trim_silence' => false, 'remove_vocals' => false, 'lowpass' => 11000, 'bass_cut' => 4.0],
        'slowed_reverb' => ['label' => 'Slowed + reverb', 'suffix' => 'slowed-reverb', 'tone' => 'acoustic', 'speed' => 0.85, 'keep_pitch' => false, 'pitch' => 0, 'reverb' => 70, 'noise' => 0, 'polish' => false, 'pan8d' => false, 'trim_silence' => false, 'remove_vocals' => false, 'lowpass' => 9500, 'bass_cut' => 0.0],
        'sped_up' => ['label' => 'Sped up', 'suffix' => 'sped-up', 'tone' => 'bright', 'speed' => 1.2, 'keep_pitch' => false, 'pitch' => 0, 'reverb' => 10, 'noise' => 0, 'polish' => false, 'pan8d' => false, 'trim_silence' => false, 'remove_vocals' => false, 'lowpass' => 16000, 'bass_cut' => 0.0],
        'lofi' => ['label' => 'Lo-fi', 'suffix' => 'lofi', 'tone' => 'lofi', 'speed' => 0.92, 'keep_pitch' => false, 'pitch' => 0, 'reverb' => 25, 'noise' => 0, 'polish' => false, 'pan8d' => false, 'trim_silence' => false, 'remove_vocals' => false, 'lowpass' => 5000, 'bass_cut' => 0.0],
        'eight_d' => ['label' => '8D audio', 'suffix' => '8d', 'tone' => 'bright', 'speed' => 1.0, 'keep_pitch' => false, 'pitch' => 0, 'reverb' => 40, 'noise' => 0, 'polish' => false, 'pan8d' => true, 'trim_silence' => false, 'remove_vocals' => false, 'lowpass' => 16000, 'bass_cut' => 0.0],
        'bass_boost' => ['label' => 'Bass boost', 'suffix' => 'bass-boost', 'tone' => 'bass', 'speed' => 1.0, 'keep_pitch' => false, 'pitch' => 0, 'reverb' => 0, 'noise' => 0, 'polish' => false, 'pan8d' => false, 'trim_silence' => false, 'remove_vocals' => false, 'lowpass' => 16000, 'bass_cut' => 0.0],
        'clean_voice' => ['label' => 'Clean voice', 'suffix' => 'clean-voice', 'tone' => 'voice', 'speed' => 1.0, 'keep_pitch' => false, 'pitch' => 0, 'reverb' => 0, 'noise' => 60, 'polish' => true, 'pan8d' => false, 'trim_silence' => false, 'remove_vocals' => false, 'lowpass' => 15000, 'bass_cut' => 0.0],
        'podcast' => ['label' => 'Podcast voice', 'suffix' => 'podcast', 'tone' => 'voice', 'speed' => 1.0, 'keep_pitch' => true, 'pitch' => 0, 'reverb' => 0, 'noise' => 50, 'polish' => true, 'pan8d' => false, 'trim_silence' => true, 'remove_vocals' => false, 'lowpass' => 15000, 'bass_cut' => 0.0],
        'phone' => ['label' => 'Phone / radio', 'suffix' => 'phone', 'tone' => 'phone', 'speed' => 1.0, 'keep_pitch' => false, 'pitch' => 0, 'reverb' => 0, 'noise' => 30, 'polish' => false, 'pan8d' => false, 'trim_silence' => false, 'remove_vocals' => false, 'lowpass' => 3400, 'bass_cut' => 0.0],
        'karaoke' => ['label' => 'Karaoke', 'suffix' => 'karaoke', 'tone' => 'plain', 'speed' => 1.0, 'keep_pitch' => false, 'pitch' => 0, 'reverb' => 0, 'noise' => 0, 'polish' => false, 'pan8d' => false, 'trim_silence' => false, 'remove_vocals' => true, 'lowpass' => 18000, 'bass_cut' => 0.0],
        'deep_voice' => ['label' => 'Deep voice', 'suffix' => 'deep-voice', 'tone' => 'voice', 'speed' => 1.0, 'keep_pitch' => true, 'pitch' => -4, 'reverb' => 0, 'noise' => 30, 'polish' => true, 'pan8d' => false, 'trim_silence' => false, 'remove_vocals' => false, 'lowpass' => 15000, 'bass_cut' => 0.0],
        'chipmunk' => ['label' => 'Chipmunk', 'suffix' => 'chipmunk', 'tone' => 'voice', 'speed' => 1.0, 'keep_pitch' => true, 'pitch' => 6, 'reverb' => 0, 'noise' => 30, 'polish' => false, 'pan8d' => false, 'trim_silence' => false, 'remove_vocals' => false, 'lowpass' => 16000, 'bass_cut' => 0.0],
        'robot' => ['label' => 'Robot', 'suffix' => 'robot', 'tone' => 'robot', 'speed' => 1.0, 'keep_pitch' => false, 'pitch' => 0, 'reverb' => 0, 'noise' => 40, 'polish' => false, 'pan8d' => false, 'trim_silence' => false, 'remove_vocals' => false, 'lowpass' => 12000, 'bass_cut' => 0.0],
        'none' => ['label' => 'Original sound', 'suffix' => 'edited', 'tone' => 'none', 'speed' => 1.0, 'keep_pitch' => false, 'pitch' => 0, 'reverb' => 0, 'noise' => 0, 'polish' => false, 'pan8d' => false, 'trim_silence' => false, 'remove_vocals' => false, 'lowpass' => 20000, 'bass_cut' => 0.0],
    ];

    public function __construct(private ProcessRunner $runner) {}

    /** Bars in a waveform overview. */
    public const PEAK_BUCKETS = 600;

    /**
     * @param  array<string, mixed>  $options  overrides of the preset (speed, keep_pitch, pitch, reverb, noise, polish, pan8d, trim_silence, remove_vocals), plus bass, treble (dB), fade_in and fade_out (seconds)
     * @param  array{start: float, length: float}|null  $window  only this part of the input (a preview or a trim)
     * @param  bool  $fadeOut  fade the last second (a trim that ends before the song does)
     * @param  bool  $keepVideo  write an MP4 with the input's video and the new sound (trim_silence is then off: it would break sync)
     * @param  array{path: string, volume: int, duck: bool}|null  $music  background music, repeated to the length of the sound; duck lowers it while someone speaks
     * @param  string  $format  a key of FORMATS (without keepVideo)
     * @return string path of the file written (the caller deletes it)
     */
    public function render(string $inputPath, string $preset, array $options = [], ?array $window = null, bool $fadeOut = false, bool $keepVideo = false, bool $preview = false, ?array $music = null, string $format = 'mp3'): string
    {
        if ($keepVideo) {
            $options['trim_silence'] = false;
        }
        $filter = $this->filter($preset, $options);
        $speed = $this->speed($preset, $options);
        $trimsSilence = (bool) ($options['trim_silence'] ?? self::PRESETS[$preset]['trim_silence'] ?? false);
        if ($music) {
            $filter = $this->withMusic($filter, $music);
        }
        $fadeSeconds = $preview ? 0.0 : max(0.0, min((float) self::MAX_FADE, (float) ($options['fade_out'] ?? ($fadeOut ? 1 : 0))));
        // With pauses cut out the length isn't known beforehand, so there is no place to start a fade.
        if ($fadeSeconds > 0 && ! $trimsSilence) {
            $length = $window['length'] ?? (float) self::MAX_SECONDS;
            $duration = $this->duration($inputPath);
            if ($duration > 0) {
                $length = min($length, $duration - ($window['start'] ?? 0));
            }
            $filter .= ',afade=t=out:st='.$this->number($length / $speed - $fadeSeconds, allowZero: true).':d='.$this->number($fadeSeconds);
        }

        return $this->encode($inputPath, $filter, $window, $preset, $keepVideo ? $speed : null, $preview, $music['path'] ?? null, $format);
    }

    /**
     * The edited sound with music under it. The music keeps to the background volume and, when ducking,
     * drops further while the main sound is speaking.
     *
     * @param  array{path: string, volume: int, duck: bool}  $music
     */
    private function withMusic(string $filter, array $music): string
    {
        $rate = self::RATE;
        $volume = $this->number(max(0, min(100, $music['volume'])) / 100, allowZero: true);
        $bed = "[1:a:0]aresample={$rate},aformat=channel_layouts=stereo,loudnorm=I=-16:TP=-1.5:LRA=11,aresample={$rate},volume={$volume}";
        $mix = 'amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.89:level=0';
        $main = "[0:a:0]{$filter},aformat=channel_layouts=stereo";

        return $music['duck']
            ? "{$main},asplit=2[main][key];{$bed}[bed];[bed][key]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=500[ducked];[main][ducked]{$mix}"
            : "{$main}[main];{$bed}[bed];[main][bed]{$mix}";
    }

    /**
     * Whether left and right differ enough for remove_vocals to leave any music. Mono recordings (and stereo
     * files with the same sound on both sides) would come out silent.
     */
    public function hasStereoSound(string $inputPath): bool
    {
        $result = $this->runner->run([
            (string) config('captions.ffmpeg_binary'), '-hide_banner', '-nostdin',
            '-t', '120', '-i', $inputPath,
            '-vn', '-map', '0:a:0', '-af', 'aformat=channel_layouts=stereo,pan=mono|c0=0.5*c0-0.5*c1,volumedetect', '-f', 'null', '-',
        ], timeout: 60);

        return preg_match('/mean_volume:\s*(-?[\d.]+) dB/', $result['stderr'], $match) === 1 && (float) $match[1] > -55;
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

        $seconds = $result['exitCode'] === 0 ? max(0.0, (float) trim($result['stdout'])) : 0.0;
        if ($seconds > 0) {
            return $seconds;
        }

        // Recordings made in a browser don't store their length: play the sound through and see where it ends.
        $result = $this->runner->run([
            (string) config('captions.ffmpeg_binary'), '-hide_banner', '-nostdin', '-i', $inputPath, '-vn', '-map', '0:a:0', '-f', 'null', '-',
        ], timeout: 60);

        return preg_match_all('/time=(\d+):(\d+):([\d.]+)/', $result['stderr'], $times, PREG_SET_ORDER) > 0
            ? (int) end($times)[1] * 3600 + (int) end($times)[2] * 60 + (float) end($times)[3]
            : 0.0;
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
        $removeVocals = (bool) ($options['remove_vocals'] ?? $s['remove_vocals']);
        $bass = $this->gain($options['bass'] ?? 0);
        $treble = $this->gain($options['treble'] ?? 0);
        $fadeIn = max(0.0, min((float) self::MAX_FADE, (float) ($options['fade_in'] ?? 0.5)));
        $tone = $s['tone'];
        $rate = self::RATE;

        $filters = ["aresample={$rate}"];

        if ($removeVocals) {
            // The lead voice is usually the same left and right, so subtracting the sides removes it. Low notes
            // (bass, kick) sit in the middle too and are kept.
            $filters[] = 'aformat=channel_layouts=stereo,asplit=2[low][side];[low]lowpass=f=140[bass];'
                .'[side]pan=stereo|c0=c0-c1|c1=c0-c1,highpass=f=140[rest];[bass][rest]amix=inputs=2:normalize=0';
        }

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
            in_array($tone, ['bass', 'plain', 'none'], true) => 25,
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
            // Every frequency starts at the same phase: a flat, buzzing machine voice.
            $tone === 'robot' => ["afftfilt=real='hypot(re,im)*sin(0)':imag='hypot(re,im)*cos(0)':win_size=512:overlap=0.75"],
            // A touch of sparkle for sped-up and 8D.
            $tone === 'bright' => ['equalizer=f=8000:t=q:w=1:g=1.5'],
            default => [],
        });
        if ($s['bass_cut'] > 0) {
            $filters[] = 'bass=g=-'.$this->number($s['bass_cut']).':f=90';
        }
        if ($bass !== null) {
            $filters[] = "bass=g={$bass}:f=100";
        }
        if ($treble !== null) {
            $filters[] = "treble=g={$treble}:f=6000";
        }
        array_push($filters, ...$tone === 'none' && ! $polish ? [] : [match (true) {
            $polish => 'acompressor=threshold=-20dB:ratio=3:attack=10:release=150:makeup=2',
            $tone === 'phone' => 'acompressor=threshold=-24dB:ratio=5:attack=5:release=100:makeup=3',
            default => 'acompressor=threshold=-18dB:ratio=2.5:attack=20:release=250',
        }]);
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
        if ($fadeIn > 0) {
            $filters[] = 'afade=t=in:d='.$this->number($fadeIn);
        }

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
    private function encode(string $inputPath, string $filter, ?array $window, string $label, ?float $videoSpeed = null, bool $preview = false, ?string $musicPath = null, string $format = 'mp3'): string
    {
        $output = storage_path('app/tmp/acoustic-'.Str::random(16).'.'.($videoSpeed !== null ? 'mp4' : $format));
        if (! is_dir(dirname($output))) {
            mkdir(dirname($output), 0775, true);
        }

        $range = $window
            ? ['-ss', $this->number($window['start'], allowZero: true), '-t', $this->number($window['length'])]
            : ['-t', (string) self::MAX_SECONDS];
        // Music is a second input, so the two are mixed in a filter graph. It repeats, up to the longest possible result.
        $music = $musicPath !== null ? ['-stream_loop', '-1', '-t', (string) (int) ceil(self::MAX_SECONDS / self::MIN_SPEED), '-i', $musicPath] : [];
        $sound = $musicPath !== null ? ['-filter_complex', $filter.'[out]', '-map', '[out]'] : ['-map', '0:a:0', '-af', $filter];
        $copiesVideo = $videoSpeed !== null && abs($videoSpeed - 1) < 0.001 && $window === null;
        if ($videoSpeed === null) {
            $streams = ['-vn', ...$sound, '-ac', '2', ...($preview ? ['-c:a', 'libmp3lame', '-b:a', '128k'] : self::FORMATS[$format][1])];
        } else {
            // The picture can be copied as it is unless it has to be retimed, or cut at an exact frame (stream copy cuts at keyframes).
            $video = $copiesVideo
                ? ['-c:v', 'copy']
                : [...(abs($videoSpeed - 1) < 0.001 ? [] : ['-vf', 'setpts=PTS/'.rtrim(rtrim(number_format($videoSpeed, 4, '.', ''), '0'), '.')]),
                    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p'];
            $streams = ['-map', '0:v:0', ...($musicPath !== null ? $sound : ['-map', '0:a:0']), ...$video, '-ac', '2', ...($musicPath !== null ? [] : ['-af', $filter]),
                '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart'];
        }
        $command = [
            (string) config('captions.ffmpeg_binary'), '-hide_banner', '-nostdin', '-y',
            ...$range, '-i', $inputPath,
            ...$music,
            ...$streams,
            $output,
        ];
        $timeout = $preview ? 120 : ($videoSpeed !== null ? 1500 : 600);
        $result = $this->runner->run($command, timeout: $timeout);
        if ($result['exitCode'] !== 0 && $copiesVideo) {
            // Some pictures (VP8 in a WebM, for one) can't go into an MP4 as they are.
            array_splice($command, array_search('copy', $command, true), 1, ['libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p']);
            $result = $this->runner->run($command, timeout: $timeout);
        }

        if ($result['exitCode'] !== 0 || ! is_file($output) || filesize($output) === 0) {
            @unlink($output);
            throw new VideoProcessingException(
                'This file could not be processed. Try another audio or video file.',
                ['stderr' => Str::limit($result['stderr'], 2000), 'preset' => $label],
            );
        }

        return $output;
    }

    /** A dB setting as FFmpeg wants it, or null for no change. */
    private function gain(mixed $value): ?string
    {
        $gain = max(-self::MAX_TONE, min(self::MAX_TONE, (int) $value));

        return $gain === 0 ? null : (string) $gain;
    }

    private function number(float $value, bool $allowZero = false): string
    {
        return rtrim(rtrim(number_format($allowZero ? max($value, 0) : max($value, 0.01), 2, '.', ''), '0'), '.') ?: '0';
    }
}
