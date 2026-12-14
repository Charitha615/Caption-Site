/** Data model of the multi-track video editor (in development). Times are in seconds. */
import type { KeyWordChoice } from '../editor/utils/keyword';
import type { AlignMatrix, CaptionLanguage, CaptionStyle } from '../editor/model/types';

export type MediaKind = 'video' | 'audio' | 'image';
export type TrackKind = 'text' | 'video' | 'audio';
export type ClipKind = MediaKind | 'text' | 'color' | 'shape';

export interface MediaItem {
  id: string;
  kind: MediaKind;
  name: string;
  /** Object URL of the local file. */
  url: string;
  /** Length of the source. Images get a default length when placed. */
  duration: number;
  width?: number;
  height?: number;
  /** Small preview frame (data URL) for videos; images use their own URL. */
  thumb?: string;
  /** Loudness of the sound, 0 … 1, `peaksPerSecond` values per second of source. Missing until worked out (or for silent files). */
  peaks?: number[];
  peaksPerSecond?: number;
  /** File size in bytes, to find the same file again on another device. */
  size?: number;
  /**
   * The file is not on this device (a project opened from the account on another computer, or after
   * switching projects): `url` is empty until the user finds the file again.
   */
  missing?: boolean;
}

export type FontId = 'sans' | 'rounded' | 'serif' | 'impact' | 'mono';
/** A built-in font id, or the id of a font the user uploaded (see `customFonts.ts`). */
export type FontRef = FontId | (string & {});
export type TextAnimation = 'none' | 'fade' | 'pop' | 'slide' | 'typewriter' | 'zoom' | 'blur' | 'bounce';
export type TextAlign = 'left' | 'center' | 'right';
/** How a subtitle line shows its words: all at once, with the spoken word highlighted, or one word at a time. */
export type CaptionMode = 'line' | 'karaoke' | 'word';

export interface TextStyle {
  /** Size for a frame whose short side is 1080 px. */
  fontSize: number;
  font: FontRef;
  color: string;
  background: string | null;
  outline: boolean;
  /** Vertical position of the text centre, 0 (top) … 1 (bottom). */
  y: number;
  /** Horizontal anchor, 0 (left) … 1 (right): the left edge, centre or right edge of the text depending on `align`. */
  x: number;
  align: TextAlign;
  bold: boolean;
  animation: TextAnimation;
  captionMode?: CaptionMode;
  /** Colour of the spoken word in karaoke mode. */
  highlight?: string;
  /** Pro: the text is drawn behind the person in the video (see utils/subjectMask). */
  behindSubject?: boolean;
  /**
   * Subtitle lines styled like Caption Studio (same presets, templates and effects). When set, it
   * decides the look; `fontSize`, `x`, `y`, `align` and `behindSubject` above still decide size,
   * place and depth, so dragging and resizing on the preview keep working.
   */
  look?: SubtitleLook;
  /**
   * Which point of the caption box sits at (`x`, `y`), as in Caption Studio: e.g. 'bottom-center' puts
   * the box's bottom middle there. Without it the text's middle sits there (older text and subtitles).
   * `align` then only aligns the lines inside the box.
   */
  anchor?: AlignMatrix;
}

/** A Caption Studio style without what the video editor keeps in `TextStyle` (size, place, depth). */
export type SubtitleLook = Omit<CaptionStyle, 'fontSize' | 'positionX' | 'positionY' | 'alignMatrix' | 'textAlign' | 'behindSubject'>;

export type FilterPresetId =
  | 'none' | 'vivid' | 'warm' | 'cool' | 'bw' | 'noir' | 'sepia' | 'vintage' | 'fade' | 'dramatic' | 'cinematic';

export interface FilterSettings {
  preset: FilterPresetId;
  /** 1 = unchanged. */
  brightness: number;
  contrast: number;
  saturation: number;
  /** Blur in px for a 1080 px frame. */
  blur: number;
}

export type FitMode = 'contain' | 'cover';

/** Share of the source cut away on each side, 0 … 0.9. */
export interface Crop {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface Transform {
  fit: FitMode;
  /** 1 = fitted size. */
  scale: number;
  /** Centre offset as a share of half the frame, -1 … 1. */
  x: number;
  y: number;
  /** Degrees. */
  rotation: number;
  /** Mirror left-right. */
  flip: boolean;
  /** Mirror upside down. */
  flipV: boolean;
  opacity: number;
  crop: Crop;
}

/** Transform values that can change over time with keyframes. */
export type AnimProp = 'scale' | 'x' | 'y' | 'rotation' | 'opacity';
export const ANIM_PROPS: AnimProp[] = ['scale', 'x', 'y', 'rotation', 'opacity'];

/** A value at a time, in seconds from the clip's start. */
export interface Keyframe {
  t: number;
  v: number;
}
export type Keyframes = Partial<Record<AnimProp, Keyframe[]>>;

export type TransitionType =
  | 'none' | 'slide-left' | 'slide-right' | 'slide-up' | 'slide-down' | 'wipe-left' | 'wipe-right' | 'circle' | 'zoom-in' | 'zoom-out' | 'blur' | 'spin';

export interface Transition {
  type: TransitionType;
  duration: number;
}

export const TRANSITIONS: { id: TransitionType; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'slide-left', label: 'Slide left' },
  { id: 'slide-right', label: 'Slide right' },
  { id: 'slide-up', label: 'Slide up' },
  { id: 'slide-down', label: 'Slide down' },
  { id: 'wipe-left', label: 'Wipe left' },
  { id: 'wipe-right', label: 'Wipe right' },
  { id: 'circle', label: 'Circle' },
  { id: 'zoom-in', label: 'Zoom in' },
  { id: 'zoom-out', label: 'Zoom out' },
  { id: 'blur', label: 'Blur' },
  { id: 'spin', label: 'Spin' },
];

/**
 * A transition between two clips that touch on the same track: the earlier clip blends into the
 * later one. It is stored on the later clip and plays over the last `duration` seconds of the earlier
 * clip, while the later clip already runs underneath (its picture starts that much early).
 */
export type JoinType =
  | 'dissolve' | 'dip-black' | 'dip-white' | 'push-left' | 'push-right' | 'push-up' | 'push-down'
  | 'wipe-left' | 'wipe-right' | 'circle' | 'zoom-in' | 'zoom-out' | 'blur' | 'spin';

export interface JoinTransition {
  type: JoinType;
  duration: number;
}

export const JOINS: { id: JoinType; label: string }[] = [
  { id: 'dissolve', label: 'Dissolve' },
  { id: 'dip-black', label: 'Dip to black' },
  { id: 'dip-white', label: 'Flash white' },
  { id: 'push-left', label: 'Push left' },
  { id: 'push-right', label: 'Push right' },
  { id: 'push-up', label: 'Push up' },
  { id: 'push-down', label: 'Push down' },
  { id: 'wipe-left', label: 'Wipe left' },
  { id: 'wipe-right', label: 'Wipe right' },
  { id: 'circle', label: 'Circle' },
  { id: 'zoom-in', label: 'Zoom in' },
  { id: 'zoom-out', label: 'Zoom out' },
  { id: 'blur', label: 'Blur' },
  { id: 'spin', label: 'Spin' },
];

export const DEFAULT_JOIN: JoinTransition = { type: 'dissolve', duration: 0.6 };
export const MAX_JOIN_DURATION = 3;
/** Clips this close together count as touching. */
export const JOIN_TOLERANCE = 0.05;

/** Ready-made motion for a picture across the whole clip. */
export type MotionPreset = 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right' | 'pan-up' | 'pan-down' | 'ken-burns';

export const MOTION_PRESETS: { id: MotionPreset; label: string; hint: string }[] = [
  { id: 'zoom-in', label: 'Zoom in', hint: 'Slowly moves closer' },
  { id: 'zoom-out', label: 'Zoom out', hint: 'Starts close, pulls back' },
  { id: 'pan-left', label: 'Pan left', hint: 'Glides to the left' },
  { id: 'pan-right', label: 'Pan right', hint: 'Glides to the right' },
  { id: 'pan-up', label: 'Pan up', hint: 'Glides upwards' },
  { id: 'pan-down', label: 'Pan down', hint: 'Glides downwards' },
  { id: 'ken-burns', label: 'Ken Burns', hint: 'Zoom in while drifting' },
];

/** Keyframes for a motion preset over a clip `duration` seconds long, from the clip's current size. */
export function motionKeyframes(preset: MotionPreset, duration: number, base: number): Keyframes {
  const end = duration;
  const pan = 0.12;
  const zoomed = base * 1.25;
  switch (preset) {
    case 'zoom-in':
      return { scale: [{ t: 0, v: base }, { t: end, v: zoomed }] };
    case 'zoom-out':
      return { scale: [{ t: 0, v: zoomed }, { t: end, v: base }] };
    // Pans are enlarged a little so the edges stay out of view while the picture moves.
    case 'pan-left':
      return { scale: [{ t: 0, v: zoomed }], x: [{ t: 0, v: pan }, { t: end, v: -pan }] };
    case 'pan-right':
      return { scale: [{ t: 0, v: zoomed }], x: [{ t: 0, v: -pan }, { t: end, v: pan }] };
    case 'pan-up':
      return { scale: [{ t: 0, v: zoomed }], y: [{ t: 0, v: pan }, { t: end, v: -pan }] };
    case 'pan-down':
      return { scale: [{ t: 0, v: zoomed }], y: [{ t: 0, v: -pan }, { t: end, v: pan }] };
    case 'ken-burns':
      return {
        scale: [{ t: 0, v: base * 1.05 }, { t: end, v: base * 1.3 }],
        x: [{ t: 0, v: -0.05 }, { t: end, v: 0.08 }],
        y: [{ t: 0, v: 0.04 }, { t: end, v: -0.05 }],
      };
  }
}

/** Green screen: pixels close to `color` become see-through. */
export interface ChromaKey {
  enabled: boolean;
  color: string;
  /** 0 … 1: how far from the key colour a pixel can be and still be removed. */
  similarity: number;
  /** 0 … 1: width of the soft edge past `similarity`. */
  smoothness: number;
  /** Takes the green (or blue) tint off edges. */
  spill: boolean;
}

/** Solid colour, or a diagonal gradient when `to` is set. */
export interface Fill {
  from: string;
  to: string | null;
}

/**
 * What fills the frame around a picture that doesn't cover it (a 9:16 phone video in a 16:9
 * project, say) instead of black bars: a blurred, darkened copy of the picture itself, a colour
 * or gradient, or another picture from the library.
 */
export type Backdrop =
  | { kind: 'blur'; /** 0 … 1 */ blur: number; /** Darkening, 0 … 0.8. */ dim: number }
  | { kind: 'color'; fill: Fill }
  | { kind: 'image'; mediaId: string; /** 0 = sharp … 1 */ blur: number; dim: number };

export const DEFAULT_BLUR_BACKDROP: Backdrop = { kind: 'blur', blur: 0.6, dim: 0.25 };

/** A full-size picture showing bars (fitted, with another shape than the frame) and no background behind it yet. */
export function needsBackdrop(clip: Clip, media: MediaItem | undefined, frameRatio: number): boolean {
  return !clip.backdrop && clip.transform.fit === 'contain' && mismatchesFrame(clip, media, frameRatio);
}

/** Shapes drawn on the video (arrows, highlight rings, stickers…). The last group is part of Pro. */
export type ShapeType =
  | 'rect' | 'rounded' | 'circle' | 'triangle' | 'line' | 'arrow'
  | 'star' | 'heart' | 'bubble' | 'burst' | 'play' | 'pin' | 'tick' | 'cross';

export const PRO_SHAPES: ReadonlySet<ShapeType> = new Set<ShapeType>(['star', 'heart', 'bubble', 'burst', 'play', 'pin', 'tick', 'cross']);
export const isProShape = (type: ShapeType) => PRO_SHAPES.has(type);

export const SHAPE_TYPES: { id: ShapeType; label: string }[] = [
  { id: 'rect', label: 'Rectangle' },
  { id: 'rounded', label: 'Rounded box' },
  { id: 'circle', label: 'Circle' },
  { id: 'triangle', label: 'Triangle' },
  { id: 'line', label: 'Line' },
  { id: 'arrow', label: 'Arrow' },
  { id: 'star', label: 'Star' },
  { id: 'heart', label: 'Heart' },
  { id: 'bubble', label: 'Speech bubble' },
  { id: 'burst', label: 'Burst badge' },
  { id: 'play', label: 'Play button' },
  { id: 'pin', label: 'Location pin' },
  { id: 'tick', label: 'Tick' },
  { id: 'cross', label: 'Cross' },
];

/** How a shape comes in: once at the start (pop, wipe…) or all the time (pulse, spin). */
export type ShapeAnimation = 'none' | 'fade' | 'pop' | 'wipe' | 'pulse' | 'spin';

export const SHAPE_ANIMATIONS: { id: ShapeAnimation; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'fade', label: 'Fade' },
  { id: 'pop', label: 'Pop' },
  { id: 'wipe', label: 'Wipe' },
  { id: 'pulse', label: 'Pulse' },
  { id: 'spin', label: 'Spin' },
];

export interface ShapeStyle {
  type: ShapeType;
  /** Inside colour; null leaves the inside see-through (an outline only). */
  fill: string | null;
  /** Outline colour; null for no outline. */
  stroke: string | null;
  /** Outline thickness, for a frame whose short side is 1080 px. */
  strokeWidth: number;
  /** Size for a frame whose short side is 1080 px (the clip's Size and Rotate apply on top). */
  width: number;
  height: number;
  animation: ShapeAnimation;
  /** A soft drop shadow, so the shape stands out on busy video. */
  shadow?: boolean;
}

export const DEFAULT_SHAPE: ShapeStyle = {
  type: 'rect', fill: '#f97316', stroke: null, strokeWidth: 10, width: 360, height: 360, animation: 'pop',
};

/** A news bar (ticker): text scrolling through a full-width bar, words in *stars* highlighted. */
export interface TickerStyle {
  /** Colour of the bar. */
  bar: string;
  /** A box at the start of the bar ("BREAKING", "LIVE"…); empty for none. */
  label: string;
  /** Colour of the label box (its text uses the bar's text colour). */
  labelColor: string;
  /** Colour of the words marked with *stars*. */
  highlight: string;
  /** Scrolling speed, in pixels a second for a frame whose short side is 1080 px. */
  speed: number;
  /** Which way the words move: 'left' (in from the right, the usual news look) or 'right'. */
  direction: 'left' | 'right';
  /** Bar height, for a frame whose short side is 1080 px. */
  height: number;
  /** Shown now and then instead of all the time: `show` seconds out of every `every` seconds. */
  repeat?: TickerRepeat | null;
}

export interface TickerRepeat {
  /** Seconds the bar stays up each time. */
  show: number;
  /** Seconds from one showing to the next (at least `show`). */
  every: number;
}

/**
 * Seconds the news has been scrolling at `t` (in clip time from its start), or null while a
 * repeating bar is hidden. Each showing starts the news again from the edge.
 */
export function tickerLocalTime(ticker: TickerStyle, sinceStart: number): number | null {
  const t = Math.max(0, sinceStart);
  const r = ticker.repeat;
  if (!r || r.every <= r.show) return t;
  const into = t % r.every;
  return into < r.show ? into : null;
}

export const DEFAULT_TICKER: TickerStyle = {
  bar: '#111827', label: 'BREAKING', labelColor: '#dc2626', highlight: '#facc15', speed: 160, direction: 'left', height: 96,
};

/** Splits ticker text into plain and highlighted (*marked*) pieces; new lines become separate stories. */
export function tickerSegments(text: string): { text: string; marked: boolean }[] {
  const joined = text.split('\n').map((l) => l.trim()).filter(Boolean).join('   •   ');
  const out: { text: string; marked: boolean }[] = [];
  joined.split('*').forEach((piece, i) => {
    if (piece) out.push({ text: piece, marked: i % 2 === 1 });
  });
  return out;
}

export interface Clip {
  id: string;
  trackId: string;
  kind: ClipKind;
  /** Source media, for video, audio and image clips. */
  mediaId?: string;
  /** Where the clip starts on the timeline. */
  start: number;
  /** How long it plays on the timeline. */
  duration: number;
  /** In-point inside the source, in source seconds. */
  offset: number;
  /** Playback speed (video and audio): 2 plays the source twice as fast. */
  speed: number;
  /** 0 … 1; video and audio clips. */
  volume: number;
  /** Silences this one clip (video and audio clips), keeping its volume for when it is unmuted. */
  muted?: boolean;
  fadeIn: number;
  fadeOut: number;
  filter: FilterSettings;
  transform: Transform;
  /** Animated transform values; a property with keyframes ignores its `transform` value. */
  keyframes: Keyframes;
  transitionIn: Transition;
  transitionOut: Transition;
  /** Transition from the clip that ends where this one starts, on the same track (see `JoinTransition`). */
  join?: JoinTransition;
  chroma: ChromaKey;
  /** Voice clean-up (hum and hiss filters plus a leveller), video and audio clips. */
  denoise: boolean;
  text?: string;
  style?: TextStyle;
  /** Text clips shown as a scrolling news bar. */
  ticker?: TickerStyle;
  fill?: Fill;
  shape?: ShapeStyle;
  /** Shown on the timeline for colour and shape clips. */
  label?: string;
  /** Subtitle lines: the caption's language (Sinhala, English or mixed), as in Caption Studio. */
  language?: CaptionLanguage;
  /** Subtitle lines: the text as first imported (a script) or transcribed (speech), to check and restore. */
  original?: { text: string; from: 'script' | 'speech' };
  /** Subtitle lines: the key word picked for styles with a bigger key word (false: none; unset: the longest word). */
  keyWord?: KeyWordChoice;
  /** Spoken words of a subtitle, in seconds from the clip's start. Dropped when the text is edited. */
  words?: ClipWord[];
  /** Shake correction for a video clip, when it has been stabilized. */
  stabilize?: Stabilization;
  /** Fills the bars around a video or picture that doesn't cover the frame (see `Backdrop`). */
  backdrop?: Backdrop;
}

/**
 * How far to move the picture to cancel camera shake, as a share of its size, sampled `rate`
 * times a second of source time starting at source time `from`.
 */
export interface Stabilization {
  from: number;
  rate: number;
  dx: number[];
  dy: number[];
}

/** Stabilized pictures are enlarged this much so the moved edges stay out of view. */
export const STABILIZE_ZOOM = 1.08;

export interface ClipWord {
  text: string;
  t: number;
  e: number;
}

export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  muted: boolean;
  hidden: boolean;
  /** A track of generated subtitles (styled and translated together). */
  subtitles?: boolean;
}

export type AspectRatio = '16:9' | '9:16' | '1:1' | '4:5';

export const ASPECTS: { value: AspectRatio; label: string; ratio: number }[] = [
  { value: '16:9', label: '16:9 Landscape', ratio: 16 / 9 },
  { value: '9:16', label: '9:16 Reels / Shorts', ratio: 9 / 16 },
  { value: '1:1', label: '1:1 Square', ratio: 1 },
  { value: '4:5', label: '4:5 Portrait', ratio: 4 / 5 },
];

export const IMAGE_DEFAULT_DURATION = 5;
export const TEXT_DEFAULT_DURATION = 3;
export const MIN_CLIP_DURATION = 0.1;
export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
export const MIN_SPEED = 0.1;
export const MAX_SPEED = 10;

export const DEFAULT_FILTER: FilterSettings = { preset: 'none', brightness: 1, contrast: 1, saturation: 1, blur: 0 };
export const NO_CROP: Crop = { top: 0, right: 0, bottom: 0, left: 0 };
export const DEFAULT_TRANSFORM: Transform = {
  fit: 'contain', scale: 1, x: 0, y: 0, rotation: 0, flip: false, flipV: false, opacity: 1, crop: NO_CROP,
};
export const NO_TRANSITION: Transition = { type: 'none', duration: 0.6 };
export const DEFAULT_CHROMA: ChromaKey = { enabled: false, color: '#00ff00', similarity: 0.5, smoothness: 0.1, spill: true };
export const DEFAULT_TEXT_STYLE: TextStyle = {
  fontSize: 56, font: 'sans', color: '#ffffff', background: null, outline: false, y: 0.82, x: 0.5, align: 'center', bold: true, animation: 'fade',
};

export const FONTS: { id: FontId; label: string; css: string }[] = [
  { id: 'sans', label: 'Sans', css: '"Inter", "Noto Sans Sinhala", system-ui, sans-serif' },
  { id: 'rounded', label: 'Rounded', css: '"Nunito", "Arial Rounded MT Bold", "Noto Sans Sinhala", system-ui, sans-serif' },
  { id: 'serif', label: 'Serif', css: 'Georgia, "Noto Serif Sinhala", "Times New Roman", serif' },
  { id: 'impact', label: 'Impact', css: 'Impact, "Arial Black", "Noto Sans Sinhala", sans-serif' },
  { id: 'mono', label: 'Mono', css: 'ui-monospace, Menlo, Consolas, "Noto Sans Sinhala", monospace' },
];

/** CSS font stack for a built-in or uploaded font (uploaded fonts are registered under their id). */
export const fontCss = (id: FontRef) =>
  FONTS.find((f) => f.id === id)?.css ?? (id.startsWith('custom-') ? `"${id}", "Noto Sans Sinhala", system-ui, sans-serif` : FONTS[0]!.css);

/** Which track kind a clip lives on. */
export const trackKindFor = (kind: ClipKind): TrackKind => (kind === 'text' ? 'text' : kind === 'audio' ? 'audio' : 'video');

export const clipEnd = (clip: Clip) => clip.start + clip.duration;

/** Clips with a time-based source can't run past its end. */
export const hasSource = (clip: Clip) => clip.kind === 'video' || clip.kind === 'audio';

/** Longest timeline length the clip can have from its current in-point. */
export function sourceLimit(clip: Clip, media: MediaItem | undefined): number {
  if (!media || !hasSource(clip)) return Infinity;
  return (media.duration - clip.offset) / clip.speed;
}

/** Source time shown at timeline time `t`. */
export const sourceTime = (clip: Clip, t: number) => clip.offset + (t - clip.start) * clip.speed;

/** 0 … 1 multiplier from the clip's fade in / fade out at timeline time `t`. */
export function fadeLevel(clip: Clip, t: number): number {
  let level = 1;
  if (clip.fadeIn > 0) level = Math.min(level, (t - clip.start) / clip.fadeIn);
  if (clip.fadeOut > 0) level = Math.min(level, (clipEnd(clip) - t) / clip.fadeOut);
  return Math.max(0, Math.min(1, level));
}

/** Clips that can blend into each other (not sound). */
export const canJoin = (clip: Clip) => clip.kind !== 'audio';

/** The clip that ends where `clip` starts on the same track, if any. */
export function joinPartner(clips: Clip[], clip: Clip): Clip | undefined {
  if (!canJoin(clip)) return undefined;
  let found: Clip | undefined;
  for (const c of clips) {
    if (c.id === clip.id || c.trackId !== clip.trackId || !canJoin(c)) continue;
    if (Math.abs(clipEnd(c) - clip.start) <= JOIN_TOLERANCE && c.start < clip.start && (!found || c.start > found.start)) found = c;
  }
  return found;
}

/** How long the transition into `clip` really runs (0 for none): never longer than the clip before it. */
export function joinLength(clips: Clip[], clip: Clip): number {
  if (!clip.join || clip.join.duration <= 0) return 0;
  const from = joinPartner(clips, clip);
  if (!from) return 0;
  return Math.min(clip.join.duration, from.duration, MAX_JOIN_DURATION);
}

/** Pairs of touching clips on a track, earlier one first. */
export function trackJoints(clips: Clip[], trackId: string): [Clip, Clip][] {
  const list = clips.filter((c) => c.trackId === trackId && canJoin(c));
  const out: [Clip, Clip][] = [];
  for (const b of list) {
    const a = joinPartner(list, b);
    if (a) out.push([a, b]);
  }
  return out;
}

const easeInOut = (p: number) => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2);

/** Value of a keyframed property at `rel` seconds into the clip (eased between keys, held before the first and after the last). */
export function keyframeValue(keys: Keyframe[], rel: number): number {
  const first = keys[0]!;
  if (keys.length === 1 || rel <= first.t) return first.v;
  const last = keys[keys.length - 1]!;
  if (rel >= last.t) return last.v;
  const i = keys.findIndex((k) => k.t > rel);
  const a = keys[i - 1]!;
  const b = keys[i]!;
  return a.v + (b.v - a.v) * easeInOut((rel - a.t) / (b.t - a.t));
}

/** The transform at timeline time `t`, with keyframes applied. */
export function transformAt(clip: Clip, t: number): Transform {
  let out = clip.transform;
  for (const prop of ANIM_PROPS) {
    const keys = clip.keyframes[prop];
    if (keys?.length) {
      if (out === clip.transform) out = { ...out };
      out[prop] = keyframeValue(keys, t - clip.start);
    }
  }
  return out;
}

/** Two keyframes closer than this (one frame at 30 fps) are the same key. */
export const KEY_EPSILON = 1 / 60;

/** Adds or replaces the key at `t`, keeping the list sorted. */
export function withKeyframe(keys: Keyframe[] | undefined, t: number, v: number): Keyframe[] {
  const rest = (keys ?? []).filter((k) => Math.abs(k.t - t) > KEY_EPSILON);
  return [...rest, { t, v }].sort((a, b) => a.t - b.t);
}

/** Splits keyframes at `at` seconds into the clip: both halves keep the value at the cut, so the motion carries on. */
export function splitKeyframes(keyframes: Keyframes, at: number): [Keyframes, Keyframes] {
  const left: Keyframes = {};
  const right: Keyframes = {};
  for (const prop of ANIM_PROPS) {
    const keys = keyframes[prop];
    if (!keys?.length) continue;
    const v = keyframeValue(keys, at);
    left[prop] = withKeyframe(keys.filter((k) => k.t < at), at, v);
    right[prop] = withKeyframe(keys.filter((k) => k.t > at).map((k) => ({ t: k.t - at, v: k.v })), 0, v);
  }
  return [left, right];
}

/** Maps every key time through `fn` (shift after a trim, stretch after a speed change). */
export function retimeKeyframes(keyframes: Keyframes, fn: (t: number) => number): Keyframes {
  const out: Keyframes = {};
  for (const prop of ANIM_PROPS) {
    const keys = keyframes[prop];
    if (keys) out[prop] = keys.map((k) => ({ t: fn(k.t), v: k.v }));
  }
  return out;
}

/**
 * Index of the word being spoken `rel` seconds into a text clip. Uses the clip's word timings when
 * they match its words, otherwise spreads the words over the clip by their length.
 */
export function spokenWordIndex(clip: Clip, tokens: string[], rel: number): number {
  if (tokens.length === 0) return -1;
  const words = clip.words;
  if (words && words.length === tokens.length) {
    let index = 0;
    for (let i = 0; i < words.length; i++) if (rel >= words[i]!.t) index = i;
    return index;
  }
  const total = tokens.reduce((n, w) => n + w.length + 1, 0);
  let at = 0;
  for (let i = 0; i < tokens.length; i++) {
    at += tokens[i]!.length + 1;
    if ((at / total) * clip.duration > rel) return i;
  }
  return tokens.length - 1;
}

/** Gaps shorter than this aren't worth a button. */
export const MIN_GAP = 0.05;

/** Empty stretches on a track before and between its clips, as [from, to). */
export function trackGaps(clips: Clip[], trackId: string): [number, number][] {
  const gaps: [number, number][] = [];
  let cursor = 0;
  for (const c of clips.filter((x) => x.trackId === trackId).sort((a, b) => a.start - b.start)) {
    if (c.start - cursor > MIN_GAP) gaps.push([cursor, c.start]);
    cursor = Math.max(cursor, clipEnd(c));
  }
  return gaps;
}

export function formatTime(seconds: number, withFraction = true): string {
  const safe = Math.max(0, seconds);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  const base = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  if (!withFraction) return base;
  return `${base}.${String(Math.floor((safe % 1) * 10))}`;
}

let counter = 0;
export const uid = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(counter++).toString(36)}`;

/** Width ÷ height of a picture clip as drawn (after its crop and a quarter turn), or null when unknown. */
export function clipPictureRatio(clip: Clip, media: MediaItem | undefined): number | null {
  if ((clip.kind !== 'video' && clip.kind !== 'image') || !media?.width || !media?.height) return null;
  const { crop, rotation } = clip.transform;
  const w = media.width * Math.max(0.01, 1 - crop.left - crop.right);
  const h = media.height * Math.max(0.01, 1 - crop.top - crop.bottom);
  const sideways = Math.abs(Math.round(rotation / 90)) % 2 === 1 && Math.abs(rotation % 90) < 1e-6;
  return sideways ? h / w : w / h;
}

/** Shapes closer than this (3 %) count as the same: no bars worth cropping away. */
export const RATIO_TOLERANCE = 0.03;

/**
 * A full-size picture clip whose shape differs from the frame, so "Fit" leaves black bars.
 * Clips made deliberately small (picture-in-picture) are left alone.
 */
export function mismatchesFrame(clip: Clip, media: MediaItem | undefined, frameRatio: number): boolean {
  const ratio = clipPictureRatio(clip, media);
  return ratio !== null && clip.transform.scale >= 0.9 && Math.abs(ratio / frameRatio - 1) > RATIO_TOLERANCE;
}

/**
 * The centre offset (`x` or `y`, see Transform) that lines a filled ("cover") picture up with
 * one edge of the frame: 'start' = left / top, 'end' = right / bottom.
 */
export function coverAnchor(ratio: number, frameRatio: number, where: 'start' | 'centre' | 'end'): { axis: 'x' | 'y'; value: number } {
  const axis = ratio > frameRatio ? 'x' : 'y';
  // How much bigger than the frame the picture is along the cropped side, minus the frame itself.
  const spare = (axis === 'x' ? ratio / frameRatio : frameRatio / ratio) - 1;
  return { axis, value: where === 'centre' ? 0 : where === 'start' ? spare : -spare };
}

/** "16:9" for common shapes, otherwise "landscape" / "portrait" / "square". */
export function ratioLabel(ratio: number): string {
  const known: [number, string][] = [[16 / 9, '16:9'], [9 / 16, '9:16'], [1, '1:1'], [4 / 5, '4:5'], [4 / 3, '4:3'], [3 / 4, '3:4'], [21 / 9, '21:9']];
  const hit = known.find(([r]) => Math.abs(ratio / r - 1) < RATIO_TOLERANCE);
  return hit ? hit[1] : ratio > 1 ? 'landscape' : ratio < 1 ? 'portrait' : 'square';
}
