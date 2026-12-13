import { clipEnd, type Clip } from './model';
import type { WordCut } from './store';

/**
 * Filler words: hesitation sounds ("um", "අ…", "ම්ම්"), optional filler words ("like", "ඉතින්") and
 * stammered repeats ("I I think"), found with the word timings of AI subtitles so they can be cut
 * out of the video and the subtitles together.
 */

export type FillerKind = 'sound' | 'word' | 'repeat';

export interface FillerHit {
  clipId: string;
  /** Position of the word in its subtitle line. */
  index: number;
  /** The word as written in the subtitle. */
  text: string;
  /** The word cleaned up, to group the same filler together. */
  key: string;
  kind: FillerKind;
  /** Timeline seconds. */
  start: number;
  end: number;
}

/** Lower case, without punctuation, zero-width joiners or stretched dots ("අ...", "Um,"). */
export function normalizeWord(word: string): string {
  return word
    .toLocaleLowerCase()
    .replace(/[​-‍﻿]/g, '')
    .replace(/^[\s"'“”‘’([{.,!?…:;\-–—]+|[\s"'“”‘’)\]}.,!?…:;\-–—]+$/g, '');
}

/** English and Singlish hesitation sounds, however long they are drawn out: um, uhh, erm, hmm, mhm, aah. */
const ENGLISH_SOUND = /^(?:u+m+|u+h+m*|e+r+m+|e+r{2,}|e+h+|a+h+|a{2,}|h+m+|m+h+m+|m{2,})$/;
/** Sinhala hesitation sounds: අ, ආ, අං, අම්, ම්ම්, හ්ම්, ඈ (drawn out or repeated). */
const SINHALA_SOUND = /^(?:[අආඈ]+(?:ං|ම්)*|(?:හ්)?(?:ම්){1,4}ම?|හ්ම)$/u;

/** Real words often used as fillers; only cut when the user picks them. */
export const FILLER_WORDS = ['like', 'basically', 'actually', 'literally', 'ඉතින්', 'ඉතිං', 'ඉතින'];

export const isFillerSound = (key: string) => key !== '' && (ENGLISH_SOUND.test(key) || SINHALA_SOUND.test(key));

/** The fillers in subtitle lines that have spoken word timings (other lines are skipped). */
export function findFillers(lines: Clip[]): FillerHit[] {
  const hits: FillerHit[] = [];
  for (const clip of lines) {
    if (clip.kind !== 'text' || !clip.text) continue;
    const tokens = clip.text.split(/\s+/).filter(Boolean);
    const words = clip.words;
    if (!words || words.length !== tokens.length) continue;
    tokens.forEach((token, i) => {
      const key = normalizeWord(token);
      const next = tokens[i + 1] !== undefined ? normalizeWord(tokens[i + 1]!) : null;
      const kind: FillerKind | null = isFillerSound(key)
        ? 'sound'
        : FILLER_WORDS.includes(key)
          ? 'word'
          : key !== '' && key === next ? 'repeat' : null;
      if (kind) hits.push({ clipId: clip.id, index: i, text: token, key, kind, start: clip.start + words[i]!.t, end: clip.start + words[i]!.e });
    });
  }
  return hits.sort((a, b) => a.start - b.start);
}

/** Lines that can't be checked because they have no word timings (typed or edited lines). */
export const linesWithoutTimings = (lines: Clip[]) =>
  lines.filter((c) => c.kind === 'text' && c.text?.trim() && c.words?.length !== c.text.split(/\s+/).filter(Boolean).length).length;

/** Extra time cut on each side of a filler, so no half-sound is left (never into the next word). */
export const FILLER_PAD = 0.05;
/** Fillers shorter than this are not worth a cut (the timing is not that precise). */
const MIN_CUT = 0.08;

/**
 * The cuts for the chosen fillers: each word's time plus a little padding, but never into the words
 * around it or past its line.
 */
export function fillerCuts(hits: FillerHit[], lines: Clip[]): { words: WordCut[]; ranges: [number, number][] } {
  const byId = new Map(lines.map((c) => [c.id, c]));
  const words: WordCut[] = [];
  const ranges: [number, number][] = [];
  for (const hit of hits) {
    const clip = byId.get(hit.clipId);
    if (!clip?.words) continue;
    const prev = clip.words[hit.index - 1];
    const next = clip.words[hit.index + 1];
    const floor = prev ? clip.start + prev.e : clip.start;
    const ceil = next ? clip.start + next.t : clipEnd(clip);
    const a = Math.max(floor, hit.start - FILLER_PAD);
    const b = Math.min(ceil, hit.end + FILLER_PAD);
    words.push({ clipId: hit.clipId, index: hit.index });
    if (b - a >= MIN_CUT) ranges.push([a, b]);
  }
  return { words, ranges };
}

/** Hits grouped by word, most frequent first, for the list of what was found. */
export function groupFillers(hits: FillerHit[]): { key: string; kind: FillerKind; count: number; seconds: number }[] {
  const groups = new Map<string, { key: string; kind: FillerKind; count: number; seconds: number }>();
  for (const h of hits) {
    const id = `${h.kind}:${h.key}`;
    const g = groups.get(id) ?? { key: h.key, kind: h.kind, count: 0, seconds: 0 };
    g.count++;
    g.seconds += h.end - h.start;
    groups.set(id, g);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}

/** Sounds are picked by default; filler words and repeats (Sinhala repeats words on purpose: හෙමින් හෙමින්) are not. */
export const pickedByDefault = (kind: FillerKind) => kind === 'sound';
