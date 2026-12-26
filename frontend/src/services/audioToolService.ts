import axios from 'axios';
import { apiClient } from './api';

export type AcousticPreset =
  | 'soft_acoustic' | 'slowed_reverb' | 'sped_up' | 'lofi' | 'eight_d' | 'bass_boost'
  | 'clean_voice' | 'podcast' | 'phone' | 'deep_voice' | 'chipmunk' | 'robot' | 'karaoke' | 'none';

export type AudioFormat = 'mp3' | 'wav' | 'm4a';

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
  /** Takes the lead voice out of a stereo song. */
  removeVocals: boolean;
  /** -12 to +12 dB. */
  bass: number;
  treble: number;
  /** Seconds, 0–10. */
  fadeIn: number;
  fadeOut: number;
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
  /** File type of the result (videos are always MP4). */
  format: AudioFormat;
  /** Music under the sound, repeated to its length. */
  music: BackgroundMusic | null;
}

export interface BackgroundMusic {
  file: File;
  /** 0–100. */
  volume: number;
  /** Quieter while someone speaks. */
  duck: boolean;
}

/** A file, a link, or a caption project's own video (always with its original sound). */
export type Song = File | string | { projectId: string };

const base: AcousticSettings = { speed: 1, keepPitch: false, pitch: 0, reverb: 0, noise: 0, polish: false, pan8d: false, trimSilence: false, removeVocals: false, bass: 0, treble: 0, fadeIn: 0.5, fadeOut: 0 };

export const ACOUSTIC_PRESET_GROUPS: { label: string; presets: AcousticPreset[] }[] = [
  { label: 'Music', presets: ['soft_acoustic', 'slowed_reverb', 'sped_up', 'lofi', 'eight_d', 'bass_boost', 'karaoke'] },
  { label: 'Voice', presets: ['clean_voice', 'podcast', 'phone'] },
  { label: 'Voice changer', presets: ['deep_voice', 'chipmunk', 'robot'] },
  { label: 'No style', presets: ['none'] },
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
  karaoke: { label: 'Karaoke', description: 'Takes the singer out and keeps the music. Works on stereo songs; some echo of the voice can stay.', ...base, removeVocals: true },
  deep_voice: { label: 'Deep voice', description: 'A lower, bigger voice at the same speed.', ...base, keepPitch: true, pitch: -4, noise: 30, polish: true },
  chipmunk: { label: 'Chipmunk', description: 'A high, squeaky cartoon voice at the same speed.', ...base, keepPitch: true, pitch: 6, noise: 30 },
  robot: { label: 'Robot', description: 'A flat, buzzing machine voice.', ...base, noise: 40 },
  none: { label: 'Original sound', description: 'Keeps the sound as it is. Use it to only trim, fade, add music or change bass and treble.', ...base },
};

/** The sound settings, without the song. */
function settingsForm(options: AcousticCoverOptions, music: SentMusic | null): FormData {
  const data = new FormData();
  data.append('preset', options.preset);
  data.append('speed', String(options.speed));
  data.append('keep_pitch', options.keepPitch ? '1' : '0');
  data.append('pitch', String(options.pitch));
  data.append('reverb', String(options.reverb));
  data.append('noise', String(options.noise));
  data.append('polish', options.polish ? '1' : '0');
  data.append('pan8d', options.pan8d ? '1' : '0');
  data.append('trim_silence', options.trimSilence ? '1' : '0');
  data.append('remove_vocals', options.removeVocals ? '1' : '0');
  data.append('bass', String(options.bass));
  data.append('treble', String(options.treble));
  data.append('fade_in', String(options.fadeIn));
  // Without one, a trimmed song still gets the server's short fade.
  if (options.fadeOut > 0) data.append('fade_out', String(options.fadeOut));
  if (music) {
    data.append('music_upload_id', music.uploadId);
    data.append('music_volume', String(music.volume));
    data.append('music_duck', music.duck ? '1' : '0');
  }
  data.append('confirm_rights', '1');
  return data;
}

function form({ song, music }: Sent, options: AcousticCoverOptions, extras: AcousticExtras): FormData {
  const data = settingsForm(options, music);
  if ('url' in song) data.append('url', song.url);
  else if ('projectId' in song) data.append('project_id', song.projectId);
  else data.append('upload_id', song.uploadId);
  data.append('format', extras.format);
  if (extras.trim) {
    data.append('trim_start', extras.trim.start.toFixed(1));
    data.append('trim_end', extras.trim.end.toFixed(1));
  }
  data.append('keep_video', extras.keepVideo ? '1' : '0');
  return data;
}

interface SentMusic { uploadId: string; volume: number; duck: boolean }
interface Sent { song: { url: string } | { projectId: string } | { uploadId: string }; music: SentMusic | null }

const CHUNK_BYTES = 5 * 1024 * 1024;
const CHUNK_TRIES = 4;

/** Files already on the server, so a preview and then the full version upload the song once. */
const uploads = new WeakMap<File, string>();

const wait = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Sends a file in chunks (web servers limit how much one request can carry). Returns its upload id. */
async function upload(file: File, onUpload: (percent: number) => void, signal: AbortSignal): Promise<string> {
  const id = crypto.randomUUID();
  for (let offset = 0; offset < file.size; offset += CHUNK_BYTES) {
    const chunk = file.slice(offset, offset + CHUNK_BYTES);
    for (let attempt = 1; ; attempt++) {
      try {
        await apiClient.put(`/audio-tools/uploads/${id}`, chunk, {
          params: { offset, size: file.size, name: file.name.slice(-255) },
          headers: { 'Content-Type': 'application/octet-stream' },
          timeout: 120_000,
          silent: true,
          signal,
          // 100% only once the server has everything.
          onUploadProgress: (e) => onUpload(Math.min(99, Math.round(((offset + e.loaded) / file.size) * 100))),
        });
        break;
      } catch (err) {
        const status = axios.isAxiosError(err) ? err.response?.status : undefined;
        const retry = !signal.aborted && axios.isAxiosError(err) && (status === undefined || status >= 500);
        if (!retry || attempt >= CHUNK_TRIES) throw err;
        await wait(1000 * 2 ** (attempt - 1));
      }
    }
  }
  onUpload(100);
  return id;
}

/** Uploads what isn't on the server yet, then runs the request (uploading again if the server has since removed a file). */
async function withFiles<T>(song: Song, music: BackgroundMusic | null, onUpload: (percent: number) => void, signal: AbortSignal, send: (sent: Sent) => Promise<T>): Promise<T> {
  const files = [song, music?.file].filter((f): f is File => f instanceof File);
  for (let attempt = 1; ; attempt++) {
    const waiting = files.filter((f) => !uploads.has(f));
    const total = waiting.reduce((sum, f) => sum + f.size, 0);
    let before = 0;
    for (const file of waiting) {
      uploads.set(file, await upload(file, (percent) => onUpload(Math.min(99, Math.round(((before + (file.size * percent) / 100) / total) * 100))), signal));
      before += file.size;
    }
    onUpload(100);
    try {
      return await send({
        song: song instanceof File ? { uploadId: uploads.get(song)! } : typeof song === 'string' ? { url: song } : song,
        music: music && { uploadId: uploads.get(music.file)!, volume: music.volume, duck: music.duck },
      });
    } catch (err) {
      if (attempt > 1 || !axios.isAxiosError(err) || err.response?.status !== 410) throw err;
      files.forEach((f) => uploads.delete(f));
    }
  }
}

export const audioToolService = {
  /** Sends the song (a file, or a YouTube / TikTok / direct link), gets back the edited version as a sound file (or MP4 with keepVideo). */
  async acousticCover(source: Song, options: AcousticCoverOptions, extras: AcousticExtras, onUpload: (percent: number) => void, signal: AbortSignal): Promise<File> {
    const res = await withFiles(source, extras.music, onUpload, signal, (sent) => apiClient.post<Blob>('/audio-tools/acoustic-cover', form(sent, options, extras), {
      responseType: 'blob',
      timeout: (extras.keepVideo ? 25 : 10) * 60_000,
      silent: true,
      signal,
    }));
    const disposition = String(res.headers['content-disposition'] ?? '');
    const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
    const plain = /filename="?([^";]+)"?/i.exec(disposition)?.[1];
    const type = extras.keepVideo ? 'video/mp4' : { mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4' }[extras.format];
    const name = encoded ? decodeURIComponent(encoded) : plain ?? (extras.keepVideo ? 'edited.mp4' : `edited.${extras.format}`);
    return new File([res.data], name, { type });
  },

  /** A clip (up to 30 s, inside the trim) of the edited version and of the original, at the same loudness; with the waveform if asked. */
  async preview(source: Song, options: AcousticCoverOptions, extras: AcousticExtras, start: number | null, withPeaks: boolean, onUpload: (percent: number) => void, signal: AbortSignal): Promise<AcousticPreview> {
    const res = await withFiles(source, extras.music, onUpload, signal, (sent) => {
      const data = form(sent, options, { ...extras, keepVideo: false });
      data.append('preview', '1');
      if (withPeaks) data.append('peaks', '1');
      if (start !== null) data.append('preview_start', String(Math.round(start)));
      return apiClient.post<{ data: AcousticPreview }>('/audio-tools/acoustic-cover', data, { timeout: 5 * 60_000, silent: true, signal });
    });
    return res.data.data;
  },

  /** Gives a caption project's video this sound, at its own speed and length so the captions stay in time. */
  async saveToProject(projectId: string, options: AcousticCoverOptions, music: BackgroundMusic | null, onUpload: (percent: number) => void, signal: AbortSignal): Promise<void> {
    await withFiles({ projectId }, music, onUpload, signal, (sent) =>
      apiClient.post(`/projects/${projectId}/sound`, settingsForm(options, sent.music), { timeout: 25 * 60_000, silent: true, signal }));
  },

  /** Puts a caption project's original sound back. */
  async restoreProjectSound(projectId: string): Promise<void> {
    await apiClient.delete(`/projects/${projectId}/sound`, { silent: true });
  },
};
