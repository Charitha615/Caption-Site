import { ASPECTS, clipPictureRatio, mismatchesFrame, type AspectRatio, type Clip, type Keyframe, type MediaItem } from './model';
import type { ReframePlan } from './store';
import { loadSubjectSegmenter, subjectMaskOf, type SubjectMask } from '../../utils/subjectMask';

/**
 * Auto-reframe: when a video changes shape (16:9 to 9:16 for Shorts, say), the picture fills the
 * new frame and the visible window follows the person speaking. The person is found in frames
 * sampled a few times a second with the selfie segmenter (the same one as "behind the subject"),
 * all in the browser. The window holds still while the person stays near its middle and glides to
 * them when they move away, so it looks like a camera operator rather than a shaky crop.
 */

/** Where the person is in a frame, 0 … 1 across and down the whole frame (their head and shoulders). */
export interface SubjectPoint {
  x: number;
  y: number;
}

/** Frames sampled per second of source. */
export const SAMPLE_RATE = 2;
/** Width of the frames given to the segmenter (enough to find a person, quick to run). */
const SAMPLE_WIDTH = 256;
/** A person covering less of the frame than this is treated as no one. */
const MIN_PERSON_SHARE = 0.01;
/** The window moves when the person is further than this share of its width from its middle… */
const DEAD_ZONE = 0.2;
/** …for at least this long (seconds), so a quick lean or a gesture does not move it. */
const SETTLE = 0.5;
/** How long a move takes (seconds). */
const MOVE_SECONDS = 0.6;

/** The head-and-shoulders point of a person mask, or null when there is no one in it. */
export function personPoint(mask: SubjectMask): SubjectPoint | null {
  const { width, height, data } = mask;
  const rowWeight = new Float64Array(height);
  let total = 0;
  for (let y = 0; y < height; y++) {
    let sum = 0;
    for (let x = 0; x < width; x++) sum += data[y * width + x]! / 255;
    rowWeight[y] = sum;
    total += sum;
  }
  if (total < width * height * MIN_PERSON_SHARE) return null;
  // The person's top and bottom: rows holding a few pixels of them.
  const minRow = Math.max(1, width * 0.02);
  let top = 0;
  while (top < height - 1 && rowWeight[top]! < minRow) top++;
  let bottom = height - 1;
  while (bottom > top && rowWeight[bottom]! < minRow) bottom--;
  // The upper part of the person (head and shoulders) is what a viewer looks at.
  const upperEnd = top + Math.max(1, Math.round((bottom - top + 1) * 0.45));
  let sx = 0;
  let sw = 0;
  for (let y = top; y < upperEnd; y++) {
    for (let x = 0; x < width; x++) {
      const v = data[y * width + x]! / 255;
      sx += v * x;
      sw += v;
    }
  }
  if (sw === 0) return null;
  const faceRow = top + (upperEnd - top) * 0.4;
  return { x: (sx / sw + 0.5) / width, y: (faceRow + 0.5) / height };
}

/** Values with gaps (null) filled from the nearest known value; all-null becomes the middle. */
export function fillGaps(values: (number | null)[]): number[] {
  const known = values.findIndex((v) => v !== null);
  if (known < 0) return values.map(() => 0.5);
  const out: number[] = [];
  let last = values[known]!;
  for (const v of values) {
    if (v !== null) last = v;
    out.push(last);
  }
  return out;
}

/** A median of 5 (drops single bad frames), then a moving average over about a second. */
export function smooth(values: number[], window = SAMPLE_RATE * 1): number[] {
  const median = values.map((_, i) => {
    const near = values.slice(Math.max(0, i - 2), i + 3).sort((a, b) => a - b);
    return near[Math.floor(near.length / 2)]!;
  });
  const half = Math.max(0, Math.floor(window / 2));
  return median.map((_, i) => {
    const near = median.slice(Math.max(0, i - half), i + half + 1);
    return near.reduce((a, b) => a + b, 0) / near.length;
  });
}

/**
 * Where the window's middle sits over time (0 … 1 across the picture), for a window `share` of the
 * picture wide following `target` (sampled every `step` seconds, from 0). Returns keyframes.
 */
export function windowPath(target: number[], step: number, share: number): Keyframe[] {
  const lo = share / 2;
  const hi = 1 - share / 2;
  const clamp = (v: number) => Math.min(hi, Math.max(lo, v));
  if (target.length === 0) return [{ t: 0, v: 0.5 }];
  let at = clamp(target[0]!);
  const keys: Keyframe[] = [{ t: 0, v: at }];
  let movingUntil = -Infinity;
  let awaySince: number | null = null;
  for (let i = 1; i < target.length; i++) {
    const t = i * step;
    if (t < movingUntil) continue;
    const want = clamp(target[i]!);
    if (Math.abs(want - at) <= share * DEAD_ZONE) {
      awaySince = null;
      continue;
    }
    awaySince ??= t;
    // A jump across the frame (a cut in the video) moves at once; a walk waits to be sure.
    const jump = Math.abs(want - at) > share * 0.9;
    if (!jump && t - awaySince < SETTLE) continue;
    const from = jump ? t : awaySince;
    const length = jump ? Math.min(0.15, step) : MOVE_SECONDS;
    keys.push({ t: from, v: at }, { t: from + length, v: want });
    at = want;
    movingUntil = from + length;
    awaySince = null;
  }
  // Keys at the same time: keep the last.
  return keys.filter((k, i) => i === keys.length - 1 || keys[i + 1]!.t - k.t > 1e-3);
}

/**
 * The transform offset (`x` or `y`, see Transform) that puts the window's middle `centre` (0 … 1
 * across the picture) in the middle of the frame, for a filled picture `1 / share` times the frame.
 */
export const offsetFor = (centre: number, share: number) => (1 - 2 * centre) / share;

/** Which way the picture overflows a frame, and what share of it the frame shows that way. */
export function overflow(pictureRatio: number, frameRatio: number): { axis: 'x' | 'y'; share: number } {
  return pictureRatio > frameRatio ? { axis: 'x', share: frameRatio / pictureRatio } : { axis: 'y', share: pictureRatio / frameRatio };
}

/**
 * The reframe of one clip from the person's place in its frames (`points[i]` at source time
 * `from + i / rate`, whole-frame coordinates). Null when the clip can't be reframed.
 */
export function planFromPoints(clip: Clip, media: MediaItem, frameRatio: number, points: (SubjectPoint | null)[], from: number, rate = SAMPLE_RATE): ReframePlan | null {
  const ratio = clipPictureRatio(clip, media);
  if (ratio === null || clip.transform.rotation !== 0) return null;
  const { axis, share } = overflow(ratio, frameRatio);
  const { crop, flip, flipV } = clip.transform;
  const [cropStart, cropEnd, mirrored] = axis === 'x' ? [crop.left, crop.right, flip] : [crop.top, crop.bottom, flipV];
  const kept = Math.max(0.01, 1 - cropStart - cropEnd);
  // Each sample in the picture's own coordinates (after crop and mirroring).
  const along = points.map((p) => {
    if (!p) return null;
    const u = ((axis === 'x' ? p.x : p.y) - cropStart) / kept;
    return Math.min(1, Math.max(0, mirrored ? 1 - u : u));
  });
  const target = smooth(fillGaps(along));
  // Sample i is at source time from + i / rate, so at clip time (from + i / rate - offset) / speed.
  const step = 1 / rate / clip.speed;
  const lead = (from - clip.offset) / clip.speed;
  const keys = windowPath(target, step, share)
    .map((k) => ({ t: Math.max(0, k.t + lead), v: Number(offsetFor(k.v, share).toFixed(4)) }))
    .filter((k, i, all) => i === all.length - 1 || all[i + 1]!.t > k.t);
  const other = axis === 'x' ? 'y' : 'x';
  if (keys.length <= 1) {
    return { transform: { fit: 'cover', scale: 1, [axis]: keys[0]?.v ?? 0, [other]: 0 }, keyframes: { x: [], y: [], scale: [] } };
  }
  return { transform: { fit: 'cover', scale: 1, [axis]: keys[0]!.v, [other]: 0 }, keyframes: { [axis]: keys, [other]: [], scale: [] } };
}

/** Full-size video clips whose shape differs from the frame (the ones worth reframing). */
export function reframeTargets(clips: Clip[], media: MediaItem[], aspect: AspectRatio): Clip[] {
  const frameRatio = ASPECTS.find((a) => a.value === aspect)!.ratio;
  return clips.filter((c) => c.kind === 'video' && mismatchesFrame(c, media.find((m) => m.id === c.mediaId), frameRatio));
}

/** Person points already found, per media item and sample index (they don't change). */
const found = new Map<string, Map<number, SubjectPoint | null>>();

function seek(video: HTMLVideoElement, time: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Cancelled', 'AbortError'));
    const done = () => {
      clearTimeout(timer);
      video.removeEventListener('seeked', done);
      resolve();
    };
    // A frame that never arrives is skipped rather than stopping the whole job.
    const timer = setTimeout(done, 4000);
    video.addEventListener('seeked', done);
    video.currentTime = time;
  });
}

/**
 * Finds the person in a media item's frames between `from` and `to` (source seconds).
 * `onFrame` is called after each frame, for progress.
 */
export async function trackSubject(item: MediaItem, from: number, to: number, onFrame: () => void, signal?: AbortSignal): Promise<(SubjectPoint | null)[]> {
  const cache = found.get(item.id) ?? new Map<number, SubjectPoint | null>();
  found.set(item.id, cache);
  const first = Math.max(0, Math.floor(from * SAMPLE_RATE));
  const last = Math.max(first, Math.ceil(Math.min(to, item.duration) * SAMPLE_RATE));
  const todo = [];
  for (let i = first; i <= last; i++) if (!cache.has(i)) todo.push(i);
  if (todo.length) {
    await loadSubjectSegmenter();
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = item.url;
    try {
      await new Promise<void>((resolve, reject) => {
        video.addEventListener('loadeddata', () => resolve(), { once: true });
        video.addEventListener('error', () => reject(new Error(`Could not read "${item.name}".`)), { once: true });
      });
      const canvas = document.createElement('canvas');
      canvas.width = SAMPLE_WIDTH;
      canvas.height = Math.max(1, Math.round((SAMPLE_WIDTH * video.videoHeight) / Math.max(1, video.videoWidth)));
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      for (const i of todo) {
        await seek(video, Math.min(item.duration - 0.05, i / SAMPLE_RATE), signal);
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const mask = subjectMaskOf(canvas);
        cache.set(i, mask ? personPoint(mask) : null);
        onFrame();
      }
    } finally {
      video.removeAttribute('src');
      video.load();
    }
  }
  const out: (SubjectPoint | null)[] = [];
  for (let i = first; i <= last; i++) out.push(cache.get(i) ?? null);
  return out;
}

/** Frames `trackSubject` still has to look at for these clips (for a progress bar). */
function framesToDo(clips: Clip[]): number {
  let n = 0;
  for (const c of clips) {
    const cache = found.get(c.mediaId ?? '');
    const first = Math.floor(c.offset * SAMPLE_RATE);
    const last = Math.ceil((c.offset + c.duration * c.speed) * SAMPLE_RATE);
    for (let i = first; i <= last; i++) if (!cache?.has(i)) n++;
  }
  return n;
}

/**
 * Reframe plans for every full-size video clip in `clips` for a frame of shape `aspect`, keyed by
 * clip id. `onProgress` gets 0 … 1.
 */
export async function planReframe(
  clips: Clip[], media: MediaItem[], aspect: AspectRatio, onProgress: (done: number) => void, signal?: AbortSignal,
): Promise<Record<string, ReframePlan>> {
  const frameRatio = ASPECTS.find((a) => a.value === aspect)!.ratio;
  const targets = reframeTargets(clips, media, aspect);
  const total = Math.max(1, framesToDo(targets));
  let done = 0;
  onProgress(0);
  const plans: Record<string, ReframePlan> = {};
  for (const clip of targets) {
    const item = media.find((m) => m.id === clip.mediaId)!;
    if (item.missing || !item.url) continue;
    const from = clip.offset;
    const to = clip.offset + clip.duration * clip.speed;
    const points = await trackSubject(item, from, to, () => onProgress(Math.min(1, ++done / total)), signal);
    const plan = planFromPoints(clip, item, frameRatio, points, Math.floor(from * SAMPLE_RATE) / SAMPLE_RATE);
    if (plan) plans[clip.id] = plan;
  }
  onProgress(1);
  return plans;
}
