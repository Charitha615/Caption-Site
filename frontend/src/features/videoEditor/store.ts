import { create } from 'zustand';
import { forgetDecodedAudio } from './ai/timelineAudio';
import { forgetFilmstrip } from './filmstrip';
import { forgetCustomFonts, type CustomFont } from './customFonts';
import { detectLanguage, findSplitOffset } from '../editor/utils/unicode';
import { lookOf, presetStyle } from './subtitleLook';
import { useUsageStore } from '../../stores/usageStore';
import {
  DEFAULT_CHROMA, DEFAULT_FILTER, DEFAULT_TEXT_STYLE, DEFAULT_TICKER, DEFAULT_TRANSFORM, IMAGE_DEFAULT_DURATION, KEY_EPSILON, MIN_CLIP_DURATION,
  NO_TRANSITION, TEXT_DEFAULT_DURATION, DEFAULT_JOIN,
  clipEnd, joinPartner, motionKeyframes, type JoinTransition, type MotionPreset, hasSource, retimeKeyframes, sourceLimit, splitKeyframes, trackKindFor, transformAt, uid, withKeyframe,
  type AnimProp, type AspectRatio, type ChromaKey, type Clip, type Fill, type FilterSettings, type Keyframes, type MediaItem,
  type ClipWord, type Stabilization, type TextStyle, type TickerStyle, type Track, type TrackKind, type Transform, type Transition,
  DEFAULT_SHAPE, type ShapeStyle,
  ASPECTS, DEFAULT_BLUR_BACKDROP, needsBackdrop, type Backdrop,
} from './model';

/** A subtitle line to place: timeline seconds, with optional word timings (also timeline seconds). */
export interface SubtitleLine {
  start: number;
  end: number;
  text: string;
  words?: { word: string; start: number; end: number }[];
  /** This line's own style, over the track's (kept when lines are put back, e.g. "keep and add"). */
  style?: Partial<TextStyle>;
  language?: Clip['language'];
  /** The text as first imported or transcribed (for "Restore original"). */
  original?: Clip['original'];
  /** The key word picked for this line (see Clip.keyWord). */
  keyWord?: Clip['keyWord'];
}

/** A style change: the same for every line, or worked out from each line's own style. */
export type StylePatch = Partial<TextStyle> | ((style: TextStyle) => Partial<TextStyle>);
const restyle = (style: TextStyle, patch: StylePatch): TextStyle => ({ ...style, ...(typeof patch === 'function' ? patch(style) : patch) });

/** Shortest subtitle line the line tools make, and the length of a new one. */
const MIN_SUBTITLE = 0.2;
const DEFAULT_SUBTITLE = 2;

/**
 * New subtitles: white with a black outline at the bottom centre, drawn with Caption Studio's look
 * (so every style control works on them, as in the studio). The older fields stay for older code.
 */
/**
 * How new subtitle lines start: the Line Karaoke preset (white bold text, black outline, the spoken
 * word turns yellow, no fade in or out). Karaoke is Pro, so Free plans get the same look with the
 * whole line in white, which they can export.
 */
export function subtitleStyle(): Partial<TextStyle> {
  const pro = !!useUsageStore.getState().usage?.features?.premium_styles;
  const look = lookOf(presetStyle('linekaraoke'));
  return {
    fontSize: 58, x: 0.5, y: 0.92, anchor: 'bottom-center', align: 'center', outline: true, bold: true, animation: 'none', captionMode: 'line', highlight: '#facc15',
    look: pro ? look : { ...look, preset: 'custom', animation: 'none' },
  };
}

/** The part of the state that undo / redo restores. */
interface Snapshot {
  tracks: Track[];
  clips: Clip[];
  /** Kept only by steps that change the frame shape too (reframing, making a Short). */
  aspect?: AspectRatio;
}

/** A video clip's new framing from auto-reframe: its transform and the keyframes that follow the speaker. */
export interface ReframePlan {
  transform: Partial<Transform>;
  keyframes: Keyframes;
}

/** A spoken word to cut out of a subtitle line: the line and the word's position in it. */
export interface WordCut {
  clipId: string;
  index: number;
}

const HISTORY_LIMIT = 100;
/** Slider drags send many updates; changes to one clip this close together share one undo step. */
const EDIT_MERGE_MS = 800;

const defaultTracks = (): Track[] => [
  { id: 'track-text', kind: 'text', name: 'Text', muted: false, hidden: false },
  { id: 'track-video', kind: 'video', name: 'Video', muted: false, hidden: false },
  { id: 'track-audio', kind: 'audio', name: 'Audio', muted: false, hidden: false },
];

export interface ClipPatch {
  text?: string;
  language?: Clip['language'];
  keyWord?: Clip['keyWord'];
  volume?: number;
  speed?: number;
  fadeIn?: number;
  fadeOut?: number;
  label?: string;
  style?: Partial<TextStyle>;
  ticker?: Partial<TickerStyle>;
  filter?: Partial<FilterSettings>;
  transform?: Partial<Transform>;
  /** Replaces the background around the picture; null removes it. */
  backdrop?: Backdrop | null;
  fill?: Partial<Fill>;
  shape?: Partial<ShapeStyle>;
  /** Replaces the keyframes of the properties it names (an empty list removes them). */
  keyframes?: Keyframes;
  transitionIn?: Partial<Transition>;
  transitionOut?: Partial<Transition>;
  /** Transition from the clip before; null removes it. */
  join?: Partial<JoinTransition> | null;
  chroma?: Partial<ChromaKey>;
  denoise?: boolean;
  /** Shake correction for a video clip; null turns it off. */
  stabilize?: Stabilization | null;
}

export interface VideoEditorState extends Snapshot {
  name: string;
  /** The copy of this project saved to the account, once it has one. */
  projectUuid: string | null;
  aspect: AspectRatio;
  media: MediaItem[];
  /** Fonts the user uploaded this session. */
  fonts: CustomFont[];
  playhead: number;
  playing: boolean;
  /** Timeline zoom in pixels per second. */
  zoom: number;
  snap: boolean;
  /** The clip the panels show (the last one picked). */
  selectedId: string | null;
  /** Every selected clip (Shift / Ctrl / ⌘-click or a box drag); includes `selectedId`. */
  selectedIds: string[];
  past: Snapshot[];
  future: Snapshot[];

  setName: (name: string) => void;
  setProjectUuid: (uuid: string | null) => void;
  /** Gives a missing media item its file again (found on this device). */
  relinkMedia: (id: string, found: Pick<MediaItem, 'url'> & Partial<MediaItem>) => void;
  setAspect: (aspect: AspectRatio) => void;
  /**
   * Changes the frame shape as one undo step. Full-size videos and pictures that now leave bars get a
   * blurred copy of themselves behind them (unless `backgrounds` is false). Returns how many got one.
   */
  changeAspect: (aspect: AspectRatio, backgrounds?: boolean) => number;
  addMedia: (item: MediaItem) => void;
  removeMedia: (id: string) => void;
  /** Stores the waveform of a media item once it has been worked out. */
  setMediaPeaks: (id: string, peaks: number[], peaksPerSecond: number) => void;
  addFont: (font: CustomFont) => void;
  setPlayhead: (time: number) => void;
  setPlaying: (playing: boolean) => void;
  setZoom: (zoom: number) => void;
  toggleSnap: () => void;
  select: (id: string | null) => void;
  /** Adds the clip to the selection, or takes it out if it is already in. */
  toggleSelect: (id: string) => void;
  /** Selects exactly these clips (the last becomes the one the panels show). */
  selectMany: (ids: string[]) => void;
  /** Live move of several clips during a drag, to these start times (no history entry; call `commit` first). */
  setClipStarts: (starts: Record<string, number>) => void;

  /** Saves the current tracks and clips for undo. Call once before a change (or a drag). */
  commit: () => void;
  undo: () => void;
  redo: () => void;

  /** Places media on the timeline: on the given track and time, or after the last clip of the first fitting track. */
  addMediaClip: (mediaId: string, at?: { trackId?: string; start?: number; freeTrack?: boolean; volume?: number; fadeOut?: number }) => void;
  /** Adds text at the playhead, on a text track that is free there (a new one if needed). */
  addTextClip: (text: string, style?: Partial<TextStyle>, duration?: number) => void;
  /** Faint text over the whole video, from the start to the end (or the default length when empty). */
  addWatermark: (text: string, style?: Partial<TextStyle>, opacity?: number) => void;
  /** Adds a scrolling news bar from the playhead to the end of the video (at least 10 seconds). */
  addTicker: (text: string, ticker?: Partial<TickerStyle>, style?: Partial<TextStyle>) => void;
  /** Adds a colour or gradient at the playhead, on a video track that is free there (a new one if needed). */
  addColorClip: (fill: Fill, label: string, duration?: number) => void;
  /** A background with a title over it, as one undo step. */
  addTitleCard: (fill: Fill, label: string, text: string, style?: Partial<TextStyle>, duration?: number) => void;
  /** Adds a shape at the playhead, on the top video track (a new one when it is busy there), so it shows over the video. */
  addShapeClip: (shape: Partial<ShapeStyle>, label: string, duration?: number) => void;
  /** Live update while dragging (no history entry; call `commit` first). */
  moveClip: (id: string, start: number, trackId?: string) => void;
  trimClip: (id: string, edge: 'start' | 'end', time: number) => void;
  /** Places a text clip (e.g. a news bar) from `start` to `end`, as one undo step. */
  setTextSpan: (id: string, start: number, end: number) => void;
  updateClip: (id: string, patch: ClipPatch) => void;
  /** Applies the same change to every clip of the given kinds (e.g. a filter to all pictures). */
  updateAll: (kinds: Clip['kind'][], patch: ClipPatch) => void;
  /** Applies one patch to these clips as a single undo step. */
  updateClips: (ids: string[], patch: ClipPatch) => void;
  splitAtPlayhead: () => void;
  /** Sets `prop` at the playhead as a keyframe (the playhead is clamped into the clip). */
  setKeyframe: (id: string, prop: AnimProp, value: number) => void;
  /** Removes the keyframe of `prop` at the playhead. */
  removeKeyframe: (id: string, prop: AnimProp) => void;
  /** Removes all keyframes (or those of one property), keeping the value under the playhead. */
  clearKeyframes: (id: string, prop?: AnimProp) => void;
  /** A slow zoom across the whole clip (the "Ken Burns" look). */
  addZoomMotion: (id: string, direction: 'in' | 'out') => void;
  /** Gives a picture ready-made motion across the whole clip (zoom, pan…), replacing its size and position keyframes. */
  addMotion: (id: string, preset: MotionPreset) => void;
  /**
   * Sets (or with null removes) the transition from the clip that ends where this one starts. Adding one
   * clears the fades and in/out transitions at that cut, which would otherwise dip to black.
   */
  setJoin: (id: string, join: Partial<JoinTransition> | null) => void;
  /** The same transition (or none) at every cut between touching clips, as one undo step. */
  setJoinEverywhere: (join: JoinTransition | null) => void;
  /** Mutes or unmutes one clip's sound. */
  toggleClipMute: (id: string) => void;
  /** Copies a video clip's sound to its own audio clip and silences the video clip. */
  detachAudio: (id: string) => void;
  /**
   * Puts subtitle lines on a subtitles track as one undo step. Replaces the clips of `replaceTrackId`
   * when given; otherwise uses a new track (hiding other subtitle tracks). Returns the track id.
   */
  setSubtitles: (lines: SubtitleLine[], opts?: { name?: string; style?: Partial<TextStyle>; replaceTrackId?: string }) => string;
  /**
   * Restyles every clip on a subtitles track (all subtitle tracks when no id is given). Calls with the
   * same `mergeKey` close together (a slider drag) share one undo step.
   */
  /** Deletes every line of a subtitles track, and the track (one undo step). Another subtitles track shows instead. */
  deleteSubtitles: (trackId: string) => void;
  styleSubtitles: (style: StylePatch, trackId?: string, mergeKey?: string) => void;
  /** Restyles some subtitle lines only (see `styleSubtitles` for `mergeKey`). */
  styleLines: (ids: string[], style: StylePatch, mergeKey?: string) => void;
  /** Gives each subtitle line its own style and key word, in one undo step (auto-style). False when none of them exist any more. */
  styleEachLine: (lines: { id: string; style: Partial<TextStyle>; keyWord: Clip['keyWord'] }[]) => boolean;
  /** A new empty-ish subtitle line at `at` on a subtitles track, in the gap there (styled like its lines). Returns its id. */
  addSubtitleLine: (trackId: string, at: number, text?: string) => string | null;
  /** Splits a subtitle line at `at`, sharing its text (and word timings) between the two parts. */
  splitSubtitleLine: (id: string, at: number) => void;
  /** Joins a subtitle line with the next one on its track. */
  mergeSubtitleWithNext: (id: string) => void;
  /** A copy of a subtitle line right after it, in the gap before the next line. Returns false when there is no room. */
  duplicateSubtitleLine: (id: string) => boolean;
  /** Sets a subtitle line's start and end, kept between its neighbours on the track. */
  setSubtitleTiming: (id: string, start: number, end: number) => void;
  /** Moves a subtitle line earlier or later (by seconds), within the gaps around it. */
  nudgeSubtitleLine: (id: string, by: number) => void;
  /** Cuts these time ranges out of every track and closes the gaps (silence removal, keeping highlights). */
  removeRanges: (ranges: [number, number][]) => void;
  /**
   * Cuts spoken words (fillers, repeats) out of the video: the words leave their subtitle lines and
   * the time ranges leave every track, as one undo step.
   */
  removeWords: (words: WordCut[], ranges: [number, number][]) => void;
  /** Sets the frame shape and the new framing of video clips (auto-reframe), as one undo step. */
  applyReframe: (aspect: AspectRatio, plans: Record<string, ReframePlan>) => void;
  /**
   * Turns the timeline into one Short: keeps only [from, to), sets the frame shape, applies reframe
   * plans (worked out on `cutToRange` of the same range) and adds a hook title at the top. One undo step.
   */
  makeShort: (range: [number, number], aspect: AspectRatio, plans: Record<string, ReframePlan>, hook?: string) => void;
  /** Points a clip at another media item with the same timing (e.g. a cleaned-up recording), optionally from a new in-point. */
  replaceClipMedia: (id: string, mediaId: string, offset?: number) => void;
  /** Adds text clips one after another (e.g. a script) as one undo step, each on a text track free at its time. */
  addTextSequence: (items: { text: string; start: number; duration: number }[], style?: Partial<TextStyle>) => void;
  deleteSelected: () => void;
  /** Deletes the selected clip and pulls later clips on its track left to close the hole. */
  rippleDeleteSelected: () => void;
  duplicateSelected: () => void;
  /** Packs the clips of a track (the given one, else the selected clip's, else the main video track) one after another from 0. */
  closeGaps: (trackId?: string) => void;
  /**
   * Adds a track (no history entry; call `commit` first). By default visual tracks go above the others
   * of their kind and audio at the bottom; 'top' / 'bottom' put it above or below every track of its kind
   * ('top' of a visual kind means above everything, so it is drawn in front).
   */
  addTrack: (kind: TrackKind, place?: 'top' | 'bottom') => string;
  /** Removes an empty track (keeping at least one track of each kind). */
  removeTrack: (id: string) => void;
  /** Live move of a dragged clip onto a new track above or below the others (no history entry; call `commit` first). */
  moveClipToNewTrack: (id: string, place: 'top' | 'bottom') => void;
  /** Closes the empty gap [from, to) on a track: later clips on that track slide left. */
  closeGap: (trackId: string, from: number, to: number) => void;
  toggleTrack: (id: string, key: 'muted' | 'hidden') => void;
  reset: () => void;
  /** Removes every clip and extra track but keeps the imported media, fonts and settings (can be undone). */
  clearTimeline: () => void;
}

export const totalDuration = (clips: Clip[]) => clips.reduce((max, clip) => Math.max(max, clipEnd(clip)), 0);

const newClip = (fields: Pick<Clip, 'trackId' | 'kind' | 'start' | 'duration'> & Partial<Clip>): Clip => ({
  id: uid('clip'),
  offset: 0,
  speed: 1,
  volume: 1,
  fadeIn: 0,
  fadeOut: 0,
  filter: { ...DEFAULT_FILTER },
  transform: { ...DEFAULT_TRANSFORM },
  keyframes: {},
  transitionIn: { ...NO_TRANSITION },
  transitionOut: { ...NO_TRANSITION },
  chroma: { ...DEFAULT_CHROMA },
  denoise: false,
  ...fields,
});

const initial = () => ({
  name: 'Untitled video',
  projectUuid: null as string | null,
  aspect: '16:9' as AspectRatio,
  media: [] as MediaItem[],
  fonts: [] as CustomFont[],
  tracks: defaultTracks(),
  clips: [] as Clip[],
  playhead: 0,
  playing: false,
  zoom: 60,
  snap: true,
  selectedId: null as string | null,
  selectedIds: [] as string[],
  past: [] as Snapshot[],
  future: [] as Snapshot[],
});

/** Merges a patch into a clip, keeping the source span when the speed changes. */
function applyPatch(clip: Clip, patch: ClipPatch, media: MediaItem[]): Clip {
  const next: Clip = {
    ...clip,
    ...patch,
    style: patch.style && clip.style ? { ...clip.style, ...patch.style } : clip.style,
    ticker: patch.ticker && clip.ticker ? { ...clip.ticker, ...patch.ticker } : clip.ticker,
    filter: patch.filter ? { ...clip.filter, ...patch.filter } : clip.filter,
    transform: patch.transform ? { ...clip.transform, ...patch.transform } : clip.transform,
    fill: patch.fill && clip.fill ? { ...clip.fill, ...patch.fill } : clip.fill,
    shape: patch.shape && clip.shape ? { ...clip.shape, ...patch.shape } : clip.shape,
    keyframes: patch.keyframes ? withoutEmpty({ ...clip.keyframes, ...patch.keyframes }) : clip.keyframes,
    transitionIn: patch.transitionIn ? { ...clip.transitionIn, ...patch.transitionIn } : clip.transitionIn,
    transitionOut: patch.transitionOut ? { ...clip.transitionOut, ...patch.transitionOut } : clip.transitionOut,
    join: patch.join === null ? undefined : patch.join ? { ...(clip.join ?? DEFAULT_JOIN), ...patch.join } : clip.join,
    chroma: patch.chroma ? { ...clip.chroma, ...patch.chroma } : clip.chroma,
    words: patch.text !== undefined && patch.text !== clip.text ? undefined : clip.words,
    stabilize: patch.stabilize === null ? undefined : patch.stabilize ?? clip.stabilize,
    backdrop: patch.backdrop === null ? undefined : patch.backdrop ?? clip.backdrop,
  };
  if (patch.speed !== undefined && patch.speed !== clip.speed && hasSource(clip)) {
    const span = clip.duration * clip.speed;
    next.duration = Math.max(MIN_CLIP_DURATION, Math.min(span / patch.speed, sourceLimit(next, media.find((m) => m.id === clip.mediaId))));
    // The motion stays with the picture: keys stretch with the clip.
    const factor = next.duration / clip.duration;
    next.keyframes = retimeKeyframes(next.keyframes, (t) => t * factor);
  }
  // Fades can't be longer than the clip.
  next.fadeIn = Math.min(next.fadeIn, next.duration);
  next.fadeOut = Math.min(next.fadeOut, next.duration - next.fadeIn);
  return next;
}

/** Word timings moved `by` seconds earlier (after cutting the start off a clip); words before the new start are dropped. */
function shiftWords(words: ClipWord[] | undefined, by: number): ClipWord[] | undefined {
  return words?.filter((w) => w.e > by).map((w) => ({ text: w.text, t: Math.max(0, w.t - by), e: w.e - by }));
}

/** Sorted, merged copies of the ranges, clipped to start at 0. */
export function mergeRanges(ranges: [number, number][]): [number, number][] {
  const sorted = ranges.map(([a, b]) => [Math.max(0, a), b] as [number, number]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  for (const [a, b] of sorted) {
    const last = out.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** Pieces of [from, to) left after removing the (merged) ranges. */
function keptPieces(from: number, to: number, ranges: [number, number][]): [number, number][] {
  const pieces: [number, number][] = [];
  let cursor = from;
  for (const [a, b] of ranges) {
    if (b <= cursor) continue;
    if (a >= to) break;
    if (a > cursor) pieces.push([cursor, Math.min(a, to)]);
    cursor = Math.max(cursor, b);
  }
  if (cursor < to) pieces.push([cursor, to]);
  return pieces.filter(([a, b]) => b - a >= MIN_CLIP_DURATION / 2);
}

/** Timeline time `t` after the (merged) ranges are cut out. */
const shiftedTime = (t: number, ranges: [number, number][]) => t - ranges.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(b, t) - a), 0);

/**
 * The clips after cutting the (merged) ranges out of every track and closing the gaps. A clip's first
 * piece keeps its id, so work done on the cut clips (e.g. reframe plans) applies to the real ones.
 */
export function cutRanges(clips: Clip[], ranges: [number, number][]): Clip[] {
  if (ranges.length === 0) return clips;
  const next: Clip[] = [];
  for (const c of clips) {
    const end = clipEnd(c);
    if (c.kind === 'text' && c.words?.length) {
      // A spoken subtitle line shrinks around the cut instead of splitting into copies of its text,
      // and its word timings move with the sound.
      const start = shiftedTime(c.start, ranges);
      const duration = shiftedTime(end, ranges) - start;
      if (duration < MIN_CLIP_DURATION / 2) continue;
      const at = (t: number) => Math.min(duration, Math.max(0, shiftedTime(c.start + t, ranges) - start));
      next.push({ ...c, start, duration, words: c.words.map((w) => ({ text: w.text, t: at(w.t), e: at(w.e) })) });
      continue;
    }
    keptPieces(c.start, end, ranges).forEach(([a, b], i) => {
      const shift = a - c.start;
      const length = b - a;
      next.push({
        ...c,
        id: i === 0 ? c.id : uid('clip'),
        start: shiftedTime(a, ranges),
        duration: length,
        offset: hasSource(c) ? c.offset + shift * c.speed : c.offset,
        fadeIn: a === c.start ? Math.min(c.fadeIn, length) : 0,
        fadeOut: b === end ? Math.min(c.fadeOut, length) : 0,
        transitionIn: a === c.start ? c.transitionIn : { ...NO_TRANSITION },
        transitionOut: b === end ? c.transitionOut : { ...NO_TRANSITION },
        keyframes: shift ? retimeKeyframes(c.keyframes, (t) => t - shift) : c.keyframes,
        words: (shift ? shiftWords(c.words, shift) : c.words)?.filter((w) => w.t < length),
        style: c.style && i > 0 ? { ...c.style, animation: 'none' } : c.style,
      });
    });
  }
  return next;
}

/** Everything on a timeline `total` seconds long outside [from, to). */
const outsideOf = ([from, to]: [number, number], total: number): [number, number][] =>
  mergeRanges([[0, from], [to, Math.max(to, total)]]);

/** Only the part [from, to) of the timeline, starting at 0 (to export or preview one Short). */
export const cutToRange = (clips: Clip[], range: [number, number]) =>
  cutRanges(clips, outsideOf(range, totalDuration(clips)));

/** Clips with reframe plans applied (their transform and the keyframes the plan names). */
export function withPlans(clips: Clip[], plans: Record<string, ReframePlan>): Clip[] {
  return clips.map((c) => {
    const plan = plans[c.id];
    if (!plan) return c;
    return { ...c, transform: { ...c.transform, ...plan.transform }, keyframes: withoutEmpty({ ...c.keyframes, ...plan.keyframes }) };
  });
}

/** Subtitle lines without the given words (text and word timings stay one-to-one). */
export function withoutWords(clips: Clip[], cuts: WordCut[]): Clip[] {
  const byClip = new Map<string, Set<number>>();
  for (const cut of cuts) byClip.set(cut.clipId, (byClip.get(cut.clipId) ?? new Set()).add(cut.index));
  return clips.map((c) => {
    const drop = byClip.get(c.id);
    if (!drop || !c.text) return c;
    const tokens = c.text.split(/\s+/).filter(Boolean);
    const kept = tokens.filter((_, i) => !drop.has(i));
    const words = c.words && c.words.length === tokens.length ? c.words.filter((_, i) => !drop.has(i)) : undefined;
    return { ...c, text: kept.join(' '), words };
  }).filter((c) => !byClip.has(c.id) || c.text);
}

/** A Short's hook: big bold text at the top for the first few seconds. */
export const HOOK_SECONDS = 3;
export function hookClip(trackId: string, text: string, total: number): Clip {
  return newClip({
    trackId,
    kind: 'text',
    start: 0,
    duration: Math.max(MIN_CLIP_DURATION, Math.min(HOOK_SECONDS, total || HOOK_SECONDS)),
    text,
    style: { ...DEFAULT_TEXT_STYLE, fontSize: 64, y: 0.16, background: 'rgba(0, 0, 0, 0.72)', animation: 'pop', bold: true },
  });
}

function withoutEmpty(keyframes: Keyframes): Keyframes {
  const out: Keyframes = {};
  for (const [prop, keys] of Object.entries(keyframes) as [AnimProp, Keyframes[AnimProp]][]) {
    if (keys?.length) out[prop] = keys;
  }
  return out;
}

export const useVideoEditorStore = create<VideoEditorState>()((rawSet, get) => {
  /**
   * Every update that picks a clip (`selectedId`) without saying what else is selected makes that the
   * only selected clip, so the many actions that select one clip keep the selection consistent.
   */
  const set: typeof rawSet = ((partial: Parameters<typeof rawSet>[0], replace?: boolean) =>
    rawSet((s) => {
      const p = (typeof partial === 'function' ? partial(s) : partial) as Partial<VideoEditorState>;
      if ('selectedId' in p && !('selectedIds' in p)) return { ...p, selectedIds: p.selectedId ? [p.selectedId] : [] };
      return p;
    }, replace as false)) as typeof rawSet;
  const snapshot = (withAspect = false): Snapshot =>
    withAspect ? { tracks: get().tracks, clips: get().clips, aspect: get().aspect } : { tracks: get().tracks, clips: get().clips };
  const record = (withAspect = false) => set((s) => ({ past: [...s.past, snapshot(withAspect)].slice(-HISTORY_LIMIT), future: [] }));
  let lastEdit = { id: '', at: 0 };
  /** One undo step for a run of changes with the same key close together (none: always a new step). */
  const recordMerged = (key?: string) => {
    const now = Date.now();
    if (!key || lastEdit.id !== key || now - lastEdit.at > EDIT_MERGE_MS) record();
    lastEdit = key ? { id: key, at: now } : { id: '', at: 0 };
  };
  /** The lines of a track, in time order. */
  const trackLines = (trackId: string) => get().clips.filter((c) => c.trackId === trackId).sort((a, b) => a.start - b.start);
  /** The selected clips that still exist. */
  const selectedClipIds = () => {
    const { selectedIds, selectedId, clips } = get();
    const wanted = selectedIds.length ? selectedIds : selectedId ? [selectedId] : [];
    return wanted.filter((id) => clips.some((c) => c.id === id));
  };
  const mapClip = (id: string, fn: (clip: Clip) => Clip) => set((s) => ({ clips: s.clips.map((c) => (c.id === id ? fn(c) : c)) }));

  /** A track of this kind with nothing in [start, start + duration), created on top of its kind when none is free. */
  const freeTrack = (kind: TrackKind, start: number, duration: number): string => {
    const { tracks, clips } = get();
    const free = tracks.find(
      (t) => t.kind === kind && !clips.some((c) => c.trackId === t.id && c.start < start + duration && clipEnd(c) > start),
    );
    return free?.id ?? get().addTrack(kind);
  };

  const placeText = (text: string, style: Partial<TextStyle> | undefined, duration: number) => {
    const { playhead } = get();
    const trackId = freeTrack('text', playhead, duration);
    const clip = newClip({ trackId, kind: 'text', start: playhead, duration, text, style: { ...DEFAULT_TEXT_STYLE, ...style } });
    set((s) => ({ clips: [...s.clips, clip], selectedId: clip.id }));
  };

  const placeColor = (fill: Fill, label: string, duration: number) => {
    const { playhead } = get();
    const trackId = freeTrack('video', playhead, duration);
    const clip = newClip({ trackId, kind: 'color', start: playhead, duration, fill: { ...fill }, label });
    set((s) => ({ clips: [...s.clips, clip], selectedId: clip.id }));
  };

  /** Cuts merged ranges out of every track (no history entry). */
  const applyCut = (ranges: [number, number][]) => {
    if (ranges.length === 0) return;
    const { selectedId, playhead } = get();
    const next = cutRanges(get().clips, ranges);
    set({ clips: next, selectedId: next.some((c) => c.id === selectedId) ? selectedId : null, playhead: shiftedTime(playhead, ranges) });
  };

  return {
    ...initial(),

    setName: (name) => set({ name }),
    setProjectUuid: (projectUuid) => set({ projectUuid }),
    relinkMedia: (id, found) =>
      set((s) => ({ media: s.media.map((m) => (m.id === id ? { ...m, ...found, id, missing: false } : m)) })),
    setAspect: (aspect) => set({ aspect }),

    changeAspect: (aspect, backgrounds = true) => {
      const { clips, media } = get();
      if (aspect === get().aspect) return 0;
      record(true);
      lastEdit = { id: '', at: 0 };
      const frameRatio = ASPECTS.find((a) => a.value === aspect)!.ratio;
      const byId = new Map(media.map((m) => [m.id, m]));
      let added = 0;
      const next = backgrounds
        ? clips.map((c) => {
          if (!needsBackdrop(c, c.mediaId ? byId.get(c.mediaId) : undefined, frameRatio)) return c;
          added++;
          return { ...c, backdrop: { ...DEFAULT_BLUR_BACKDROP } };
        })
        : clips;
      set({ aspect, clips: next });
      return added;
    },
    addMedia: (item) => set((s) => ({ media: [...s.media, item] })),
    removeMedia: (id) => {
      const item = get().media.find((m) => m.id === id);
      if (!item) return;
      record();
      forgetFilmstrip(item.url);
      URL.revokeObjectURL(item.url);
      set((s) => ({
        media: s.media.filter((m) => m.id !== id),
        clips: s.clips.filter((c) => c.mediaId !== id),
        selectedId: s.clips.some((c) => c.id === s.selectedId && c.mediaId === id) ? null : s.selectedId,
      }));
    },
    setMediaPeaks: (id, peaks, peaksPerSecond) =>
      set((s) => ({ media: s.media.map((m) => (m.id === id ? { ...m, peaks, peaksPerSecond } : m)) })),
    addFont: (font) => set((s) => ({ fonts: [...s.fonts, font] })),
    setPlayhead: (time) => set({ playhead: Math.max(0, time) }),
    setPlaying: (playing) => set({ playing }),
    setZoom: (zoom) => set({ zoom: Math.min(400, Math.max(4, zoom)) }),
    toggleSnap: () => set((s) => ({ snap: !s.snap })),
    select: (selectedId) => set({ selectedId }),
    toggleSelect: (id) => {
      const { selectedIds, selectedId } = get();
      const current = selectedIds.length ? selectedIds : selectedId ? [selectedId] : [];
      const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
      set({ selectedIds: next, selectedId: next.at(-1) ?? null });
    },
    selectMany: (ids) => {
      const existing = new Set(get().clips.map((c) => c.id));
      const next = [...new Set(ids)].filter((id) => existing.has(id));
      set({ selectedIds: next, selectedId: next.at(-1) ?? null });
    },
    setClipStarts: (starts) => set((s) => ({ clips: s.clips.map((c) => (c.id in starts ? { ...c, start: Math.max(0, starts[c.id]!) } : c)) })),

    commit: record,
    undo: () => {
      const prev = get().past.at(-1);
      if (!prev) return;
      set((s) => ({ ...prev, past: s.past.slice(0, -1), future: [snapshot(prev.aspect !== undefined), ...s.future], selectedId: null }));
    },
    redo: () => {
      const next = get().future[0];
      if (!next) return;
      set((s) => ({ ...next, future: s.future.slice(1), past: [...s.past, snapshot(next.aspect !== undefined)], selectedId: null }));
    },

    addMediaClip: (mediaId, at) => {
      const { media, tracks, clips } = get();
      const item = media.find((m) => m.id === mediaId);
      if (!item || item.missing) return;
      const kind = trackKindFor(item.kind);
      const duration = item.kind === 'image' ? IMAGE_DEFAULT_DURATION : item.duration;
      let trackId = at?.freeTrack ? undefined : (tracks.find((t) => t.id === at?.trackId && t.kind === kind) ?? tracks.find((t) => t.kind === kind))?.id;
      record();
      // No track of this kind left (all removed): make one.
      if (!at?.freeTrack && !trackId) trackId = get().addTrack(kind);
      // A free track may be a new one, so it is picked after the history entry.
      trackId ??= freeTrack(kind, Math.max(0, at?.start ?? 0), duration);
      const start = at?.start ?? totalDuration(clips.filter((c) => c.trackId === trackId));
      const clip = newClip({
        trackId, kind: item.kind, mediaId, start: Math.max(0, start), duration, volume: at?.volume ?? 1, fadeOut: Math.min(at?.fadeOut ?? 0, duration),
      });
      set((s) => ({ clips: [...s.clips, clip], selectedId: clip.id }));
    },

    addTextClip: (text, style, duration = TEXT_DEFAULT_DURATION) => {
      record();
      placeText(text, style, duration);
    },

    addWatermark: (text, style, opacity = 0.5) => {
      record();
      const duration = Math.max(totalDuration(get().clips), TEXT_DEFAULT_DURATION);
      const trackId = freeTrack('text', 0, duration);
      const clip = newClip({
        trackId, kind: 'text', start: 0, duration, text, label: 'Watermark',
        style: { ...DEFAULT_TEXT_STYLE, ...style }, transform: { ...DEFAULT_TRANSFORM, opacity },
      });
      set((s) => ({ clips: [...s.clips, clip], selectedId: clip.id }));
    },

    addTicker: (text, ticker, style) => {
      record();
      const { playhead, clips } = get();
      const duration = Math.max(totalDuration(clips) - playhead, 10);
      const trackId = freeTrack('text', playhead, duration);
      const clip = newClip({
        trackId, kind: 'text', start: playhead, duration, text, label: 'News bar',
        style: { ...DEFAULT_TEXT_STYLE, fontSize: 48, y: 0.92, align: 'left', animation: 'none', ...style },
        ticker: { ...DEFAULT_TICKER, ...ticker },
      });
      set((s) => ({ clips: [...s.clips, clip], selectedId: clip.id }));
    },

    addColorClip: (fill, label, duration = IMAGE_DEFAULT_DURATION) => {
      record();
      placeColor(fill, label, duration);
    },

    addTitleCard: (fill, label, text, style, duration = TEXT_DEFAULT_DURATION) => {
      record();
      placeColor(fill, label, duration);
      placeText(text, style, duration);
    },

    addShapeClip: (shape, label, duration = TEXT_DEFAULT_DURATION) => {
      record();
      const { playhead, tracks, clips } = get();
      // Shapes go over the picture: use the top video track when it's free there, else a new one above it.
      const top = tracks.find((t) => t.kind === 'video');
      const busy = !top || clips.some((c) => c.trackId === top.id && c.start < playhead + duration && clipEnd(c) > playhead);
      const trackId = busy ? get().addTrack('video') : top.id;
      const clip = newClip({ trackId, kind: 'shape', start: playhead, duration, label, shape: { ...DEFAULT_SHAPE, ...shape } });
      set((s) => ({ clips: [...s.clips, clip], selectedId: clip.id }));
    },

    moveClip: (id, start, trackId) => {
      const target = trackId ? get().tracks.find((t) => t.id === trackId) : undefined;
      mapClip(id, (c) => ({
        ...c,
        start: Math.max(0, start),
        trackId: target && target.kind === trackKindFor(c.kind) ? target.id : c.trackId,
      }));
    },

    trimClip: (id, edge, time) => {
      const media = get().media;
      mapClip(id, (c) => {
        const item = media.find((m) => m.id === c.mediaId);
        if (edge === 'end') {
          const duration = Math.min(sourceLimit(c, item), Math.max(MIN_CLIP_DURATION, time - c.start));
          return { ...c, duration, fadeOut: Math.min(c.fadeOut, duration) };
        }
        // Start edge: the end stays put; a sourced clip can't reveal more than its in-point.
        const end = clipEnd(c);
        const earliest = hasSource(c) ? Math.max(0, c.start - c.offset / c.speed) : 0;
        const start = Math.min(end - MIN_CLIP_DURATION, Math.max(earliest, time));
        const shift = start - c.start;
        return {
          ...c,
          start,
          duration: end - start,
          offset: hasSource(c) ? Math.max(0, c.offset + shift * c.speed) : 0,
          fadeIn: Math.min(c.fadeIn, end - start),
          // Keys stay on the same moments of the picture.
          keyframes: shift ? retimeKeyframes(c.keyframes, (t) => t - shift) : c.keyframes,
          words: shift ? shiftWords(c.words, shift) : c.words,
        };
      });
    },

    setTextSpan: (id, start, end) => {
      const clip = get().clips.find((c) => c.id === id);
      if (!clip || clip.kind !== 'text') return;
      const from = Math.max(0, start);
      const duration = Math.max(MIN_CLIP_DURATION, end - from);
      if (Math.abs(clip.start - from) < 1e-3 && Math.abs(clip.duration - duration) < 1e-3) return;
      record();
      lastEdit = { id: '', at: 0 };
      mapClip(id, (c) => ({ ...c, start: from, duration, fadeIn: Math.min(c.fadeIn, duration), fadeOut: Math.min(c.fadeOut, duration) }));
    },

    updateClip: (id, patch) => {
      const now = Date.now();
      if (lastEdit.id !== id || now - lastEdit.at > EDIT_MERGE_MS) record();
      lastEdit = { id, at: now };
      const media = get().media;
      mapClip(id, (c) => applyPatch(c, patch, media));
    },

    updateClips: (ids, patch) => {
      if (ids.length === 0) return;
      record();
      lastEdit = { id: '', at: 0 };
      const media = get().media;
      const wanted = new Set(ids);
      set((s) => ({ clips: s.clips.map((c) => (wanted.has(c.id) ? applyPatch(c, patch, media) : c)) }));
    },

    updateAll: (kinds, patch) => {
      record();
      const media = get().media;
      set((s) => ({ clips: s.clips.map((c) => (kinds.includes(c.kind) ? applyPatch(c, patch, media) : c)) }));
    },

    splitAtPlayhead: () => {
      const { clips, playhead, selectedId } = get();
      const inside = (c: Clip) => playhead > c.start + MIN_CLIP_DURATION && playhead < clipEnd(c) - MIN_CLIP_DURATION;
      // The selected clip if the playhead is on it, otherwise every clip under the playhead.
      const selected = clips.find((c) => c.id === selectedId && inside(c));
      const targets = selected ? [selected] : clips.filter(inside);
      if (targets.length === 0) return;
      record();
      const ids = new Set(targets.map((c) => c.id));
      const next: Clip[] = [];
      let newSelected = selectedId;
      for (const c of clips) {
        if (!ids.has(c.id)) {
          next.push(c);
          continue;
        }
        const first = playhead - c.start;
        const [leftKeys, rightKeys] = splitKeyframes(c.keyframes, first);
        // Fades and transitions out move to the right part; those coming in stay on the left.
        const left: Clip = {
          ...c, duration: first, fadeOut: 0, fadeIn: Math.min(c.fadeIn, first), keyframes: leftKeys, transitionOut: { ...NO_TRANSITION },
          words: c.words?.filter((w) => w.t < first),
        };
        const right: Clip = {
          ...c,
          id: uid('clip'),
          start: playhead,
          duration: c.duration - first,
          offset: hasSource(c) ? c.offset + first * c.speed : 0,
          fadeIn: 0,
          fadeOut: Math.min(c.fadeOut, c.duration - first),
          keyframes: rightKeys,
          transitionIn: { ...NO_TRANSITION },
          join: undefined,
          words: shiftWords(c.words?.filter((w) => w.t >= first), first),
          // Text that types or pops in shouldn't replay on the second half.
          style: c.style ? { ...c.style, animation: 'none' } : undefined,
        };
        next.push(left, right);
        if (c.id === selectedId) newSelected = right.id;
      }
      set({ clips: next, selectedId: newSelected });
    },

    setKeyframe: (id, prop, value) => {
      const clip = get().clips.find((c) => c.id === id);
      if (!clip) return;
      const rel = Math.min(clip.duration, Math.max(0, get().playhead - clip.start));
      get().updateClip(id, { keyframes: { [prop]: withKeyframe(clip.keyframes[prop], rel, value) } });
    },

    removeKeyframe: (id, prop) => {
      const clip = get().clips.find((c) => c.id === id);
      const keys = clip?.keyframes[prop];
      if (!clip || !keys) return;
      const rel = get().playhead - clip.start;
      const rest = keys.filter((k) => Math.abs(k.t - rel) > KEY_EPSILON);
      if (rest.length === keys.length) return;
      record();
      lastEdit = { id: '', at: 0 };
      // The last key going away leaves the property at the value it had there.
      const transform = rest.length === 0 ? { [prop]: keys[0]!.v } : undefined;
      mapClip(id, (c) => applyPatch(c, { keyframes: { [prop]: rest }, transform }, get().media));
    },

    clearKeyframes: (id, prop) => {
      const clip = get().clips.find((c) => c.id === id);
      if (!clip || Object.keys(clip.keyframes).length === 0) return;
      record();
      lastEdit = { id: '', at: 0 };
      const now = transformAt(clip, Math.min(clipEnd(clip), Math.max(clip.start, get().playhead)));
      const props = prop ? [prop] : (Object.keys(clip.keyframes) as AnimProp[]);
      const transform: Partial<Transform> = {};
      const keyframes: Keyframes = {};
      for (const p of props) {
        transform[p] = now[p];
        keyframes[p] = [];
      }
      mapClip(id, (c) => applyPatch(c, { keyframes, transform }, get().media));
    },

    addZoomMotion: (id, direction) => get().addMotion(id, direction === 'in' ? 'zoom-in' : 'zoom-out'),

    addMotion: (id, preset) => {
      const clip = get().clips.find((c) => c.id === id);
      if (!clip) return;
      record();
      lastEdit = { id: '', at: 0 };
      const motion = motionKeyframes(preset, clip.duration, clip.transform.scale);
      // Pans replace the position too; zooms keep the picture where it is.
      const moves = !!(motion.x || motion.y);
      const patch: ClipPatch = moves
        ? { keyframes: { scale: [], x: [], y: [], ...motion }, transform: { x: 0, y: 0 } }
        : { keyframes: motion };
      mapClip(id, (c) => applyPatch(c, patch, get().media));
    },

    setJoin: (id, join) => {
      const { clips, media } = get();
      const clip = clips.find((c) => c.id === id);
      if (!clip) return;
      const from = joinPartner(clips, clip);
      if (join && !from) return;
      record();
      lastEdit = { id: '', at: 0 };
      if (!join) {
        mapClip(id, (c) => applyPatch(c, { join: null }, media));
        return;
      }
      set((s) => ({
        clips: s.clips.map((c) => {
          if (c.id === id) return applyPatch(c, { join, fadeIn: 0, transitionIn: { type: 'none' } }, media);
          if (c.id === from!.id) return applyPatch(c, { fadeOut: 0, transitionOut: { type: 'none' } }, media);
          return c;
        }),
      }));
    },

    setJoinEverywhere: (join) => {
      const { clips, media } = get();
      const pairs = clips.map((b) => [joinPartner(clips, b), b] as const).filter((p): p is readonly [Clip, Clip] => !!p[0]);
      if (pairs.length === 0) return;
      record();
      lastEdit = { id: '', at: 0 };
      const into = new Set(pairs.map(([, b]) => b.id));
      const outOf = new Set(pairs.map(([a]) => a.id));
      set((s) => ({
        clips: s.clips.map((c) => {
          let next = c;
          if (into.has(c.id)) next = applyPatch(next, join ? { join: { ...join }, fadeIn: 0, transitionIn: { type: 'none' } } : { join: null }, media);
          if (join && outOf.has(c.id)) next = applyPatch(next, { fadeOut: 0, transitionOut: { type: 'none' } }, media);
          return next;
        }),
      }));
    },

    toggleClipMute: (id) => {
      if (!get().clips.some((c) => c.id === id && (c.kind === 'video' || c.kind === 'audio'))) return;
      record();
      lastEdit = { id: '', at: 0 };
      mapClip(id, (c) => ({ ...c, muted: !c.muted }));
    },

    detachAudio: (id) => {
      const clip = get().clips.find((c) => c.id === id);
      if (!clip || clip.kind !== 'video') return;
      record();
      lastEdit = { id: '', at: 0 };
      const trackId = freeTrack('audio', clip.start, clip.duration);
      const audio = newClip({
        trackId,
        kind: 'audio',
        mediaId: clip.mediaId,
        start: clip.start,
        duration: clip.duration,
        offset: clip.offset,
        speed: clip.speed,
        volume: clip.volume,
        fadeIn: clip.fadeIn,
        fadeOut: clip.fadeOut,
        denoise: clip.denoise,
      });
      set((s) => ({ clips: [...s.clips.map((c) => (c.id === id ? { ...c, volume: 0 } : c)), audio], selectedId: audio.id }));
    },

    setSubtitles: (lines, opts = {}) => {
      record();
      lastEdit = { id: '', at: 0 };
      let trackId = opts.replaceTrackId && get().tracks.some((t) => t.id === opts.replaceTrackId) ? opts.replaceTrackId : undefined;
      if (!trackId) {
        const n = get().tracks.filter((t) => t.subtitles).length;
        const track: Track = { id: uid('track'), kind: 'text', name: opts.name ?? (n ? `Subtitles ${n + 1}` : 'Subtitles'), muted: false, hidden: false, subtitles: true };
        trackId = track.id;
        // On top of everything, and the only subtitles showing.
        set((s) => ({ tracks: [track, ...s.tracks.map((t) => (t.subtitles ? { ...t, hidden: true } : t))] }));
      }
      const id = trackId;
      const style = { ...DEFAULT_TEXT_STYLE, ...subtitleStyle(), ...opts.style };
      const placed = lines
        .filter((l) => l.text.trim() !== '' && l.end > l.start)
        .sort((a, b) => a.start - b.start)
        .map((l, i, all) => {
          // Lines never overlap on one track: each ends where the next begins.
          const end = Math.max(l.start + MIN_CLIP_DURATION, Math.min(l.end, all[i + 1]?.start ?? l.end));
          return newClip({
            trackId: id,
            kind: 'text',
            start: l.start,
            duration: end - l.start,
            text: l.text.trim(),
            language: l.language ?? detectLanguage(l.text),
            original: l.original,
            keyWord: l.keyWord,
            style: { ...style, ...l.style },
            words: l.words?.map((w) => ({ text: w.word, t: Math.max(0, w.start - l.start), e: Math.max(0, w.end - l.start) })),
          });
        });
      set((s) => ({ clips: [...s.clips.filter((c) => c.trackId !== id), ...placed], selectedId: null }));
      return id;
    },

    deleteSubtitles: (trackId) => {
      const track = get().tracks.find((t) => t.id === trackId);
      if (!track?.subtitles) return;
      record();
      lastEdit = { id: '', at: 0 };
      set((s) => {
        const tracks = s.tracks.filter((t) => t.id !== trackId);
        // Show the next subtitles track, if there is one and none is showing.
        const next = tracks.find((t) => t.subtitles);
        const shown = tracks.some((t) => t.subtitles && !t.hidden);
        const clips = s.clips.filter((c) => c.trackId !== trackId);
        const gone = new Set(s.clips.filter((c) => c.trackId === trackId).map((c) => c.id));
        return {
          tracks: next && !shown ? tracks.map((t) => (t.id === next.id ? { ...t, hidden: false } : t)) : tracks,
          clips,
          selectedId: s.selectedId && gone.has(s.selectedId) ? null : s.selectedId,
          selectedIds: s.selectedIds.filter((id) => !gone.has(id)),
        };
      });
    },

    styleSubtitles: (style, trackId, mergeKey) => {
      const ids = new Set(get().tracks.filter((t) => t.subtitles && (!trackId || t.id === trackId)).map((t) => t.id));
      if (!get().clips.some((c) => ids.has(c.trackId))) return;
      recordMerged(mergeKey ? `style:${trackId ?? '*'}:${mergeKey}` : undefined);
      set((s) => ({ clips: s.clips.map((c) => (ids.has(c.trackId) && c.style ? { ...c, style: restyle(c.style, style) } : c)) }));
    },

    styleLines: (lineIds, style, mergeKey) => {
      const wanted = new Set(lineIds);
      if (!get().clips.some((c) => wanted.has(c.id))) return;
      recordMerged(mergeKey ? `lines:${lineIds.join(',')}:${mergeKey}` : undefined);
      set((s) => ({ clips: s.clips.map((c) => (wanted.has(c.id) && c.style ? { ...c, style: restyle(c.style, style) } : c)) }));
    },

    styleEachLine: (styled) => {
      const byId = new Map(styled.map((l) => [l.id, l]));
      if (!get().clips.some((c) => byId.has(c.id) && c.style)) return false;
      recordMerged();
      set((s) => ({
        clips: s.clips.map((c) => {
          const line = byId.get(c.id);
          return line && c.style ? { ...c, style: { ...c.style, ...line.style }, keyWord: line.keyWord } : c;
        }),
      }));
      return true;
    },

    addSubtitleLine: (trackId, at, text = 'New line') => {
      const lines = trackLines(trackId);
      const start = Math.max(0, at);
      if (lines.some((c) => start >= c.start && start < clipEnd(c) - MIN_CLIP_DURATION)) return null;
      const next = lines.find((c) => c.start >= start);
      const room = (next ? next.start : Infinity) - start;
      if (room < MIN_SUBTITLE) return null;
      const near = lines.filter((c) => c.start <= start).at(-1) ?? next;
      record();
      lastEdit = { id: '', at: 0 };
      const clip = newClip({
        trackId,
        kind: 'text',
        start,
        duration: Math.min(DEFAULT_SUBTITLE, room),
        text,
        language: detectLanguage(text),
        style: { ...(near?.style ?? { ...DEFAULT_TEXT_STYLE, ...subtitleStyle() }), animation: near?.style?.animation ?? 'none' },
      });
      set((s) => ({ clips: [...s.clips, clip], selectedId: clip.id }));
      return clip.id;
    },

    splitSubtitleLine: (id, at) => {
      const c = get().clips.find((x) => x.id === id);
      if (!c || at <= c.start + MIN_SUBTITLE / 2 || at >= clipEnd(c) - MIN_SUBTITLE / 2) return;
      const first = at - c.start;
      const text = c.text ?? '';
      // Split the words where the spoken ones change sides; without word timings, by the time share.
      let left = text;
      let right = '';
      const words = text.split(/\s+/).filter(Boolean);
      if (c.words && c.words.length === words.length && words.length > 1) {
        const n = Math.min(words.length - 1, Math.max(1, c.words.filter((w) => w.t < first).length));
        left = words.slice(0, n).join(' ');
        right = words.slice(n).join(' ');
      } else {
        const cut = findSplitOffset(text, first / c.duration);
        if (cut !== null) {
          left = text.slice(0, cut).trim();
          right = text.slice(cut).trim();
        }
      }
      record();
      lastEdit = { id: '', at: 0 };
      // The original belonged to the whole line: it no longer fits either part.
      const a: Clip = { ...c, duration: first, text: left || text, original: undefined, words: c.words?.filter((w) => w.t < first) };
      const b: Clip = {
        ...c,
        id: uid('clip'),
        start: at,
        duration: c.duration - first,
        text: right || text,
        original: undefined,
        words: shiftWords(c.words?.filter((w) => w.t >= first), first),
      };
      set((s) => ({ clips: s.clips.flatMap((x) => (x.id === id ? [a, b] : [x])), selectedId: b.id }));
    },

    mergeSubtitleWithNext: (id) => {
      const c = get().clips.find((x) => x.id === id);
      if (!c) return;
      const next = trackLines(c.trackId).find((x) => x.start >= clipEnd(c) - 1e-6 && x.id !== id);
      if (!next) return;
      record();
      lastEdit = { id: '', at: 0 };
      const end = clipEnd(next);
      const joined: Clip = {
        ...c,
        duration: end - c.start,
        text: [c.text, next.text].filter((x) => x?.trim()).join(' '),
        original: undefined,
        // Word timings join too when both lines have them.
        words: c.words && next.words ? [...c.words, ...next.words.map((w) => ({ ...w, t: w.t + next.start - c.start, e: w.e + next.start - c.start }))] : undefined,
      };
      set((s) => ({ clips: s.clips.filter((x) => x.id !== next.id).map((x) => (x.id === id ? joined : x)), selectedId: id }));
    },

    duplicateSubtitleLine: (id) => {
      const c = get().clips.find((x) => x.id === id);
      if (!c) return false;
      const start = clipEnd(c);
      const next = trackLines(c.trackId).find((x) => x.start >= start - 1e-6 && x.id !== id);
      const room = (next ? next.start : Infinity) - start;
      if (room < MIN_SUBTITLE) return false;
      record();
      lastEdit = { id: '', at: 0 };
      const copy: Clip = { ...c, id: uid('clip'), start, duration: Math.min(c.duration, room) };
      set((s) => ({ clips: [...s.clips, copy], selectedId: copy.id }));
      return true;
    },

    setSubtitleTiming: (id, start, end) => {
      const c = get().clips.find((x) => x.id === id);
      if (!c) return;
      const lines = trackLines(c.trackId).filter((x) => x.id !== id);
      const prevEnd = Math.max(0, ...lines.filter((x) => x.start < c.start).map(clipEnd));
      const nextStart = Math.min(Infinity, ...lines.filter((x) => x.start >= c.start).map((x) => x.start));
      const s0 = Math.min(Math.max(prevEnd, start), nextStart - MIN_SUBTITLE);
      const e0 = Math.max(s0 + MIN_SUBTITLE, Math.min(nextStart, end));
      if (Math.abs(s0 - c.start) < 1e-6 && Math.abs(e0 - clipEnd(c)) < 1e-6) return;
      recordMerged(`timing:${id}`);
      // Spoken words stay on the same moments of the sound.
      set((s) => ({ clips: s.clips.map((x) => (x.id === id ? { ...x, start: s0, duration: e0 - s0, words: shiftWords(x.words, s0 - x.start) } : x)) }));
    },

    nudgeSubtitleLine: (id, by) => {
      const c = get().clips.find((x) => x.id === id);
      if (!c) return;
      const lines = trackLines(c.trackId).filter((x) => x.id !== id);
      const prevEnd = Math.max(0, ...lines.filter((x) => x.start < c.start).map(clipEnd));
      const nextStart = Math.min(Infinity, ...lines.filter((x) => x.start >= c.start).map((x) => x.start));
      const start = Math.min(Math.max(prevEnd, c.start + by), nextStart - c.duration);
      if (start < prevEnd - 1e-6 || Math.abs(start - c.start) < 1e-6) return;
      recordMerged(`nudge:${id}`);
      set((s) => ({ clips: s.clips.map((x) => (x.id === id ? { ...x, start } : x)) }));
    },

    removeRanges: (input) => {
      const ranges = mergeRanges(input);
      if (ranges.length === 0) return;
      record();
      lastEdit = { id: '', at: 0 };
      applyCut(ranges);
    },

    removeWords: (words, input) => {
      const ranges = mergeRanges(input);
      if (words.length === 0 && ranges.length === 0) return;
      record();
      lastEdit = { id: '', at: 0 };
      set((s) => ({ clips: withoutWords(s.clips, words) }));
      applyCut(ranges);
    },

    applyReframe: (aspect, plans) => {
      record(true);
      lastEdit = { id: '', at: 0 };
      set((s) => ({ aspect, clips: withPlans(s.clips, plans) }));
    },

    makeShort: (range, aspect, plans, hook) => {
      const total = totalDuration(get().clips);
      record(true);
      lastEdit = { id: '', at: 0 };
      applyCut(outsideOf(range, total));
      set((s) => ({ aspect, clips: withPlans(s.clips, plans), playhead: 0 }));
      const text = hook?.trim();
      if (text) {
        const trackId = get().addTrack('text', 'top');
        const clip = hookClip(trackId, text, totalDuration(get().clips));
        set((s) => ({ clips: [...s.clips, clip] }));
      }
    },

    replaceClipMedia: (id, mediaId, offset) => {
      if (!get().media.some((m) => m.id === mediaId)) return;
      record();
      lastEdit = { id: '', at: 0 };
      mapClip(id, (c) => ({ ...c, mediaId, offset: offset ?? c.offset }));
    },

    addTextSequence: (items, style) => {
      if (items.length === 0) return;
      record();
      lastEdit = { id: '', at: 0 };
      for (const item of items) {
        const trackId = freeTrack('text', item.start, item.duration);
        const clip = newClip({ trackId, kind: 'text', start: item.start, duration: item.duration, text: item.text, style: { ...DEFAULT_TEXT_STYLE, ...style } });
        set((s) => ({ clips: [...s.clips, clip] }));
      }
    },

    deleteSelected: () => {
      const ids = new Set(selectedClipIds());
      if (ids.size === 0) return;
      record();
      set((s) => ({ clips: s.clips.filter((c) => !ids.has(c.id)), selectedId: null }));
    },

    rippleDeleteSelected: () => {
      const ids = new Set(selectedClipIds());
      if (ids.size === 0) return;
      record();
      // Latest first, so each removal's shift only touches clips after it on its own track.
      const gone = get().clips.filter((c) => ids.has(c.id)).sort((a, b) => b.start - a.start);
      let clips = get().clips.filter((c) => !ids.has(c.id));
      for (const g of gone) {
        clips = clips.map((c) => (c.trackId === g.trackId && c.start >= clipEnd(g) - 1e-6 ? { ...c, start: Math.max(0, c.start - g.duration) } : c));
      }
      set({ selectedId: null, clips });
    },

    duplicateSelected: () => {
      const { selectedId, clips } = get();
      const original = clips.find((c) => c.id === selectedId);
      if (!original) return;
      record();
      const copy: Clip = { ...original, id: uid('clip'), start: clipEnd(original) };
      // Make room: later clips on the same track move right by the copy's length.
      set({
        selectedId: copy.id,
        clips: [
          ...clips.map((c) => (c.trackId === original.trackId && c.id !== original.id && c.start >= clipEnd(original) - 1e-6 ? { ...c, start: c.start + copy.duration } : c)),
          copy,
        ],
      });
    },

    closeGaps: (only) => {
      const { selectedId, clips, tracks } = get();
      const trackId = only ?? clips.find((c) => c.id === selectedId)?.trackId ?? tracks.find((t) => t.kind === 'video')?.id;
      if (!trackId) return;
      const onTrack = clips.filter((c) => c.trackId === trackId).sort((a, b) => a.start - b.start);
      let cursor = 0;
      const moved = new Map<string, number>();
      for (const c of onTrack) {
        moved.set(c.id, cursor);
        cursor += c.duration;
      }
      if (onTrack.every((c) => Math.abs(moved.get(c.id)! - c.start) < 1e-6)) return;
      record();
      set({ clips: clips.map((c) => (moved.has(c.id) ? { ...c, start: moved.get(c.id)! } : c)) });
    },

    addTrack: (kind, place) => {
      const label = `${kind[0]!.toUpperCase()}${kind.slice(1)}`;
      const names = new Set(get().tracks.map((t) => t.name));
      let n = get().tracks.filter((t) => t.kind === kind).length + 1;
      while (names.has(`${label} ${n}`)) n++;
      const track: Track = { id: uid('track'), kind, name: `${label} ${n}`, muted: false, hidden: false };
      set((s) => {
        const tracks = [...s.tracks];
        const first = tracks.findIndex((t) => t.kind === kind);
        const last = tracks.map((t) => t.kind).lastIndexOf(kind);
        let at: number;
        if (place === 'top') at = kind === 'audio' ? (first < 0 ? tracks.length : first) : 0;
        else if (place === 'bottom' || kind === 'audio') at = last < 0 ? tracks.length : last + 1;
        // Visual tracks go above existing ones of their kind (higher = drawn on top).
        else at = first < 0 ? 0 : first;
        tracks.splice(at, 0, track);
        return { tracks };
      });
      return track.id;
    },

    removeTrack: (id) => {
      const { tracks, clips } = get();
      const track = tracks.find((t) => t.id === id);
      if (!track || clips.some((c) => c.trackId === id) || tracks.filter((t) => t.kind === track.kind).length <= 1) return;
      record();
      lastEdit = { id: '', at: 0 };
      set((s) => ({ tracks: s.tracks.filter((t) => t.id !== id) }));
    },

    moveClipToNewTrack: (id, place) => {
      const clip = get().clips.find((c) => c.id === id);
      if (!clip) return;
      const trackId = get().addTrack(trackKindFor(clip.kind), place);
      mapClip(id, (c) => ({ ...c, trackId }));
    },

    closeGap: (trackId, from, to) => {
      const gap = to - from;
      const { clips } = get();
      // Only a real gap: nothing on the track may overlap it.
      if (gap <= 0 || clips.some((c) => c.trackId === trackId && c.start < to - 1e-6 && clipEnd(c) > from + 1e-6)) return;
      record();
      lastEdit = { id: '', at: 0 };
      set({ clips: clips.map((c) => (c.trackId === trackId && c.start >= to - 1e-6 ? { ...c, start: Math.max(0, c.start - gap) } : c)) });
    },

    toggleTrack: (id, key) => set((s) => ({ tracks: s.tracks.map((t) => (t.id === id ? { ...t, [key]: !t[key] } : t)) })),

    clearTimeline: () => {
      if (get().clips.length === 0) return;
      record();
      set({ clips: [], tracks: defaultTracks(), playhead: 0, playing: false, selectedId: null, selectedIds: [] });
    },

    reset: () => {
      get().media.forEach((m) => {
        forgetFilmstrip(m.url);
        URL.revokeObjectURL(m.url);
      });
      forgetCustomFonts();
      forgetDecodedAudio();
      lastEdit = { id: '', at: 0 };
      set(initial());
    },
  };
});
