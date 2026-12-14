import { apiClient } from './api';

export type AcousticPreset = 'soft_acoustic' | 'slowed_reverb' | 'clean_voice';

export interface AcousticCoverOptions {
  preset: AcousticPreset;
  /** 0.7–1.0: lower is slower and deeper. */
  speed: number;
  /** 0–100. */
  reverb: number;
  /** Background-noise removal, 0–100. */
  noise: number;
  /** Clearer voice: less mud, more presence, softer "s" sounds, even level. */
  polish: boolean;
}

export const ACOUSTIC_PRESETS: Record<AcousticPreset, { label: string; description: string } & Omit<AcousticCoverOptions, 'preset'>> = {
  soft_acoustic: { label: 'Soft acoustic', description: 'Warm and gentle: a little slower, softer drums and highs, light reverb.', speed: 0.95, reverb: 35, noise: 0, polish: false },
  slowed_reverb: { label: 'Slowed + reverb', description: 'The dreamy edit: slower and deeper, with a big, roomy reverb.', speed: 0.85, reverb: 70, noise: 0, polish: false },
  clean_voice: { label: 'Clean voice', description: 'Removes background noise (fans, hiss, hum, room sound) and polishes the voice: clear, warm and even.', speed: 1, reverb: 0, noise: 60, polish: true },
};

export const audioToolService = {
  /** Sends the song (a file, or a YouTube / TikTok / direct link), gets back the edited version as an MP3 file. */
  async acousticCover(source: File | string, options: AcousticCoverOptions, onUpload: (percent: number) => void, signal: AbortSignal): Promise<File> {
    const form = new FormData();
    form.append(typeof source === 'string' ? 'url' : 'file', source);
    form.append('preset', options.preset);
    form.append('speed', String(options.speed));
    form.append('reverb', String(options.reverb));
    form.append('noise', String(options.noise));
    form.append('polish', options.polish ? '1' : '0');
    form.append('confirm_rights', '1');
    const res = await apiClient.post<Blob>('/audio-tools/acoustic-cover', form, {
      responseType: 'blob',
      timeout: 10 * 60_000,
      silent: true,
      signal,
      onUploadProgress: (e) => e.total && onUpload(Math.round((e.loaded / e.total) * 100)),
    });
    const disposition = String(res.headers['content-disposition'] ?? '');
    const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
    const plain = /filename="?([^";]+)"?/i.exec(disposition)?.[1];
    const name = encoded ? decodeURIComponent(encoded) : plain ?? 'acoustic.mp3';
    return new File([res.data], name, { type: 'audio/mpeg' });
  },
};
