/**
 * Auto-style: turns the AI's review of a video (POST /video-editor/ai/auto-style) into a style for
 * every caption. The AI only says what the video is like and which captions matter; the styles are
 * chosen here, from the built-in presets, so the video editor and Caption Studio give the same result
 * and a video never gets more than three looks: one for normal lines, one for details, one for hooks.
 */
import { DEFAULT_STYLE, PRESETS_BY_KEY, applyPresetLook } from '../model/presets';
import type { CaptionStyle } from '../model/types';
import { keyWordOf, type KeyWordChoice } from './keyword';

export type AutoStyleRole = 'hook' | 'detail' | 'normal';
export type AutoStylePlace = 'bottom' | 'middle' | 'top';

export interface AutoStyleReview {
  mood: 'energetic' | 'fun' | 'calm' | 'cinematic' | 'business';
  accent: 'yellow' | 'lime' | 'orange' | 'pink' | 'cyan';
  background: 'dark' | 'light' | 'busy';
  place: AutoStylePlace;
  /** Where captions fit in each frame that was sent, in order. */
  frame_places: AutoStylePlace[];
  lines: { role: AutoStyleRole; key_word: string }[];
}

export interface AutoStyleLine {
  id: string;
  start: number;
  end: number;
  text: string;
  /** The key word the user picked, which is kept. */
  keyWord?: KeyWordChoice;
}

export interface StyledLine {
  id: string;
  role: AutoStyleRole;
  style: CaptionStyle;
  keyWord: KeyWordChoice;
}

export interface AutoStylePlan {
  /** The style of normal lines (the project style in Caption Studio). */
  base: CaptionStyle;
  lines: StyledLine[];
  hooks: number;
  details: number;
}

/** Presets that go together, by mood. */
const FAMILIES: Record<AutoStyleReview['mood'], Record<AutoStyleRole, string>> = {
  energetic: { normal: 'linekaraoke', detail: 'keypop', hook: 'hookposter' },
  fun: { normal: 'voltburst', detail: 'cherrytilt', hook: 'hookarrow' },
  calm: { normal: 'minimal', detail: 'sunsetwipe', hook: 'hookglow' },
  cinematic: { normal: 'cinema', detail: 'sunsetwipe', hook: 'keystack' },
  business: { normal: 'modern', detail: 'keypop', hook: 'hookbars' },
};

/** All bright enough for black text on them. */
const ACCENTS: Record<AutoStyleReview['accent'], string> = {
  yellow: '#FFD400', lime: '#B6FF3B', orange: '#FF8A1F', pink: '#FF4FA3', cyan: '#5EEAD4',
};

/** Hook layouts stack words, so they need a few and get crowded with many. */
const HOOK_WORDS = { min: 2, max: 9 };
const MIN_HOOK_SECONDS = 0.8;
/** Seconds between two hooks, so they stay special. */
const HOOK_GAP = 15;
/** At most this share of the lines is styled as a detail. */
const DETAIL_SHARE = 0.4;

const wordsOf = (text: string) => text.trim().split(/\s+/).filter(Boolean);

/** The most `max` items of a list, spread evenly over it. */
function spread<T>(items: T[], max: number): T[] {
  if (items.length <= max) return items;
  return Array.from({ length: max }, (_, i) => items[Math.floor((i * items.length) / max)]!);
}

/** Times to look at the video: the middle of up to `max` captions, spread over the whole video. */
export function frameTimes(lines: Pick<AutoStyleLine, 'start' | 'end'>[], max = 8): number[] {
  return spread(lines, max).map((l) => (l.start + l.end) / 2);
}

/** What each line is after the limits above: the AI may mark too much, or lines too long for a hook. */
export function settleRoles(lines: AutoStyleLine[], review: Pick<AutoStyleReview, 'lines'>): AutoStyleRole[] {
  const keyed = (i: number) => !!review.lines[i]?.key_word || typeof lines[i]!.keyWord === 'string';
  let lastHook = -Infinity;
  const roles = lines.map((line, i): AutoStyleRole => {
    const role = review.lines[i]?.role ?? 'normal';
    if (role === 'hook') {
      const words = wordsOf(line.text).length;
      if (words >= HOOK_WORDS.min && words <= HOOK_WORDS.max && line.end - line.start >= MIN_HOOK_SECONDS && line.start - lastHook >= HOOK_GAP) {
        lastHook = line.start;
        return 'hook';
      }
    }
    // Without a word to highlight, a detail would light up just any word.
    return role !== 'normal' && keyed(i) ? 'detail' : 'normal';
  });
  const details = roles.flatMap((r, i) => (r === 'detail' ? [i] : []));
  const max = Math.max(1, Math.floor(lines.length * DETAIL_SHARE));
  if (details.length > max) {
    // Numbers (prices, dates, amounts) first, then the others spread over the video.
    const isNumber = (i: number) => /\d/.test(review.lines[i]!.key_word);
    const numbers = spread(details.filter(isNumber), max);
    const keep = new Set([...numbers, ...spread(details.filter((i) => !isNumber(i)), max - numbers.length)]);
    details.forEach((i) => {
      if (!keep.has(i)) roles[i] = 'normal';
    });
  }
  return roles;
}

/** Vertical videos leave room for the buttons and text that Reels, TikTok and Shorts put at the edges. */
function placeAt(place: AutoStylePlace, role: AutoStyleRole, portrait: boolean): Partial<CaptionStyle> {
  const box = { positionX: 50, textAlign: 'center' as const, maxWidth: portrait ? 84 : role === 'hook' ? 70 : 80 };
  if (role === 'hook') {
    // Tall blocks, placed by their middle.
    const y = { bottom: portrait ? 64 : 66, middle: 50, top: portrait ? 32 : 34 }[place];
    return { ...box, alignMatrix: 'center', positionY: y };
  }
  if (place === 'middle') return { ...box, alignMatrix: 'center', positionY: portrait ? 60 : 55 };
  return place === 'top'
    ? { ...box, alignMatrix: 'top-center', positionY: portrait ? 14 : 7 }
    : { ...box, alignMatrix: 'bottom-center', positionY: portrait ? 80 : 92 };
}

function styleFor(role: AutoStyleRole, place: AutoStylePlace, review: AutoStyleReview, portrait: boolean, from: CaptionStyle): CaptionStyle {
  const preset = PRESETS_BY_KEY[FAMILIES[review.mood][role]]!;
  const style: CaptionStyle = { ...applyPresetLook(from, preset.key, preset.look), ...placeAt(place, role, portrait), behindSubject: false };
  const accent = ACCENTS[review.accent];
  style.emphasisColor = accent;
  // Red boxes with white text are part of some hooks; every other box or spoken word takes the accent.
  if (style.highlightTextColor.toUpperCase() !== '#FFFFFF') {
    style.highlightColor = accent;
    style.highlightTextColor = '#0A0A0A';
  }
  // A coloured shadow is a glow in the key word's colour.
  if (style.shadowColor !== '#000000') style.shadowColor = accent;
  // Plain text over a light or busy picture needs an edge to stay readable.
  const plain = style.backgroundOpacity === 0 && (!style.hook || style.hook === 'none');
  if (plain && review.background !== 'dark') {
    style.outlineColor = '#000000';
    style.outlineWidth = Math.max(4, style.outlineWidth);
  }
  return style;
}

/**
 * A style for every line. `frames` are the times of the pictures that were reviewed; a hook sits
 * where there was room in the picture nearest to it, all other lines share one place.
 */
export function planAutoStyle(
  lines: AutoStyleLine[], review: AutoStyleReview, frames: number[], opts: { portrait: boolean; from?: CaptionStyle },
): AutoStylePlan {
  const from = opts.from ?? DEFAULT_STYLE;
  const roles = settleRoles(lines, review);
  const base = styleFor('normal', review.place, review, opts.portrait, from);
  const detail = styleFor('detail', review.place, review, opts.portrait, from);
  const hookPlace = (line: AutoStyleLine): AutoStylePlace => {
    const at = (line.start + line.end) / 2;
    let best = -1;
    frames.forEach((t, i) => {
      if (best < 0 || Math.abs(t - at) < Math.abs(frames[best]! - at)) best = i;
    });
    return review.frame_places[best] ?? review.place;
  };
  return {
    base,
    lines: lines.map((line, i) => {
      const role = roles[i]!;
      const picked = line.keyWord;
      const kept = picked === false || (typeof picked === 'string' && wordsOf(line.text).some((w) => keyWordOf(w) === keyWordOf(picked)));
      return {
        id: line.id,
        role,
        style: role === 'normal' ? base : role === 'detail' ? detail : styleFor('hook', hookPlace(line), review, opts.portrait, from),
        keyWord: kept ? picked : review.lines[i]?.key_word || undefined,
      };
    }),
    hooks: roles.filter((r) => r === 'hook').length,
    details: roles.filter((r) => r === 'detail').length,
  };
}

/** "1 hook and 4 important lines stand out", for the message when it is done. */
export function autoStyleSummary({ hooks, details }: Pick<AutoStylePlan, 'hooks' | 'details'>): string {
  const parts = [
    hooks ? `${hooks} ${hooks === 1 ? 'hook' : 'hooks'}` : '',
    details ? `${details} important ${details === 1 ? 'line' : 'lines'}` : '',
  ].filter(Boolean);
  if (parts.length === 0) return 'All captions now have one matching style.';
  return `${parts.join(' and ')} made to stand out; the rest share one matching style.`;
}

/** The properties of `style` that differ from `base` (a caption's own style in Caption Studio). */
export function styleDifference(style: CaptionStyle, base: CaptionStyle): Partial<CaptionStyle> {
  return Object.fromEntries(Object.entries(style).filter(([k, v]) => base[k as keyof CaptionStyle] !== v)) as Partial<CaptionStyle>;
}
