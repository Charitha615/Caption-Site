import { findSilences, splitAtPauses, type AudioPart } from './timelineAudio';

/** A stretch of time, in seconds. */
export interface Span {
  start: number;
  end: number;
}

/** Shorter gaps between captions are normal pauses, not missing captions. */
export const MIN_MISSING_GAP = 1.5;
/** A gap needs at least this much sound to be worth sending. */
const MIN_VOICED = 0.6;

/**
 * Stretches of [from, to] that no caption covers and that are at least `minGap` long: where captions
 * may be missing. Captions may overlap or come in any order.
 */
export function uncoveredRanges(covered: Span[], from: number, to: number, minGap = MIN_MISSING_GAP): Span[] {
  const sorted = covered.filter((c) => c.end > c.start).sort((a, b) => a.start - b.start);
  const gaps: Span[] = [];
  let at = from;
  for (const c of sorted) {
    if (c.start > at && c.start - at >= minGap) gaps.push({ start: at, end: Math.min(c.start, to) });
    at = Math.max(at, c.end);
    if (at >= to) break;
  }
  if (to - at >= minGap) gaps.push({ start: at, end: to });
  return gaps.filter((g) => g.end - g.start >= minGap);
}

/**
 * The sound of each range worth transcribing: silent ranges are dropped, silence at the edges is
 * trimmed, and long ranges are cut at pauses into ~30 s parts. Offsets are seconds on the timeline.
 */
export function speechParts(samples: Float32Array, rate: number, ranges: Span[]): AudioPart[] {
  const parts: AudioPart[] = [];
  for (const range of ranges) {
    const a = Math.max(0, Math.round(range.start * rate));
    const b = Math.min(samples.length, Math.round(range.end * rate));
    if (b - a < rate * MIN_VOICED) continue;
    const sub = samples.subarray(a, b);
    const length = sub.length / rate;
    const silences = findSilences(sub, rate);
    const quiet = silences.reduce((sum, [x, y]) => sum + (y - x), 0);
    if (length - quiet < MIN_VOICED) continue;
    // Trim silence at the start and end (keeping a little, so first and last words aren't cut).
    let from = 0;
    let to = length;
    const lead = silences[0];
    if (lead && lead[0] <= 0.01) from = Math.max(0, lead[1] - 0.2);
    const tail = silences[silences.length - 1];
    if (tail && tail[1] >= length - 0.01) to = Math.min(length, tail[0] + 0.2);
    if (to - from < MIN_VOICED) continue;
    const voiced = sub.subarray(Math.round(from * rate), Math.round(to * rate));
    for (const part of splitAtPauses(voiced, rate)) {
      parts.push({ offset: range.start + from + part.offset, samples: part.samples });
    }
  }
  return parts;
}

/** The new lines that land in a gap: a line whose middle falls inside an existing caption is a repeat of it. */
export function linesInGaps<T extends Span>(lines: T[], existing: Span[]): T[] {
  return lines.filter((l) => {
    const mid = (l.start + l.end) / 2;
    return !existing.some((e) => mid >= e.start && mid < e.end);
  });
}
