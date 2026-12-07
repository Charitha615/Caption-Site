import type { Clip, Keyframe, Track } from './model';

/** What a drag on the preview moves, captured when it starts. */
export interface StageDrag {
  clipId: string;
  /** Subtitle lines move every line of their track (by the style anchor), the rest move their own position. */
  mode: 'subtitles' | 'position';
  trackId: string;
  x0: number;
  y0: number;
  keysX?: Keyframe[];
  keysY?: Keyframe[];
}

/** Colour backgrounds fill the frame: nothing to move. */
export const canDrag = (clip: Clip) => clip.kind !== 'color';

export function startStageDrag(clip: Clip, tracks: Track[]): StageDrag {
  const subtitles = clip.kind === 'text' && !!clip.style && tracks.some((t) => t.id === clip.trackId && t.subtitles);
  return subtitles
    ? { clipId: clip.id, mode: 'subtitles', trackId: clip.trackId, x0: clip.style!.x ?? 0.5, y0: clip.style!.y }
    : {
      clipId: clip.id,
      mode: 'position',
      trackId: clip.trackId,
      x0: clip.transform.x,
      y0: clip.transform.y,
      keysX: clip.keyframes?.x,
      keysY: clip.keyframes?.y,
    };
}

const clampAnchor = (n: number) => Math.min(0.98, Math.max(0.02, n));
const round = (n: number) => Math.round(n * 1000) / 1000;
const shiftKeys = (keys: Keyframe[] | undefined, by: number) => keys?.map((k) => ({ ...k, v: round(k.v + by) }));

/**
 * The clips after moving the dragged element by (`dx`, `dy`), each a share of the frame's
 * width / height, from where it was when the drag started.
 */
export function moveOnStage(clips: Clip[], drag: StageDrag, dx: number, dy: number): Clip[] {
  if (drag.mode === 'subtitles') {
    const x = round(clampAnchor(drag.x0 + dx));
    const y = round(clampAnchor(drag.y0 + dy));
    return clips.map((c) => (c.trackId === drag.trackId && c.style ? { ...c, style: { ...c.style, x, y } } : c));
  }
  // Positions are a share of half the frame.
  const mx = 2 * dx;
  const my = 2 * dy;
  return clips.map((c) => {
    if (c.id !== drag.clipId) return c;
    const keyframes = drag.keysX?.length || drag.keysY?.length
      ? { ...c.keyframes, ...(drag.keysX?.length ? { x: shiftKeys(drag.keysX, mx) } : {}), ...(drag.keysY?.length ? { y: shiftKeys(drag.keysY, my) } : {}) }
      : c.keyframes;
    return { ...c, keyframes, transform: { ...c.transform, x: round(drag.x0 + mx), y: round(drag.y0 + my) } };
  });
}

/** Same limits as the Size slider and the subtitle size slider. */
export const SCALE_RANGE = [0.1, 4] as const;
export const FONT_RANGE = [28, 140] as const;

/** What a corner drag resizes, captured when it starts. */
export interface StageResize {
  clipId: string;
  /** Subtitle lines change the font size of their whole track, the rest their own Size. */
  mode: 'subtitles' | 'scale';
  trackId: string;
  start: number;
  keys?: Keyframe[];
}

export function startStageResize(clip: Clip, tracks: Track[]): StageResize {
  const subtitles = clip.kind === 'text' && !!clip.style && tracks.some((t) => t.id === clip.trackId && t.subtitles);
  return subtitles
    ? { clipId: clip.id, mode: 'subtitles', trackId: clip.trackId, start: clip.style!.fontSize }
    : { clipId: clip.id, mode: 'scale', trackId: clip.trackId, start: clip.transform.scale, keys: clip.keyframes?.scale };
}

const clampTo = ([lo, hi]: readonly [number, number], n: number) => Math.min(hi, Math.max(lo, n));

/** The clips after resizing the element by `factor` (1 = as it was when the drag started). */
export function resizeOnStage(clips: Clip[], resize: StageResize, factor: number): Clip[] {
  if (resize.mode === 'subtitles') {
    const fontSize = Math.round(clampTo(FONT_RANGE, resize.start * factor));
    return clips.map((c) => (c.trackId === resize.trackId && c.style ? { ...c, style: { ...c.style, fontSize } } : c));
  }
  const scale = round(clampTo(SCALE_RANGE, resize.start * factor));
  // Keyframed sizes grow by the same share as the base size did.
  const applied = resize.start > 0 ? scale / resize.start : 1;
  return clips.map((c) => {
    if (c.id !== resize.clipId) return c;
    const keyframes = resize.keys?.length
      ? { ...c.keyframes, scale: resize.keys.map((k) => ({ ...k, v: round(clampTo(SCALE_RANGE, k.v * applied)) })) }
      : c.keyframes;
    return { ...c, keyframes, transform: { ...c.transform, scale } };
  });
}

/** A line of a subtitles track: moved and sized as a track, and never turned on its own. */
export const isSubtitleLine = (clip: Clip, tracks: Track[]) => clip.kind === 'text' && tracks.some((t) => t.id === clip.trackId && t.subtitles);

/** Elements that get the rotate handle. */
export const canRotate = (clip: Clip, tracks: Track[]) => canDrag(clip) && !isSubtitleLine(clip, tracks);

/** Degrees in -180 … 180, the Rotate slider's range. */
export function normalizeDegrees(deg: number): number {
  const d = ((((deg + 180) % 360) + 360) % 360) - 180;
  return Object.is(d, -0) ? 0 : d;
}

/** Snap to the nearest multiple of `step` degrees when within `within` of it. */
export function snapDegrees(deg: number, step = 15, within = 4): number {
  const nearest = Math.round(deg / step) * step;
  return Math.abs(deg - nearest) <= within ? nearest : deg;
}

/** What a rotate-handle drag turns, captured when it starts. */
export interface StageRotate {
  clipId: string;
  start: number;
  keys?: Keyframe[];
}

export const startStageRotate = (clip: Clip): StageRotate => ({ clipId: clip.id, start: clip.transform.rotation, keys: clip.keyframes?.rotation });

/** The clips after turning the element to `degrees` (rotation keyframes turn by the same amount). */
export function rotateOnStage(clips: Clip[], rotate: StageRotate, degrees: number): Clip[] {
  const rotation = Math.round(normalizeDegrees(degrees) * 10) / 10;
  const by = rotation - rotate.start;
  return clips.map((c) => {
    if (c.id !== rotate.clipId) return c;
    const keyframes = rotate.keys?.length ? { ...c.keyframes, rotation: rotate.keys.map((k) => ({ ...k, v: Math.round((k.v + by) * 10) / 10 })) } : c.keyframes;
    return { ...c, keyframes, transform: { ...c.transform, rotation } };
  });
}
