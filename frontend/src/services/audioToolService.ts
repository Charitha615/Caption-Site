import { apiClient } from './api';

export type AcousticPreset =
  | 'soft_acoustic' | 'slowed_reverb' | 'sped_up' | 'lofi' | 'eight_d' | 'bass_boost'
  | 'clean_voice' | 'podcast' | 'phone';

export interface AcousticCoverOptions {
  preset: AcousticPreset;
  /** 0.7–1.3: lower is slower, higher is faster. */
  speed: number;
  /** Change the tempo only; otherwise pitch follows speed (the "slowed" / "nightcore" sound). */
  keepPitch: boolean;
  /** Pitch shift in semitones, -6 to +6, without changing the tempo. */
  pitch: number;
  /** 0–100. */
  reverb: number;
  /** Background-noise removal, 0–100. */
  noise: number;
  /** Clearer voice: less mud, more presence, softer "s" sounds, even level. */
  polish: boolean;
  /** Sound circles around the listener (headphones). */
  pan8d: boolean;
  /** Shorten long pauses in speech. */
  trimSilence: boolean;
}

export type AcousticSettings = Omit<AcousticCoverOptions, 'preset'>;

export interface AcousticPreview {
  /** Data URLs of the edited and original clips. */
  edited: string;
  original: string;
  /** Where the clip starts in the original song, and its length there, in seconds. */
  start: number;
  length: number;
  /** Length of the whole song in seconds (0 if unknown). */
  duration: number;
  /** Waveform of the whole song (0–100 per bar), when asked for. */
  peaks: number[] | null;
}

export interface AcousticExtras {
  /** Keep only this part of the song, in seconds. */
  trim: { start: number; end: number } | null;
  /** Return an MP4 of a video with the new sound. */
  keepVideo: boolean;
}

const base: AcousticSettings = { speed: 1, keepPitch: false, pitch: 0, reverb: 0, noise: 0, polish: false, pan8d: false, trimSilence: false };

export const ACOUSTIC_PRESET_GROUPS: { label: string; presets: AcousticPreset[] }[] = [
  { label: 'Music', presets: ['soft_acoustic', 'slowed_reverb', 'sped_up', 'lofi', 'eight_d', 'bass_boost'] },
  { label: 'Voice', presets: ['clean_voice', 'podcast', 'phone'] },
];

export const ACOUSTIC_PRESETS: Record<AcousticPreset, { label: string; description: string } & AcousticSettings> = {
  soft_acoustic: { label: 'Soft acoustic', description: 'Warm and gentle: a little slower, softer drums and highs, light reverb.', ...base, speed: 0.95, reverb: 35 },
  slowed_reverb: { label: 'Slowed + reverb', description: 'The dreamy edit: slower and deeper, with a big, roomy reverb.', ...base, speed: 0.85, reverb: 70 },
  sped_up: { label: 'Sped up', description: 'Faster and higher, the nightcore / TikTok sped-up sound.', ...base, speed: 1.2, reverb: 10 },
  lofi: { label: 'Lo-fi', description: 'Warm, muffled and a little crunchy, like an old tape. Good for study beats.', ...base, speed: 0.92, reverb: 25 },
  eight_d: { label: '8D audio', description: 'The sound slowly circles around your head. Use headphones.', ...base, reverb: 40, pan8d: true },
  bass_boost: { label: 'Bass boost', description: 'Deep, punchy low end without distorting.', ...base },
  clean_voice: { label: 'Clean voice', description: 'Removes background noise (fans, hiss, hum, room sound) and polishes the voice: clear, warm and even.', ...base, noise: 60, polish: true },
  podcast: { label: 'Podcast voice', description: 'Clean voice plus shorter long pauses, for talks, lessons and podcasts.', ...base, keepPitch: true, noise: 50, polish: true, trimSilence: true },
  phone: { label: 'Phone / radio', description: 'Thin, boxy sound like a phone call or an old radio.', ...base, noise: 30 },
};

function form(source: File | string, options: AcousticCoverOptions, extras: AcousticExtras): FormData {
  const data = new FormData();
  data.append(typeof source === 'string' ? 'url' : 'file', source);
  data.append('preset', options.preset);
  data.append('speed', String(options.speed));
  data.append('keep_pitch', options.keepPitch ? '1' : '0');
  data.append('pitch', String(options.pitch));
  data.append('reverb', String(options.reverb));
  data.append('noise', String(options.noise));
  data.append('polish', options.polish ? '1' : '0');
  data.append('pan8d', options.pan8d ? '1' : '0');
  data.append('trim_silence', options.trimSilence ? '1' : '0');
  if (extras.trim) {
    data.append('trim_start', extras.trim.start.toFixed(1));
    data.append('trim_end', extras.trim.end.toFixed(1));
  }
  data.append('keep_video', extras.keepVideo ? '1' : '0');
  data.append('confirm_rights', '1');
  return data;
}

const progress = (onUpload: (percent: number) => void) =>
  (e: { loaded: number; total?: number }) => e.total && onUpload(Math.round((e.loaded / e.total) * 100));

export const audioToolService = {
  /** Sends the song (a file, or a YouTube / TikTok / direct link), gets back the edited version as an MP3 (or MP4 with keepVideo). */
  async acousticCover(source: File | string, options: AcousticCoverOptions, extras: AcousticExtras, onUpload: (percent: number) => void, signal: AbortSignal): Promise<File> {
    const res = await apiClient.post<Blob>('/audio-tools/acoustic-cover', form(source, options, extras), {
      responseType: 'blob',
      timeout: (extras.keepVideo ? 25 : 10) * 60_000,
      silent: true,
      signal,
      onUploadProgress: progress(onUpload),
    });
    const disposition = String(res.headers['content-disposition'] ?? '');
    const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
    const plain = /filename="?([^";]+)"?/i.exec(disposition)?.[1];
    const type = extras.keepVideo ? 'video/mp4' : 'audio/mpeg';
    const name = encoded ? decodeURIComponent(encoded) : plain ?? (extras.keepVideo ? 'edited.mp4' : 'acoustic.mp3');
    return new File([res.data], name, { type });
  },

  /** A clip (up to 30 s, inside the trim) of the edited version and of the original, at the same loudness; with the waveform if asked. */
  async preview(source: File | string, options: AcousticCoverOptions, extras: AcousticExtras, start: number | null, withPeaks: boolean, onUpload: (percent: number) => void, signal: AbortSignal): Promise<AcousticPreview> {
    const data = form(source, options, { ...extras, keepVideo: false });
    data.append('preview', '1');
    if (withPeaks) data.append('peaks', '1');
    if (start !== null) data.append('preview_start', String(Math.round(start)));
    const res = await apiClient.post<{ data: AcousticPreview }>('/audio-tools/acoustic-cover', data, {
      timeout: 5 * 60_000,
      silent: true,
      signal,
      onUploadProgress: progress(onUpload),
    });
    return res.data.data;
  },
};
