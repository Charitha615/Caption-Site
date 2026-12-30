/**
 * Hook layouts: a caption's words stacked like a poster — big words, tilted boxes, a circle, an
 * underline — each row appearing as it is spoken. The recipes are data (model/hooks.json, kept
 * identical to backend/resources/captions/hooks.json by a backend test).
 *
 * Mirrored by App\Services\Rendering\HookLayout, so the preview, the video editor and the MP4 match.
 * All lengths are 1080p reference units; x = 0 is the middle of the block, y = 0 its top.
 */
import hookData from '../model/hooks.json';
import { buildFontStack } from '../model/fonts';
import type { CaptionStyle, HookLayoutKey } from '../model/types';

interface RowRecipe {
  /** Font size, as a multiple of the style's font size. */
  size: number;
  /** Which rows stay when a caption has fewer words than rows (1 = kept longest). */
  priority: number;
  /** Takes the words left over once every row has one. */
  grow?: boolean;
  /** Space above (negative: overlaps the row before) and sideways shift, in style font sizes. */
  gap?: number;
  dx?: number;
  /** Degrees, clockwise. */
  rot?: number;
  color: string;
  glow?: boolean;
  box?: { color: string; padX: number; padY: number; radius: number };
  decor?: { kind: string; color: string };
}

export const HOOKS = hookData.hooks as unknown as Array<{ key: Exclude<HookLayoutKey, 'none'>; label: string; rows: RowRecipe[] }>;

/** A motion, line transition or key word replaces the hook layout: the patch that turns it off. */
export const hookOffFor = (key: keyof CaptionStyle): Partial<CaptionStyle> =>
  key === 'animation' || key === 'lineTransition' || key === 'emphasis' ? { hook: 'none' } : {};

/** Baseline below a line's middle, and line height, in font sizes. */
export const HOOK_BASELINE = 0.3;
const LINE = 1.2;
/** Seconds: a row fades / wipes in, its circle or underline follows, and everything fades out. */
const ROW_IN = 0.22;
const DECOR_DELAY = 0.16;
const DECOR_IN = 0.3;
const OUT = 0.16;
/** Even a word spoken at the very end stays readable for this long. */
const MIN_SHOWN = 0.5;

type Point = [number, number];
export type HookStyle = Pick<CaptionStyle, 'hook' | 'fontSize' | 'textAlign' | 'textColor' | 'emphasisColor' | 'highlightColor' | 'highlightTextColor' | 'textTransform'>;

export interface HookRow {
  lines: Array<{ text: string; dy: number }>;
  size: number;
  cx: number;
  cy: number;
  w: number;
  h: number;
  rot: number;
  color: string;
  /** Glow radius (0 = none). */
  glow: number;
  start: number;
  box: { color: string; radius: number } | null;
  /** Bounds after the tilt, for the wipe. */
  left: number;
  right: number;
  top: number;
  bottom: number;
  decor: { color: string; polygons: Point[][]; left: number; right: number; top: number; bottom: number } | null;
}

export interface HookLayout {
  width: number;
  height: number;
  start: number;
  end: number;
  rows: HookRow[];
}

/** How many words each row gets (0 = the row is left out). */
export function hookCounts(rows: RowRecipe[], words: number): number[] {
  const kept = rows.map((_, i) => i).sort((a, b) => rows[a]!.priority - rows[b]!.priority).slice(0, words);
  const counts = rows.map((_, i) => (kept.includes(i) ? 1 : 0));
  const grow = rows.map((_, i) => i).filter((i) => rows[i]!.grow);
  for (let extra = words - kept.length, n = 0; extra > 0 && grow.length > 0; extra--, n++) counts[grow[n % grow.length]!]!++;
  return counts;
}

/** `measure` gives a text's width in font sizes (em). `maxWidth` is in reference units. */
export function hookLayout(
  words: Array<{ text: string; start: number }>, start: number, end: number, style: HookStyle, maxWidth: number, measure: (text: string) => number,
): HookLayout | null {
  const recipe = HOOKS.find((h) => h.key === style.hook);
  if (!recipe || words.length === 0) return null;
  const base = style.fontSize;
  const colour = (token: string) => ({ text: style.textColor, key: style.emphasisColor, box: style.highlightColor, boxText: style.highlightTextColor })[token] ?? token;
  const counts = hookCounts(recipe.rows, words.length);
  const rows: HookRow[] = [];
  let next = 0;
  let y = 0;
  recipe.rows.forEach((r, i) => {
    if (!counts[i]) return;
    const mine = words.slice(next, next + counts[i]!);
    next += counts[i]!;
    const padX = r.box?.padX ?? 0;
    const padY = r.box?.padY ?? 0;
    const texts = mine.map((w) => (style.textTransform === 'uppercase' ? w.text.toUpperCase() : w.text));

    // Wrap at the row's size, then shrink the row when a single word is still too wide.
    const room = maxWidth / (r.size * base) - 2 * padX;
    const lines: string[] = [];
    for (const text of texts) {
      const joined = lines.length ? `${lines[lines.length - 1]} ${text}` : text;
      if (lines.length && measure(joined) <= room) lines[lines.length - 1] = joined;
      else lines.push(text);
    }
    const widest = Math.max(...lines.map(measure));
    const size = r.size * base * Math.min(1, maxWidth / ((widest + 2 * padX) * r.size * base));
    const w = (widest + 2 * padX) * size;
    const h = (lines.length * LINE + 2 * padY) * size;

    if (rows.length) y += (r.gap ?? 0) * base;
    const slack = Math.max(0, (maxWidth - w) / 2);
    const cx = Math.max(-slack, Math.min(slack, (r.dx ?? 0) * base));
    const cy = y + h / 2;
    y += h;
    rows.push({
      lines: lines.map((text, n) => ({ text, dy: (n - (lines.length - 1) / 2) * LINE * size })),
      size, cx, cy, w, h,
      rot: r.rot ?? 0,
      color: colour(r.color),
      glow: r.glow ? size * 0.35 : 0,
      start: Math.max(start, Math.min(end - MIN_SHOWN, mine[0]!.start)),
      box: r.box ? { color: colour(r.box.color), radius: r.box.radius * size } : null,
      left: 0, right: 0, top: 0, bottom: 0,
      decor: r.decor ? { color: colour(r.decor.color), polygons: [], left: 0, right: 0, top: 0, bottom: 0 } : null,
    });
    if (r.decor) y += (r.decor.kind === 'arrow' ? 1.05 : r.decor.kind === 'underline' ? 0.16 : 0.1) * size;
  });

  // Left / right aligned text: every row starts at the same edge.
  if (style.textAlign !== 'center') {
    const widest = Math.max(...rows.map((r) => r.w));
    for (const r of rows) r.cx = ((style.textAlign === 'left' ? -1 : 1) * (widest - r.w)) / 2;
  }
  const kinds = recipe.rows.filter((_, i) => counts[i]).map((r) => r.decor?.kind);
  rows.forEach((r, i) => {
    const a = (Math.abs(r.rot) * Math.PI) / 180;
    const hw = (r.w * Math.cos(a) + r.h * Math.sin(a)) / 2;
    const hh = (r.w * Math.sin(a) + r.h * Math.cos(a)) / 2;
    Object.assign(r, { left: r.cx - hw, right: r.cx + hw, top: r.cy - hh, bottom: r.cy + hh });
    if (r.decor) {
      const polygons = decorPolygons(kinds[i]!, r);
      const xs = polygons.flat().map((p) => p[0]);
      const ys = polygons.flat().map((p) => p[1]);
      Object.assign(r.decor, { polygons, left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) });
    }
  });
  const reach = Math.max(...rows.map((r) => Math.max(-r.left, r.right)));
  return { width: reach * 2, height: y, start, end, rows };
}

/** The hand-drawn circle, underline or arrow of a row, as filled shapes. */
function decorPolygons(kind: string, r: Pick<HookRow, 'cx' | 'cy' | 'w' | 'h' | 'size'>): Point[][] {
  const s = r.size;
  if (kind === 'circle') {
    // A bit more than a full turn, drifting outwards, like a pen.
    const line = Array.from({ length: 41 }, (_, i): Point => {
      const a = ((-160 + (385 * i) / 40) * Math.PI) / 180;
      const drift = 1 + 0.08 * (i / 40);
      return [r.cx + Math.cos(a) * (r.w / 2 + 0.38 * s) * drift, r.cy + Math.sin(a) * 0.72 * s * drift];
    });
    return [stroke(line, (p) => (0.045 + 0.035 * Math.sin(Math.PI * p)) * s)];
  }
  if (kind === 'underline') {
    const y = r.cy + r.h / 2 + 0.06 * s;
    const line = Array.from({ length: 17 }, (_, i): Point => {
      const p = i / 16;
      return [r.cx - r.w / 2 - 0.12 * s + p * (r.w + 0.2 * s), y + (0.07 - 0.13 * p + 0.06 * p * p) * s];
    });
    return [stroke(line, (p) => (0.03 + 0.05 * Math.sin(Math.PI * Math.min(1, p * 0.8 + 0.1))) * s)];
  }
  // Arrow: a wavy shaft pointing up at the box.
  const top = r.cy + r.h / 2 + 0.14 * s;
  const shaft = Array.from({ length: 17 }, (_, i): Point => [r.cx + Math.sin((i / 16) * Math.PI * 1.6) * 0.07 * s, top + (i / 16) * 0.85 * s]);
  const thick = () => 0.07 * s;
  return [
    stroke(shaft, thick),
    stroke([[r.cx - 0.24 * s, top + 0.27 * s], [r.cx, top]], thick),
    stroke([[r.cx, top], [r.cx + 0.24 * s, top + 0.27 * s]], thick),
  ];
}

/** A line with a changing thickness, as an outline. */
function stroke(line: Point[], thickness: (p: number) => number): Point[] {
  const a: Point[] = [];
  const b: Point[] = [];
  line.forEach(([x, y], i) => {
    const [x0, y0] = line[Math.max(0, i - 1)]!;
    const [x1, y1] = line[Math.min(line.length - 1, i + 1)]!;
    const len = Math.hypot(x1 - x0, y1 - y0) || 1;
    const t = thickness(i / (line.length - 1)) / 2;
    const nx = (-(y1 - y0) / len) * t;
    const ny = ((x1 - x0) / len) * t;
    a.push([x + nx, y + ny]);
    b.unshift([x - nx, y - ny]);
  });
  return [...a, ...b];
}

export const polygonPath = (points: Point[]) => `M${points.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join('L')}Z`;

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/** What a row looks like at time `t` (same clock as the layout's start / end). */
export function hookProgress(row: HookRow, layout: Pick<HookLayout, 'end'>, t: number) {
  const p = clamp01((t - row.start) / ROW_IN);
  const out = clamp01((layout.end - t) / OUT);
  return {
    // Boxes wipe in from the left; plain words fade in while they shrink into place.
    opacity: (row.box ? (p > 0 ? 1 : 0) : p) * out,
    wipe: row.box ? p : 1,
    scale: row.box ? 1 : 1.25 - 0.25 * Math.sqrt(p),
    decor: clamp01((t - row.start - DECOR_DELAY) / DECOR_IN),
  };
}

let measureCtx: CanvasRenderingContext2D | null | undefined;

/** Text widths in em for a style's fonts, measured by the browser. */
export function measureEm(style: Pick<CaptionStyle, 'englishFontFamily' | 'fontFamily' | 'fontWeight' | 'fontStyle'>): (text: string) => number {
  if (measureCtx === undefined) measureCtx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext?.('2d') ?? null;
  const ctx = measureCtx;
  const font = `${style.fontStyle === 'italic' ? 'italic ' : ''}${style.fontWeight} 100px ${buildFontStack(style.englishFontFamily, style.fontFamily)}`;
  return (text) => {
    if (!ctx) return [...text].length * 0.6;
    ctx.font = font;
    return ctx.measureText(text).width / 100;
  };
}
