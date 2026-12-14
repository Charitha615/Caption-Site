/** A kept part of a song, in seconds. */
export interface Trim { start: number; end: number }

export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/**
 * Loudness overview of a local file, decoded in the browser: `buckets` values from 0 to 100.
 * Null when the browser can't decode it (some video containers).
 */
export async function decodePeaks(file: File, buckets = 600): Promise<{ peaks: number[]; duration: number } | null> {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  const ctx = new Ctx();
  try {
    const audio = await ctx.decodeAudioData(await file.arrayBuffer());
    const channels = Array.from({ length: Math.min(2, audio.numberOfChannels) }, (_, i) => audio.getChannelData(i));
    const size = Math.max(1, Math.ceil(audio.length / buckets));
    const peaks: number[] = [];
    for (let b = 0; b * size < audio.length; b++) {
      let max = 0;
      const end = Math.min(audio.length, (b + 1) * size);
      // Every 4th sample is plenty for a drawing and keeps long songs quick.
      for (let i = b * size; i < end; i += 4) {
        for (const data of channels) max = Math.max(max, Math.abs(data[i]));
      }
      peaks.push(Math.round(Math.min(1, max) * 100));
    }
    return { peaks, duration: audio.duration };
  } catch {
    return null;
  } finally {
    void ctx.close();
  }
}
