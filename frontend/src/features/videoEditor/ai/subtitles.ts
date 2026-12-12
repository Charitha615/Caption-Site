import axios from 'axios';
import { clipEnd, type Clip, type MediaItem, type Track } from '../model';
import type { SubtitleLine } from '../store';
import { aiService, type SpeechLanguage } from './aiService';
import { SPEECH_RATE, mixTimeline, partWav, splitAtPauses, type AudioPart } from './timelineAudio';
import { speechParts } from './missingSpeech';

const LEAD_IN = 1;
/** Parts sent at the same time. */
const PARALLEL = 2;
/** Extra tries for a part that failed for a passing reason (network, timeout, busy server). */
const RETRIES = 2;

export interface SubtitleProgress {
  phase: 'mixing' | 'transcribing';
  done: number;
  total: number;
}

/** A stretch of the timeline (seconds) that has no subtitles because its part failed. */
export interface MissingRange {
  start: number;
  end: number;
}

/** Network trouble, timeouts and busy / failing servers are worth another try; refusals (plan, minutes, bad input) are not. */
function retryable(err: unknown): boolean {
  if (!axios.isAxiosError(err)) return false;
  if (axios.isCancel(err)) return false;
  const status = err.response?.status;
  return !status || status === 408 || status === 429 || status >= 500;
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new DOMException('Cancelled', 'AbortError'));
    }, { once: true });
  });
}

/**
 * Transcribes parts of a sound, part by part on the server, ~30 s each. A part that fails for a
 * passing reason is tried again; one that still fails is reported in `missing`, and every part that
 * worked is kept. A refusal (out of minutes, plan) stops the rest and comes back as `error`.
 */
export async function transcribeParts(
  parts: AudioPart[],
  language: SpeechLanguage,
  onProgress: (p: SubtitleProgress) => void,
  signal: AbortSignal,
): Promise<{ lines: SubtitleLine[]; missing: MissingRange[]; error?: unknown }> {
  return runParts(parts, language, onProgress, signal);
}

/**
 * Subtitles for everything heard on the timeline (or only the given ranges): the sound is mixed in
 * the browser, cut into ~30 s parts at pauses and transcribed part by part on the server. A part
 * that fails for a passing reason is tried again; one that still fails is reported in `missing`,
 * and every part that worked is kept. A refusal (out of minutes, plan) stops the rest and comes
 * back as `error`.
 */
export async function generateSubtitles(
  scene: { clips: Clip[]; tracks: Track[]; media: MediaItem[] },
  language: SpeechLanguage,
  onProgress: (p: SubtitleProgress) => void,
  signal: AbortSignal,
  only?: MissingRange[],
  opts: { skipSilence?: boolean } = {},
): Promise<{ lines: SubtitleLine[]; missing: MissingRange[]; error?: unknown }> {
  onProgress({ phase: 'mixing', done: 0, total: 1 });
  const samples = await mixTimeline(scene.clips, scene.tracks, scene.media);
  const parts = only
    ? opts.skipSilence
      // Gaps between captions: only the ones with speech in them, without their silent edges.
      ? speechParts(samples, SPEECH_RATE, only)
      : only.map((r) => ({ offset: r.start, samples: samples.subarray(Math.round(r.start * SPEECH_RATE), Math.round(r.end * SPEECH_RATE)) })).filter((p) => p.samples.length > 0)
    : splitAtPauses(samples, SPEECH_RATE);
  return runParts(parts, language, onProgress, signal);
}

async function runParts(
  parts: AudioPart[],
  language: SpeechLanguage,
  onProgress: (p: SubtitleProgress) => void,
  signal: AbortSignal,
): Promise<{ lines: SubtitleLine[]; missing: MissingRange[]; error?: unknown }> {
  const results: SubtitleLine[][] = parts.map(() => []);
  const failed = parts.map(() => false);
  let done = 0;
  let next = 0;
  /** A refusal that stops every part. */
  let error: unknown;
  /** Why the last part failed, to explain missing parts. */
  let lastError: unknown;
  onProgress({ phase: 'transcribing', done, total: parts.length });

  const transcribe = async (n: number) => {
    const part = parts[n]!;
    // Parts are always at the speech rate (the timeline's mix, or Caption Studio's decoded video).
    const wav = partWav(part.samples, SPEECH_RATE, LEAD_IN);
    for (let attempt = 0; ; attempt++) {
      try {
        return await aiService.transcribePart(wav, language, n + 1, LEAD_IN, signal);
      } catch (err) {
        if (signal.aborted || attempt >= RETRIES || !retryable(err)) throw err;
        await pause(2000 * 2 ** attempt, signal);
      }
    }
  };

  const worker = async () => {
    while (next < parts.length && !error && !signal.aborted) {
      const n = next++;
      const part = parts[n]!;
      try {
        const lines = await transcribe(n);
        results[n] = lines.map((l) => ({
          start: l.start + part.offset,
          end: l.end + part.offset,
          text: l.text,
          words: l.words.map((w) => ({ word: w.word, start: w.start + part.offset, end: w.end + part.offset })),
        }));
      } catch (err) {
        failed[n] = true;
        if (signal.aborted) return;
        // A refusal applies to every part: stop. A part that kept failing: carry on with the rest.
        if (!retryable(err)) error ??= err;
        lastError = err;
      }
      done++;
      onProgress({ phase: 'transcribing', done, total: parts.length });
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, parts.length) }, worker));
  // Parts never started (after a refusal) are missing too.
  const missing = parts
    .map((p, n) => (failed[n] || n >= next ? { start: p.offset, end: p.offset + p.samples.length / SPEECH_RATE } : null))
    .filter((r): r is MissingRange => r !== null);
  return { lines: results.flat(), missing, error: error ?? (missing.length ? lastError : undefined) };
}

const srtTime = (s: number) => {
  const ms = Math.round(Math.max(0, s) * 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
};

/** The clips as an SRT subtitle file. */
export function toSrt(clips: Clip[]): string {
  return clips
    .filter((c) => c.text?.trim())
    .sort((a, b) => a.start - b.start)
    .map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(clipEnd(c))}\n${c.text!.trim()}\n`)
    .join('\n');
}
