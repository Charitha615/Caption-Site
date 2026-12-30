/**
 * Draws a subtitle line styled like Caption Studio (`style.look`) on a canvas, for the preview and
 * the export alike. It follows the studio's CaptionBox: the same box, stroke, shadow, word-by-word
 * karaoke / word box, key word, word fade / reveal and entrance motions.
 */
import { buildFontStack, ensureEditorFonts } from '../editor/model/fonts';
import { cascadeOpacity, cascadeWindows, revealWindows, type CascadeWindow } from '../editor/utils/cascade';
import { withOpacity } from '../editor/utils/captionStyle';
import { keywordIndex } from '../editor/utils/keyword';
import { splitGraphemes } from '../editor/utils/unicode';
import { hookLayout, hookProgress, measureEm, polygonPath, HOOK_BASELINE } from '../editor/utils/hook';
import type { Clip, SubtitleLook, TextStyle, Transform } from './model';
import { anchorOf } from './subtitleLook';

/** The settled box (without the entrance motion), around the anchor point (`cx`, `cy`). */
export interface LookBox {
  cx: number;
  cy: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface Token {
  text: string;
  /** Starts a new line (a line break in the text). */
  breakBefore: boolean;
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const easeOut = (p: number) => 1 - Math.pow(1 - p, 3);
/** Springy, like the studio's cubic-bezier(0.2, 0.9, 0.3, 1.25). */
const easeOutBack = (p: number) => 1 + 2.2 * Math.pow(p - 1, 3) + 1.2 * Math.pow(p - 1, 2);

/** Seconds of each entrance, as in the studio's CSS. */
const ENTRANCE: Partial<Record<SubtitleLook['animation'], number>> = { fade: 0.28, pop: 0.34, bounce: 0.55, slide: 0.32, zoom: 0.26, tilt: 0.32, wipe: 0.42 };

function tokensOf(text: string): Token[] {
  const out: Token[] = [];
  text.split('\n').forEach((paragraph, p) => {
    paragraph.split(/\s+/).filter(Boolean).forEach((word, i) => out.push({ text: word, breakBefore: p > 0 && i === 0 }));
  });
  return out;
}

/** Word timings in seconds from the line's start: the spoken ones when they fit, otherwise shared by length. */
function wordTimes(clip: Clip, words: Token[]): Array<{ start: number; end: number }> {
  if (clip.words && clip.words.length === words.length) return clip.words.map((w) => ({ start: w.t, end: w.e }));
  const weights = words.map((w) => Math.max(1, w.text.length));
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  let at = 0;
  return weights.map((wt) => {
    const d = (wt / total) * clip.duration;
    const span = { start: at, end: at + d };
    at += d;
    return span;
  });
}

const fontOf = (look: SubtitleLook, size: number) =>
  `${look.fontStyle === 'italic' ? 'italic ' : ''}${look.fontWeight} ${size.toFixed(2)}px ${buildFontStack(look.englishFontFamily, look.fontFamily)}`;

type SpacingContext = CanvasRenderingContext2D & { letterSpacing?: string };

export function drawLookText(
  ctx: CanvasRenderingContext2D,
  clip: Clip,
  style: TextStyle,
  look: SubtitleLook,
  tf: Transform,
  t: number,
  w: number,
  h: number,
  px: number,
): LookBox | null {
  const raw = clip.text ?? '';
  const text = look.textTransform === 'uppercase' ? raw.toUpperCase() : raw;
  const tokens = tokensOf(text);
  if (tokens.length === 0) return null;
  if (look.hook && look.hook !== 'none') return drawHook(ctx, clip, style, look, tf, t - clip.start, w, h, px, wordTimes(clip, tokens).map((wt, i) => ({ ...wt, text: tokens[i]!.text })));
  const local = t - clip.start;
  const words = tokens.map((tk) => tk.text);

  // What the clock shows: the spoken word, typed letters, each word's opacity.
  const typewriter = look.animation === 'typewriter';
  const mode = look.animation === 'karaoke' ? 'karaoke' : look.animation === 'highlight' ? 'box' : 'none';
  const times = wordTimes(clip, tokens);
  let active = -1;
  if (mode !== 'none') {
    for (let i = 0; i < times.length; i++) if (local >= times[i]!.start && local < times[i]!.end) { active = i; break; }
  }
  const windows: CascadeWindow[] | null = typewriter
    ? null
    : look.lineTransition === 'cascade'
      ? cascadeWindows(tokens.length, 0, clip.duration)
      : look.lineTransition === 'reveal' ? revealWindows(times, 0, clip.duration) : null;
  let typed = Infinity;
  if (typewriter) {
    const count = splitGraphemes(text).length;
    const revealTime = Math.max(0.3, Math.min(clip.duration, count * 0.06));
    typed = Math.ceil(clamp01(local / revealTime) * count);
  }
  const key = keywordIndex(words, look, clip.keyWord);
  const stack = key >= 0 && look.emphasis === 'stack';

  // Sizes and widths.
  const base = style.fontSize * px;
  const sizes = words.map((_, i) => (i === key ? base * (look.emphasisScale / 100) : base));
  const spacing = 'letterSpacing' in ctx;
  if (spacing) (ctx as SpacingContext).letterSpacing = `${(look.letterSpacing * px).toFixed(2)}px`;
  const widths = words.map((word, i) => {
    ctx.font = fontOf(look, sizes[i]!);
    return ctx.measureText(word).width;
  });
  ctx.font = fontOf(look, base);
  const space = ctx.measureText(' ').width;

  // Lines that fit the box: the studio's max width (a share of the frame width) less the padding.
  const align = style.align ?? 'center';
  const padX = look.padding * px;
  const padY = look.padding * 0.6 * px;
  const maxLine = Math.max(base * 2, (look.maxWidth / 100) * w - padX * 2);
  const lines: number[][] = [];
  let line: number[] = [];
  let lineWidth = 0;
  tokens.forEach((tk, i) => {
    const forced = tk.breakBefore || (stack && (i === key || i - 1 === key));
    const next = line.length ? lineWidth + space + widths[i]! : widths[i]!;
    if (line.length && (forced || next > maxLine)) {
      lines.push(line);
      line = [i];
      lineWidth = widths[i]!;
    } else {
      line.push(i);
      lineWidth = next;
    }
  });
  if (line.length) lines.push(line);
  const lineWidths = lines.map((l) => l.reduce((sum, i, n) => sum + widths[i]! + (n ? space : 0), 0));
  const lineHeights = lines.map((l) => Math.max(...l.map((i) => sizes[i]!)) * look.lineHeight);
  const boxW = Math.max(...lineWidths) + padX * 2;
  const boxH = lineHeights.reduce((a, b) => a + b, 0) + padY * 2;
  // The box's anchor point sits at (x, y), as in Caption Studio ('bottom-center': its bottom middle).
  const anchor = anchorOf(style);
  const [row, col] = anchor === 'center' ? ['mid', 'center'] : anchor.split('-');
  const left = col === 'left' ? 0 : col === 'right' ? -boxW : -boxW / 2;
  const top = row === 'top' ? 0 : row === 'bottom' ? -boxH : -boxH / 2;
  const cx = (style.x ?? 0.5) * w + (tf.x * w) / 2;
  const cy = style.y * h + (tf.y * h) / 2;

  // The entrance.
  const length = ENTRANCE[look.animation];
  const p = length ? clamp01(local / length) : 1;
  let alpha = 1;
  let scale = 1;
  let shiftY = 0;
  let tilt = 0;
  let wipe = 1;
  switch (look.animation) {
    case 'fade': alpha = easeOut(p); break;
    case 'pop': alpha = clamp01(p * 2); scale = 0.6 + 0.4 * easeOutBack(p); break;
    case 'slide': alpha = easeOut(p); shiftY = (1 - easeOut(p)) * 0.35 * boxH; break;
    case 'zoom': alpha = easeOut(p); scale = 1.35 - 0.35 * easeOut(p); break;
    case 'tilt': alpha = easeOut(p); tilt = (1 - easeOut(p)) * 9; break;
    case 'wipe': wipe = easeOut(p); break;
    case 'bounce': {
      // -45% → +7% (at 55%) → -2% (at 78%) → 0, of the box height; fully shown from 55%.
      const k = p < 0.55 ? -0.45 + 0.52 * easeOut(p / 0.55) : p < 0.78 ? 0.07 - 0.09 * ((p - 0.55) / 0.23) : -0.02 + 0.02 * ((p - 0.78) / 0.22);
      shiftY = k * boxH;
      alpha = clamp01(p / 0.55);
      break;
    }
    default: break;
  }

  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(cx, cy);
  if (tf.rotation) ctx.rotate((tf.rotation * Math.PI) / 180);
  const s = scale * tf.scale;
  if (s !== 1) ctx.scale(s, s);
  if (tilt) ctx.rotate((tilt * Math.PI) / 180);
  if (shiftY) ctx.translate(0, shiftY);
  if (wipe < 1) {
    ctx.beginPath();
    ctx.rect(left - boxW, top - boxH, boxW + (boxW * 2) * wipe, boxH * 3);
    ctx.clip();
  }

  if (look.backgroundOpacity > 0) {
    ctx.fillStyle = withOpacity(look.backgroundColor, look.backgroundOpacity);
    ctx.beginPath();
    ctx.roundRect(left, top, boxW, boxH, Math.min(look.borderRadius * px, boxH / 2));
    ctx.fill();
  }

  // Where each word goes.
  const placed: Array<{ i: number; x: number; y: number; shown: string }> = [];
  let y = top + padY;
  let toType = typed;
  lines.forEach((l, n) => {
    const lw = lineWidths[n]!;
    const lh = lineHeights[n]!;
    let x = lineStart(align, left, boxW, padX, lw);
    for (const i of l) {
      let shown = words[i]!;
      if (typewriter) {
        const g = splitGraphemes(shown);
        shown = g.slice(0, Math.max(0, toType)).join('');
        toType -= g.length + 1;
      }
      placed.push({ i, x, y: y + lh / 2, shown });
      x += widths[i]! + space;
    }
    y += lh;
  });

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const shadow = look.shadowOpacity > 0 && (look.shadowBlur > 0 || look.shadowOffsetX !== 0 || look.shadowOffsetY !== 0);
  const colourOf = (i: number) =>
    mode === 'karaoke' && i === active ? look.highlightColor
      : mode === 'box' && i === active ? look.highlightTextColor
        : i === key ? look.emphasisColor : look.textColor;
  const opacityOf = (i: number) => (windows ? cascadeOpacity(windows[i]!, local) : 1);
  const baseAlpha = ctx.globalAlpha;

  /** Runs `fn` for each shown word, with its font and opacity. (Like the studio, the spoken word keeps its size.) */
  const eachWord = (fn: (word: { i: number; x: number; y: number; shown: string; size: number }) => void) => {
    for (const word of placed) {
      if (!word.shown) continue;
      const opacity = opacityOf(word.i);
      if (opacity <= 0) continue;
      const size = sizes[word.i]!;
      ctx.globalAlpha = baseAlpha * opacity;
      ctx.font = fontOf(look, size);
      fn({ ...word, size });
    }
  };

  // Word box behind the spoken word.
  if (mode === 'box' && active >= 0) {
    eachWord(({ i, x, y: wy, size }) => {
      if (i !== active) return;
      // The word's own box grown by 0.14 em on every side, corners 0.18 em (the studio's word box).
      const pad = size * 0.14;
      ctx.fillStyle = look.highlightColor;
      ctx.beginPath();
      ctx.roundRect(x - pad, wy - size * 0.6 - pad, widths[i]! + pad * 2, size * 1.2 + pad * 2, size * 0.18 + pad);
      ctx.fill();
    });
  }

  // Under layer: the stroke (or the text itself) with the shadow, like the studio's stroke layer.
  if (shadow) {
    ctx.shadowColor = withOpacity(look.shadowColor, look.shadowOpacity);
    ctx.shadowBlur = look.shadowBlur * px;
    ctx.shadowOffsetX = look.shadowOffsetX * px;
    ctx.shadowOffsetY = look.shadowOffsetY * px;
  }
  if (look.outlineWidth > 0) {
    ctx.strokeStyle = look.outlineColor;
    ctx.lineWidth = look.outlineWidth * 2 * px;
    eachWord(({ x, y: wy, shown }) => {
      ctx.fillStyle = look.outlineColor;
      ctx.strokeText(shown, x, wy);
      ctx.fillText(shown, x, wy);
    });
  } else if (shadow) {
    eachWord(({ i, x, y: wy, shown }) => {
      ctx.fillStyle = colourOf(i);
      ctx.fillText(shown, x, wy);
    });
  }
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  // Fill layer on top.
  eachWord(({ i, x, y: wy, shown }) => {
    ctx.fillStyle = colourOf(i);
    ctx.fillText(shown, x, wy);
  });

  if (spacing) (ctx as SpacingContext).letterSpacing = '0px';
  ctx.restore();
  return { cx, cy, left, top, right: left + boxW, bottom: top + boxH };
}

/** A hook layout (words stacked like a poster), the same drawing as the studio's HookCaption. */
function drawHook(
  ctx: CanvasRenderingContext2D, clip: Clip, style: TextStyle, look: SubtitleLook, tf: Transform, local: number,
  w: number, h: number, px: number, words: Array<{ text: string; start: number; end: number }>,
): LookBox | null {
  const layout = hookLayout(words, 0, clip.duration, { ...look, fontSize: style.fontSize, textAlign: style.align ?? 'center' }, ((look.maxWidth / 100) * w) / px, measureEm(look));
  if (!layout) return null;
  const boxW = layout.width * px;
  const boxH = layout.height * px;
  const anchor = anchorOf(style);
  const [row, col] = anchor === 'center' ? ['mid', 'center'] : anchor.split('-');
  const left = col === 'left' ? 0 : col === 'right' ? -boxW : -boxW / 2;
  const top = row === 'top' ? 0 : row === 'bottom' ? -boxH : -boxH / 2;
  const cx = (style.x ?? 0.5) * w + (tf.x * w) / 2;
  const cy = style.y * h + (tf.y * h) / 2;

  ctx.save();
  ctx.translate(cx, cy);
  if (tf.rotation) ctx.rotate((tf.rotation * Math.PI) / 180);
  if (tf.scale !== 1) ctx.scale(tf.scale, tf.scale);
  ctx.translate(left + boxW / 2, top);
  ctx.scale(px, px); // from here on: 1080p reference units, x = 0 in the middle, y = 0 at the top
  const baseAlpha = ctx.globalAlpha;
  // Canvas shadows ignore the transform, so they are sized in real pixels.
  const real = px * tf.scale;
  const noShadow = () => { ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0; };
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round';
  if ('letterSpacing' in ctx) (ctx as SpacingContext).letterSpacing = '0px';
  for (const r of layout.rows) {
    const p = hookProgress(r, layout, local);
    if (p.opacity <= 0) continue;
    ctx.save();
    ctx.globalAlpha = baseAlpha * p.opacity;
    if (r.box && p.wipe < 1) {
      ctx.beginPath();
      ctx.rect(r.left, r.top, (r.right - r.left) * p.wipe, r.bottom - r.top);
      ctx.clip();
    }
    ctx.translate(r.cx, r.cy);
    ctx.rotate((r.rot * Math.PI) / 180);
    if (r.box) {
      ctx.fillStyle = r.box.color;
      ctx.beginPath();
      ctx.roundRect(-r.w / 2, -r.h / 2, r.w, r.h, r.box.radius);
      ctx.fill();
    }
    ctx.font = fontOf(look, r.size);
    for (const l of r.lines) {
      ctx.save();
      ctx.translate(0, l.dy);
      ctx.scale(p.scale, p.scale);
      const y = r.size * HOOK_BASELINE;
      if (!r.box) {
        if (r.glow) {
          ctx.shadowColor = r.color;
          ctx.shadowBlur = r.glow * real;
          ctx.fillStyle = r.color;
          ctx.fillText(l.text, 0, y);
        }
        if (look.shadowOpacity > 0) {
          ctx.shadowColor = withOpacity(look.shadowColor, look.shadowOpacity);
          ctx.shadowBlur = look.shadowBlur * real;
          ctx.shadowOffsetX = look.shadowOffsetX * real;
          ctx.shadowOffsetY = look.shadowOffsetY * real;
        }
        if (look.outlineWidth > 0) {
          ctx.strokeStyle = look.outlineColor;
          ctx.lineWidth = look.outlineWidth * 2;
          ctx.strokeText(l.text, 0, y);
          noShadow();
        }
      }
      ctx.fillStyle = r.color;
      ctx.fillText(l.text, 0, y);
      noShadow();
      ctx.restore();
    }
    ctx.restore();
    if (r.decor && p.decor > 0) {
      const d = r.decor;
      ctx.save();
      ctx.globalAlpha = baseAlpha * p.opacity;
      ctx.beginPath();
      ctx.rect(d.left, d.top, (d.right - d.left) * p.decor, d.bottom - d.top);
      ctx.clip();
      ctx.fillStyle = d.color;
      for (const poly of d.polygons) ctx.fill(new Path2D(polygonPath(poly)));
      ctx.restore();
    }
  }
  ctx.restore();
  return { cx, cy, left, top, right: left + boxW, bottom: top + boxH };
}

/** Left edge of a line inside the box, for the text alignment. */
function lineStart(align: TextStyle['align'], left: number, boxW: number, padX: number, lineWidth: number) {
  if (align === 'left') return left + padX;
  if (align === 'right') return left + boxW - padX - lineWidth;
  return left + (boxW - lineWidth) / 2;
}

/** The studio fonts these clips use, as CSS font specs to load. */
export function lookFonts(clips: Clip[]): string[] {
  const specs = new Set<string>();
  for (const c of clips) {
    const look = c.style?.look;
    if (!look) continue;
    specs.add(fontOf(look, 64));
    if (look.fontWeight !== 400) specs.add(`${look.fontStyle === 'italic' ? 'italic ' : ''}400 64px ${buildFontStack(look.englishFontFamily, look.fontFamily)}`);
  }
  return [...specs];
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Loads the studio fonts the clips use, so the first exported frames don't fall back to a system
 * font. Gives up quietly after a few seconds (offline: the fallback font is used).
 */
export async function loadLookFonts(clips: Clip[]): Promise<void> {
  const specs = lookFonts(clips);
  if (specs.length === 0 || typeof document === 'undefined' || !document.fonts) return;
  ensureEditorFonts();
  const sheets = [...document.querySelectorAll<HTMLLinkElement>('link[data-editor-font]')]
    .filter((link) => !link.sheet)
    .map((link) => new Promise<void>((resolve) => {
      link.addEventListener('load', () => resolve(), { once: true });
      link.addEventListener('error', () => resolve(), { once: true });
    }));
  await Promise.race([Promise.all(sheets), wait(4000)]);
  await Promise.race([Promise.all(specs.map((spec) => document.fonts.load(spec, 'Aa අ').catch(() => []))), wait(4000)]);
}
