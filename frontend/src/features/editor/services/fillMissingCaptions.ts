import { linesInGaps, speechParts, uncoveredRanges, type Span } from '../../videoEditor/ai/missingSpeech';
import { transcribeParts, type MissingRange, type SubtitleProgress } from '../../videoEditor/ai/subtitles';
import { SPEECH_RATE } from '../../videoEditor/ai/timelineAudio';
import type { SpeechLanguage } from '../../videoEditor/ai/aiService';
import { createId, sortCaptions } from '../model/captionOps';
import type { CaptionSegment } from '../model/types';
import { detectLanguage } from '../utils/unicode';

/** Bigger videos are too much to read in the browser; regenerate everything on the server instead. */
const MAX_VIDEO_BYTES = 300 * 1024 * 1024;

export type FillProgress = SubtitleProgress | { phase: 'loading'; done: 0; total: 1 };

/** Gaps in the captions of a video `duration` seconds long, where captions may be missing. */
export function captionGaps(captions: Span[], duration: number): Span[] {
  return uncoveredRanges(captions, 0, duration);
}

/** The video's sound, mono at the speech rate. */
async function readSpeech(url: string, signal: AbortSignal): Promise<Float32Array> {
  if (typeof OfflineAudioContext === 'undefined') throw new Error('This browser cannot read the video’s sound. Try Chrome, Edge or Safari.');
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error('Could not load the video. Reload the editor and try again.');
  const blob = await res.blob();
  if (blob.size > MAX_VIDEO_BYTES) throw new Error('This video is too big to read in the browser. Use “Regenerate everything” instead.');
  let decoded: AudioBuffer;
  try {
    decoded = await new OfflineAudioContext(1, 1, 44_100).decodeAudioData(await blob.arrayBuffer());
  } catch {
    throw new Error('This video has no sound the browser can read.');
  }
  const ctx = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * SPEECH_RATE)), SPEECH_RATE);
  const source = ctx.createBufferSource();
  source.buffer = decoded;
  source.connect(ctx.destination);
  source.start(0);
  return (await ctx.startRendering()).getChannelData(0);
}

/** New captions fitted between their neighbours, so none overlaps an existing caption. */
function fitBetween(added: CaptionSegment[], existing: CaptionSegment[]): CaptionSegment[] {
  const all = sortCaptions([...existing, ...added]);
  const isNew = new Set(added.map((c) => c.id));
  return all
    .map((c, i) => {
      if (!isNew.has(c.id)) return c;
      const start = Math.max(c.start, all[i - 1]?.end ?? 0);
      const end = Math.min(c.end, all[i + 1]?.start ?? c.end);
      return { ...c, start, end };
    })
    .filter((c) => isNew.has(c.id) && c.end - c.start >= 0.2);
}

/**
 * Captions for the parts of the video that have speech but no captions: the sound is read in the
 * browser, silent gaps are skipped, and only the gaps with speech are transcribed (in short parts,
 * on the server, like the video editor's subtitles). Existing captions are left as they are.
 */
export async function fillMissingCaptions(opts: {
  videoUrl: string;
  duration: number;
  captions: CaptionSegment[];
  language: SpeechLanguage;
  onProgress: (p: FillProgress) => void;
  signal: AbortSignal;
}): Promise<{ added: CaptionSegment[]; missing: MissingRange[]; error?: unknown }> {
  const { captions, language, onProgress, signal } = opts;
  onProgress({ phase: 'loading', done: 0, total: 1 });
  const samples = await readSpeech(opts.videoUrl, signal);
  const duration = Math.min(opts.duration, samples.length / SPEECH_RATE);
  const gaps = captionGaps(captions, duration);
  const parts = speechParts(samples, SPEECH_RATE, gaps);
  if (parts.length === 0) return { added: [], missing: [] };
  const result = await transcribeParts(parts, language, onProgress, signal);
  const lines = linesInGaps(result.lines, captions);
  const added: CaptionSegment[] = lines.map((l) => ({
    id: createId(),
    start: l.start,
    end: l.end,
    text: l.text.trim(),
    language: detectLanguage(l.text),
    words: l.words?.map((w) => ({ text: w.word, start: w.start, end: w.end })),
    // As the AI captions made on upload: labelled for review, with what was heard to restore.
    meta: { original_text: l.text.trim(), source: { transcriber: 'fill-missing' } },
  })).filter((c) => c.text !== '');
  return { added: fitBetween(added, captions), missing: result.missing, error: result.error };
}
