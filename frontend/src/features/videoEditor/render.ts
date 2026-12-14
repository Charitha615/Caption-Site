import { shakeAt } from './ai/stabilize';
import { keyedSource } from './chroma';
import { filterCss } from './filters';
import { traceShape } from './shapes';
import { drawBehindSubject } from '../../utils/subjectMask';
import { drawLookText } from './captionCanvas';
import {
  STABILIZE_ZOOM, clipEnd, fadeLevel, fontCss, tickerLocalTime, tickerSegments, type TickerStyle, joinLength, joinPartner, sourceTime, spokenWordIndex, transformAt, type AspectRatio, type Clip, type Fill, type ShapeStyle, type Track, type Transform, type Transition, type Backdrop, type Crop,
} from './model';

/**
 * Draws one frame of the project on a canvas. The preview and the export both use this,
 * so what you see while editing is what gets exported.
 */

/** Everything drawn is sized for a frame whose short side is this many pixels. */
export const BASE_SHORT_SIDE = 1080;
const TEXT_ANIM_SECONDS = 0.45;

export interface Scene {
  tracks: Track[];
  clips: Clip[];
}

/**
 * Where a clip was drawn, in canvas pixels: a rectangle (`left` … `bottom`, around the centre,
 * before `scale`) that is scaled, turned by `rotation` (radians) and centred on `cx`, `cy`.
 * The preview uses it to pick and drag elements; the export never asks for it.
 */
export interface StageBox {
  clipId: string;
  cx: number;
  cy: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
  scale: number;
  rotation: number;
}

/** Boxes of the frame being drawn, bottom first (set only while `drawFrame` runs with a list). */
let collecting: StageBox[] | null = null;
const record = (box: StageBox) => collecting?.push(box);

/** Is canvas point (x, y) inside the box? */
export function boxContains(b: StageBox, x: number, y: number): boolean {
  const cos = Math.cos(-b.rotation);
  const sin = Math.sin(-b.rotation);
  const dx = x - b.cx;
  const dy = y - b.cy;
  const s = b.scale || 1;
  const lx = (dx * cos - dy * sin) / s;
  const ly = (dx * sin + dy * cos) / s;
  return lx >= b.left && lx <= b.right && ly >= b.top && ly <= b.bottom;
}

/** The top-most element at canvas point (x, y). */
export function hitTest(boxes: StageBox[], x: number, y: number): StageBox | undefined {
  for (let i = boxes.length - 1; i >= 0; i--) if (boxContains(boxes[i]!, x, y)) return boxes[i];
  return undefined;
}

/** Gives the decoded picture for a clip: a <video> (already at the right time) or a loaded <img>. */
export type SourceLookup = (clip: Clip) => HTMLVideoElement | HTMLImageElement | undefined;

/** Output size for an aspect ratio, with `short` pixels on the short side (even numbers, as encoders need). */
export function frameSize(aspect: AspectRatio, short: number): { width: number; height: number } {
  const [a, b] = aspect.split(':').map(Number) as [number, number];
  const even = (n: number) => Math.round(n / 2) * 2;
  return a >= b ? { width: even((short * a) / b), height: short } : { width: short, height: even((short * b) / a) };
}

/** The clip on a track at time `t` (the later-starting one wins where clips overlap). */
export function activeClip(clips: Clip[], trackId: string, t: number): Clip | undefined {
  let found: Clip | undefined;
  for (const c of clips) {
    if (c.trackId === trackId && t >= c.start && t < clipEnd(c) && (!found || c.start >= found.start)) found = c;
  }
  return found;
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const easeOut = (p: number) => 1 - Math.pow(1 - p, 3);
const easeOutBack = (p: number) => 1 + 2.2 * Math.pow(p - 1, 3) + 1.2 * Math.pow(p - 1, 2);
function easeOutBounce(p: number) {
  const n = 7.5625;
  const d = 2.75;
  if (p < 1 / d) return n * p * p;
  if (p < 2 / d) return n * (p -= 1.5 / d) * p + 0.75;
  if (p < 2.5 / d) return n * (p -= 2.25 / d) * p + 0.9375;
  return n * (p -= 2.625 / d) * p + 0.984375;
}

function paintFill(ctx: CanvasRenderingContext2D, fill: Fill, w: number, h: number) {
  if (fill.to) {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, fill.from);
    g.addColorStop(1, fill.to);
    ctx.fillStyle = g;
  } else {
    ctx.fillStyle = fill.from;
  }
  ctx.fillRect(0, 0, w, h);
}

/** Runs `fn` with the canvas transformed around the frame centre. */
function aroundCentre(ctx: CanvasRenderingContext2D, w: number, h: number, fn: () => void) {
  ctx.translate(w / 2, h / 2);
  fn();
  ctx.translate(-w / 2, -h / 2);
}

/**
 * Sets up the canvas for a clip that is coming in (`dir` 'in') or going out ('out'). `p` runs from
 * 0 (fully hidden) to 1 (fully shown). Returns a CSS filter to add, if the transition needs one.
 */
export function applyTransition(ctx: CanvasRenderingContext2D, type: Transition['type'], p: number, dir: 'in' | 'out', w: number, h: number, px: number): string {
  const e = easeOut(clamp01(p));
  const away = 1 - e;
  const sign = dir === 'in' ? 1 : -1;
  switch (type) {
    case 'slide-left':
      ctx.translate(sign * away * w, 0);
      break;
    case 'slide-right':
      ctx.translate(-sign * away * w, 0);
      break;
    case 'slide-up':
      ctx.translate(0, sign * away * h);
      break;
    case 'slide-down':
      ctx.translate(0, -sign * away * h);
      break;
    case 'wipe-left':
    case 'wipe-right': {
      // The visible edge travels in the named direction.
      const fromRight = (type === 'wipe-left') === (dir === 'in');
      ctx.beginPath();
      ctx.rect(fromRight ? w * away : 0, 0, w * e, h);
      ctx.clip();
      break;
    }
    case 'circle':
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, (e * Math.hypot(w, h)) / 2, 0, Math.PI * 2);
      ctx.clip();
      break;
    case 'zoom-in':
    case 'zoom-out': {
      // Zoom in grows from small on the way in and keeps growing on the way out; zoom out is the reverse.
      const grow = (type === 'zoom-in') === (dir === 'in');
      const s = grow ? 0.6 + 0.4 * e : 1.4 - 0.4 * e;
      aroundCentre(ctx, w, h, () => ctx.scale(s, s));
      ctx.globalAlpha *= e;
      break;
    }
    case 'spin':
      aroundCentre(ctx, w, h, () => {
        ctx.rotate(sign * away * -Math.PI);
        ctx.scale(Math.max(0.01, e), Math.max(0.01, e));
      });
      ctx.globalAlpha *= e;
      break;
    case 'blur':
      ctx.globalAlpha *= e;
      return away > 0.01 ? `blur(${(away * 40 * px).toFixed(2)}px)` : '';
    default:
      break;
  }
  return '';
}

/** Applies the clip's in and out transitions at time `t`. Returns an extra CSS filter ('' for none). */
function applyTransitions(ctx: CanvasRenderingContext2D, clip: Clip, t: number, w: number, h: number, px: number): string {
  const filters: string[] = [];
  const { transitionIn: tin, transitionOut: tout } = clip;
  if (tin.type !== 'none' && tin.duration > 0 && t < clip.start + tin.duration) {
    filters.push(applyTransition(ctx, tin.type, (t - clip.start) / tin.duration, 'in', w, h, px));
  }
  if (tout.type !== 'none' && tout.duration > 0 && t > clipEnd(clip) - tout.duration) {
    filters.push(applyTransition(ctx, tout.type, (clipEnd(clip) - t) / tout.duration, 'out', w, h, px));
  }
  return filters.filter(Boolean).join(' ');
}

const joinFilters = (...parts: string[]) => parts.filter((f) => f && f !== 'none').join(' ') || 'none';

function drawPicture(
  ctx: CanvasRenderingContext2D, clip: Clip, tf: Transform, source: HTMLVideoElement | HTMLImageElement,
  w: number, h: number, px: number, extraFilter: string, t: number,
) {
  const fullW = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const fullH = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  if (!fullW || !fullH) return;
  const { crop } = tf;
  const sx = fullW * crop.left;
  const sy = fullH * crop.top;
  const sw = Math.max(1, fullW * (1 - crop.left - crop.right));
  const sh = Math.max(1, fullH * (1 - crop.top - crop.bottom));
  // A picture turned on its side fits the frame with its sides swapped.
  const sideways = Math.abs(Math.round(tf.rotation / 90)) % 2 === 1 && Math.abs(tf.rotation % 90) < 1e-6;
  const [fw, fh] = sideways ? [sh, sw] : [sw, sh];
  const fitScale = tf.fit === 'cover' ? Math.max(w / fw, h / fh) : Math.min(w / fw, h / fh);
  const stab = clip.stabilize && source instanceof HTMLVideoElement ? clip.stabilize : undefined;
  const zoom = stab ? STABILIZE_ZOOM : 1;
  const dw = sw * fitScale * tf.scale * zoom;
  const dh = sh * fitScale * tf.scale * zoom;
  record({ clipId: clip.id, cx: w / 2 + (tf.x * w) / 2, cy: h / 2 + (tf.y * h) / 2, left: -dw / 2, top: -dh / 2, right: dw / 2, bottom: dh / 2, scale: 1, rotation: (tf.rotation * Math.PI) / 180 });
  ctx.translate(w / 2 + (tf.x * w) / 2, h / 2 + (tf.y * h) / 2);
  if (tf.rotation) ctx.rotate((tf.rotation * Math.PI) / 180);
  if (stab) {
    // Move the picture back by the shake (in the picture's own direction, before any flip).
    const [cx, cy] = shakeAt(stab, sourceTime(clip, t));
    ctx.translate(cx * dw, cy * dh);
  }
  if (tf.flip || tf.flipV) ctx.scale(tf.flip ? -1 : 1, tf.flipV ? -1 : 1);
  const filter = joinFilters(filterCss(clip.filter, px), extraFilter);
  if (filter !== 'none') ctx.filter = filter;
  const keyed = clip.chroma.enabled ? keyedSource(source, sx, sy, sw, sh, clip.chroma) : null;
  if (keyed) ctx.drawImage(keyed, -dw / 2, -dh / 2, dw, dh);
  else ctx.drawImage(source, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh);
}

/** Small scratch canvas for blurred backgrounds: blurring a small copy and scaling it up is far cheaper than blurring the frame. */
let softCanvas: HTMLCanvasElement | null = null;

/**
 * Paints `src` over the whole frame (filling it, cropped to `crop`), blurred by `blur` (0 … 1) and
 * darkened by `dim`. A little bigger than the frame so the blurred edges don't show.
 */
function paintSoft(
  ctx: CanvasRenderingContext2D, src: HTMLVideoElement | HTMLImageElement, crop: Crop | null, w: number, h: number, blur: number, dim: number,
) {
  const fullW = src instanceof HTMLVideoElement ? src.videoWidth : src.naturalWidth;
  const fullH = src instanceof HTMLVideoElement ? src.videoHeight : src.naturalHeight;
  if (!fullW || !fullH) return;
  const c = crop ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const sx = fullW * c.left;
  const sy = fullH * c.top;
  const sw = Math.max(1, fullW * (1 - c.left - c.right));
  const sh = Math.max(1, fullH * (1 - c.top - c.bottom));
  const over = blur > 0 ? 1.12 : 1;
  const scale = Math.max(w / sw, h / sh) * over;
  const dw = sw * scale;
  const dh = sh * scale;
  const dx = (w - dw) / 2;
  const dy = (h - dh) / 2;

  if (blur > 0) {
    // 1/6 to 1/16 of the frame, then blurred a little more on that small canvas.
    const shrink = 6 + blur * 10;
    softCanvas ??= document.createElement('canvas');
    const small = softCanvas;
    small.width = Math.max(8, Math.round(w / shrink));
    small.height = Math.max(8, Math.round(h / shrink));
    const sctx = small.getContext('2d');
    if (sctx) {
      const k = small.width / w;
      sctx.filter = `blur(${(1 + blur * 4).toFixed(1)}px)`;
      sctx.drawImage(src, sx, sy, sw, sh, dx * k, dy * k, dw * k, dh * k);
      sctx.filter = 'none';
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(small, 0, 0, w, h);
    } else {
      ctx.drawImage(src, sx, sy, sw, sh, dx, dy, dw, dh);
    }
  } else {
    ctx.drawImage(src, sx, sy, sw, sh, dx, dy, dw, dh);
  }
  if (dim > 0) {
    ctx.fillStyle = `rgba(0, 0, 0, ${Math.min(0.8, dim)})`;
    ctx.fillRect(0, 0, w, h);
  }
}

/** The background behind a video or picture clip (see `Backdrop`), over the whole frame. */
function paintBackdrop(ctx: CanvasRenderingContext2D, clip: Clip, backdrop: Backdrop, src: HTMLVideoElement | HTMLImageElement, w: number, h: number, source: SourceLookup) {
  ctx.save();
  ctx.filter = 'none';
  if (backdrop.kind === 'color') {
    paintFill(ctx, backdrop.fill, w, h);
  } else if (backdrop.kind === 'blur') {
    paintSoft(ctx, src, clip.transform.crop, w, h, backdrop.blur, backdrop.dim);
  } else {
    const picture = source({ ...clip, kind: 'image', mediaId: backdrop.mediaId });
    if (picture instanceof HTMLImageElement && picture.complete && picture.naturalWidth) {
      paintSoft(ctx, picture, null, w, h, backdrop.blur, backdrop.dim);
    } else {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, w, h);
    }
  }
  ctx.restore();
}

/** One shape clip: placed by the clip's transform (centre, size, rotation), with its animation. */
function drawShape(ctx: CanvasRenderingContext2D, clip: Clip, shape: ShapeStyle, tf: Transform, t: number, w: number, h: number, px: number, extraFilter: string) {
  const rel = t - clip.start;
  const progress = clamp01(rel / TEXT_ANIM_SECONDS);
  let scale = 1;
  let spin = 0;
  let reveal = 1;
  switch (shape.animation) {
    case 'fade':
      ctx.globalAlpha *= progress;
      break;
    case 'pop':
      scale = 0.4 + 0.6 * easeOutBack(progress);
      ctx.globalAlpha *= clamp01(progress * 2);
      break;
    case 'wipe':
      reveal = easeOut(clamp01(rel / (TEXT_ANIM_SECONDS * 1.6)));
      break;
    case 'pulse':
      scale = 1 + 0.07 * Math.sin(rel * Math.PI * 2);
      break;
    case 'spin':
      spin = rel * Math.PI;
      break;
    default:
      break;
  }
  if (scale <= 0 || reveal <= 0) return;
  const sw = shape.width * px;
  const sh = shape.height * px;
  record({ clipId: clip.id, cx: w / 2 + (tf.x * w) / 2, cy: h / 2 + (tf.y * h) / 2, left: -sw / 2, top: -sh / 2, right: sw / 2, bottom: sh / 2, scale: tf.scale, rotation: (tf.rotation * Math.PI) / 180 });
  ctx.translate(w / 2 + (tf.x * w) / 2, h / 2 + (tf.y * h) / 2);
  if (tf.rotation || spin) ctx.rotate((tf.rotation * Math.PI) / 180 + spin);
  const s = tf.scale * scale;
  ctx.scale(tf.flip ? -s : s, tf.flipV ? -s : s);
  if (reveal < 1) {
    // Wipe: show the shape from left to right (outline included).
    // Room for the outline and the shadow.
    const pad = (shape.strokeWidth + 32) * px;
    ctx.beginPath();
    ctx.rect(-sw / 2 - pad, -sh / 2 - pad, (sw + pad * 2) * reveal, sh + pad * 2);
    ctx.clip();
  }
  if (extraFilter) ctx.filter = extraFilter;
  if (shape.shadow) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 24 * px;
    ctx.shadowOffsetY = 8 * px;
  }
  ctx.beginPath();
  traceShape(ctx, shape.type, sw, sh);
  if (shape.fill) {
    ctx.fillStyle = shape.fill;
    ctx.fill('evenodd');
    // The shadow belongs to the filled shape only, not again under its outline.
    ctx.shadowColor = 'transparent';
  }
  if (shape.stroke && shape.strokeWidth > 0) {
    ctx.strokeStyle = shape.stroke;
    // Grows with the clip's Size, like the rest of the shape (Width and Height don't change it).
    ctx.lineWidth = shape.strokeWidth * px;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
}

/** Splits text into lines that fit `maxWidth` (explicit line breaks are kept). */
function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** Gap between the end of the news and its next loop, in em. */
const TICKER_LOOP_GAP = 3;

/**
 * A news bar: a full-width bar at the text's height, an optional label box at its start, and the
 * words scrolling through the rest, looping. Words in *stars* take the highlight colour.
 */
function drawTicker(ctx: CanvasRenderingContext2D, clip: Clip, ticker: TickerStyle, tf: Transform, t: number, w: number, h: number, px: number, extraFilter: string) {
  const style = clip.style!;
  // A bar that shows now and then is hidden between its showings.
  const local = tickerLocalTime(ticker, t - clip.start);
  if (local === null) return;
  const k = px * tf.scale;
  const size = style.fontSize * k;
  const barH = Math.max(ticker.height * k, size * 1.2);
  const cy = style.y * h + (tf.y * h) / 2;
  const top = cy - barH / 2;
  record({ clipId: clip.id, cx: w / 2, cy, left: -w / 2, top: -barH / 2, right: w / 2, bottom: barH / 2, scale: 1, rotation: 0 });
  if (extraFilter) ctx.filter = extraFilter;
  ctx.fillStyle = ticker.bar;
  ctx.fillRect(0, top, w, barH);

  const font = (bold: boolean) => `${bold ? 800 : 500} ${size}px ${fontCss(style.font)}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.lineJoin = 'round';
  // The label box, which the scrolling words pass under.
  let areaLeft = 0;
  const label = ticker.label.trim();
  if (label) {
    ctx.font = font(true);
    const padX = size * 0.6;
    areaLeft = ctx.measureText(label).width + padX * 2;
  }

  const segments = tickerSegments(clip.text ?? '');
  if (segments.length) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(areaLeft, top, w - areaLeft, barH);
    ctx.clip();
    ctx.font = font(style.bold);
    const widths = segments.map((seg) => ctx.measureText(seg.text).width);
    const textW = widths.reduce((a, b) => a + b, 0);
    const unit = textW + size * TICKER_LOOP_GAP;
    const shift = local * ticker.speed * k;
    // Where the first copy starts: entering at the right edge (moving left) or at the left edge (moving right).
    const first = ticker.direction === 'right' ? areaLeft - textW + shift : w - shift;
    const step = ticker.direction === 'right' ? -unit : unit;
    // Skip copies that have fully scrolled out, then draw the ones in view.
    let n = ticker.direction === 'right'
      ? Math.max(0, Math.floor((first - w) / unit) + 1)
      : Math.max(0, Math.ceil((areaLeft - textW - first) / unit));
    for (; n < 1000; n++) {
      const x0 = first + n * step;
      if (ticker.direction === 'right' ? x0 + textW < areaLeft : x0 > w) break;
      let x = x0;
      segments.forEach((seg, i) => {
        if (x < w && x + widths[i]! > areaLeft) {
          if (style.outline) {
            ctx.strokeStyle = '#000';
            ctx.lineWidth = size * 0.14;
            ctx.strokeText(seg.text, x, cy);
          }
          ctx.fillStyle = seg.marked ? ticker.highlight : style.color;
          ctx.fillText(seg.text, x, cy);
        }
        x += widths[i]!;
      });
    }
    ctx.restore();
  }

  if (label) {
    ctx.font = font(true);
    ctx.fillStyle = ticker.labelColor;
    ctx.fillRect(0, top, areaLeft, barH);
    ctx.fillStyle = style.color;
    ctx.fillText(label, size * 0.6, cy);
  }
}

function drawText(ctx: CanvasRenderingContext2D, clip: Clip, tf: Transform, t: number, w: number, h: number, px: number, extraFilter: string) {
  const style = clip.style;
  if (!style || !clip.text) return;
  if (clip.ticker) {
    drawTicker(ctx, clip, clip.ticker, tf, t, w, h, px, extraFilter);
    return;
  }
  if (style.look) {
    // Styled like Caption Studio.
    if (extraFilter) ctx.filter = extraFilter;
    const box = drawLookText(ctx, clip, style, style.look, tf, t, w, h, px);
    if (box) record({ clipId: clip.id, ...box, scale: tf.scale, rotation: (tf.rotation * Math.PI) / 180 });
    return;
  }
  const size = style.fontSize * px;
  const progress = clamp01((t - clip.start) / TEXT_ANIM_SECONDS);
  let text = clip.text;
  let scale = 1;
  let shiftY = 0;
  let animFilter = '';
  switch (style.animation) {
    case 'fade':
      ctx.globalAlpha *= progress;
      break;
    case 'pop':
      scale = 0.6 + 0.4 * easeOutBack(progress);
      ctx.globalAlpha *= clamp01(progress * 2);
      break;
    case 'slide':
      shiftY = (1 - easeOut(progress)) * 60 * px;
      ctx.globalAlpha *= progress;
      break;
    case 'zoom':
      scale = 1.6 - 0.6 * easeOut(progress);
      ctx.globalAlpha *= progress;
      break;
    case 'blur':
      if (progress < 1) animFilter = `blur(${((1 - progress) * 18 * px).toFixed(2)}px)`;
      ctx.globalAlpha *= progress;
      break;
    case 'bounce': {
      // A little longer than the other animations so the bounces read.
      const p = clamp01((t - clip.start) / (TEXT_ANIM_SECONDS * 2));
      shiftY = -(1 - easeOutBounce(p)) * 160 * px;
      ctx.globalAlpha *= clamp01(p * 4);
      break;
    }
    case 'typewriter': {
      const typing = clamp01((t - clip.start) / Math.min(1.5, clip.duration * 0.6));
      text = text.slice(0, Math.ceil(text.length * typing));
      break;
    }
    default:
      break;
  }
  const filter = joinFilters(animFilter, extraFilter);
  if (filter !== 'none') ctx.filter = filter;

  const align = style.align ?? 'center';
  const anchor = style.x ?? 0.5;
  ctx.font = `${style.bold ? 800 : 500} ${size}px ${fontCss(style.font)}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  // Room from the anchor to the frame edge(s) the text grows towards.
  const room = align === 'center' ? 2 * Math.min(anchor, 1 - anchor) : align === 'left' ? 1 - anchor : anchor;
  // Subtitles shown word by word, or with the spoken word highlighted.
  const mode = style.animation === 'typewriter' ? 'line' : style.captionMode ?? 'line';
  const tokens = mode === 'line' ? [] : clip.text.split(/\s+/).filter(Boolean);
  const spoken = mode === 'line' ? -1 : spokenWordIndex(clip, tokens, t - clip.start);
  if (mode === 'word' && spoken >= 0) text = tokens[spoken]!;
  const source = mode === 'word' ? text : clip.text;
  // Wrap the full text so typewriter lines don't jump while typing.
  const fullLines = wrapLines(ctx, source, Math.max(w * 0.25, room * w * 0.9));
  let remaining = text.length;
  const lines = fullLines.map((line) => {
    const shown = line.slice(0, Math.max(0, remaining));
    remaining -= line.length + 1;
    return shown;
  });
  const lineHeight = size * 1.25;
  const cx = anchor * w + (tf.x * w) / 2;
  const cy = style.y * h + shiftY + (tf.y * h) / 2;
  if (collecting) {
    // The settled place (without the entrance animation), padded like a background box.
    const tw = Math.max(...fullLines.map((l) => ctx.measureText(l).width), size * 0.5);
    const padX = size * 0.35;
    const half = (fullLines.length * lineHeight) / 2 + size * 0.1;
    const left = align === 'left' ? 0 : align === 'right' ? -tw : -tw / 2;
    record({ clipId: clip.id, cx, cy: cy - shiftY, left: left - padX, top: -half, right: left + tw + padX, bottom: half, scale: tf.scale, rotation: (tf.rotation * Math.PI) / 180 });
  }
  ctx.translate(cx, cy);
  if (tf.rotation) ctx.rotate((tf.rotation * Math.PI) / 180);
  const s = scale * tf.scale;
  if (s !== 1) ctx.scale(s, s);
  const top = -((lines.length - 1) * lineHeight) / 2;
  let tokenIndex = 0;

  lines.forEach((line, i) => {
    if (!line) return;
    const ly = top + i * lineHeight;
    if (style.background) {
      const tw = ctx.measureText(line).width;
      const padX = size * 0.35;
      const padY = size * 0.14;
      const left = align === 'left' ? 0 : align === 'right' ? -tw : -tw / 2;
      ctx.fillStyle = style.background;
      ctx.beginPath();
      ctx.roundRect(left - padX, ly - lineHeight / 2 - padY / 2 + size * 0.05, tw + padX * 2, lineHeight + padY, size * 0.2);
      ctx.fill();
    }
    if (style.outline) {
      ctx.strokeStyle = '#000';
      ctx.lineWidth = size * 0.14;
      if (mode !== 'karaoke') ctx.strokeText(line, 0, ly);
    } else if (!style.background) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
      ctx.shadowBlur = 8 * px;
      ctx.shadowOffsetY = 2 * px;
    }
    if (mode === 'karaoke') {
      // Word by word, so the spoken one can take the highlight colour.
      const words = line.split(/\s+/).filter(Boolean);
      const space = ctx.measureText(' ').width;
      const lineWidth = ctx.measureText(line).width;
      let x = align === 'left' ? 0 : align === 'right' ? -lineWidth : -lineWidth / 2;
      ctx.textAlign = 'left';
      for (const word of words) {
        const ww = ctx.measureText(word).width;
        if (style.outline) ctx.strokeText(word, x, ly);
        ctx.fillStyle = tokenIndex === spoken ? style.highlight ?? '#facc15' : style.color;
        ctx.fillText(word, x, ly);
        x += ww + space;
        tokenIndex++;
      }
      ctx.textAlign = align;
    } else {
      ctx.fillStyle = style.color;
      ctx.fillText(line, 0, ly);
    }
    ctx.shadowColor = 'transparent';
  });
}

export function drawFrame(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, scene: Scene, source: SourceLookup, boxes?: StageBox[]) {
  collecting = boxes ?? null;
  try {
    paintScene(ctx, w, h, t, scene, source);
  } finally {
    collecting = null;
  }
}

function paintScene(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, scene: Scene, source: SourceLookup) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.filter = 'none';
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  ctx.restore();

  const px = Math.min(w, h) / BASE_SHORT_SIDE;
  // Tracks higher in the list are drawn on top, so paint from the bottom up.
  for (let i = scene.tracks.length - 1; i >= 0; i--) {
    const track = scene.tracks[i]!;
    if (track.kind === 'audio' || track.hidden) continue;
    const join = activeJoin(scene.clips, track.id, t);
    if (join) {
      drawJoin(ctx, join, t, w, h, px, source);
      continue;
    }
    const clip = activeClip(scene.clips, track.id, t);
    if (clip) drawClip(ctx, clip, t, w, h, px, source);
  }
}

/**
 * Draws one clip as it looks at time `t`. `before` can move or clip the canvas first (for transitions
 * between clips) and return a CSS filter to add.
 */
function drawClip(
  ctx: CanvasRenderingContext2D, clip: Clip, t: number, w: number, h: number, px: number, source: SourceLookup, before?: () => string,
) {
  const tf = transformAt(clip, t);
  const alpha = fadeLevel(clip, t) * clamp01(tf.opacity);
  if (alpha <= 0) return;
  ctx.save();
  const joinFilter = before?.() ?? '';
  ctx.globalAlpha *= alpha;
  const extraFilter = [joinFilter, applyTransitions(ctx, clip, t, w, h, px)].filter(Boolean).join(' ');
  if (clip.kind === 'color' && clip.fill) {
    record({ clipId: clip.id, cx: w / 2, cy: h / 2, left: -w / 2, top: -h / 2, right: w / 2, bottom: h / 2, scale: 1, rotation: 0 });
    if (extraFilter) ctx.filter = extraFilter;
    paintFill(ctx, clip.fill, w, h);
  } else if (clip.kind === 'shape' && clip.shape) {
    drawShape(ctx, clip, clip.shape, tf, t, w, h, px, extraFilter);
  } else if (clip.kind === 'text') {
    if (clip.style?.behindSubject) drawBehindSubject(ctx, () => drawText(ctx, clip, tf, t, w, h, px, extraFilter));
    else drawText(ctx, clip, tf, t, w, h, px, extraFilter);
  } else if (clip.kind === 'video' || clip.kind === 'image') {
    const src = source(clip);
    if (src && (!(src instanceof HTMLVideoElement) || src.readyState >= 2)) {
      if (clip.backdrop) paintBackdrop(ctx, clip, clip.backdrop, src, w, h, source);
      drawPicture(ctx, clip, tf, src, w, h, px, extraFilter, t);
    }
  }
  ctx.restore();
}

export interface ActiveJoin {
  from: Clip;
  to: Clip;
  /** 0 at the start of the transition, 1 at the cut. */
  progress: number;
}

/** The transition between two clips running on a track at time `t`, if any. */
export function activeJoin(clips: Clip[], trackId: string, t: number): ActiveJoin | undefined {
  for (const to of clips) {
    if (to.trackId !== trackId || !to.join || t >= to.start || t < to.start - to.join.duration) continue;
    const length = joinLength(clips, to);
    if (length <= 0 || t < to.start - length) continue;
    const from = joinPartner(clips, to)!;
    return { from, to, progress: clamp01((t - (to.start - length)) / length) };
  }
  return undefined;
}

const easeInOutSine = (p: number) => -(Math.cos(Math.PI * p) - 1) / 2;

/** The earlier clip blending into the later one. The later clip looks as it does at its own start. */
function drawJoin(ctx: CanvasRenderingContext2D, join: ActiveJoin, t: number, w: number, h: number, px: number, source: SourceLookup) {
  const { from, to, progress: p } = join;
  const type = to.join!.type;
  const e = easeInOutSine(p);
  // The earlier clip may end a moment before the cut (clips within the tolerance count as touching).
  const tFrom = Math.min(t, clipEnd(from) - 1e-3);
  const tTo = to.start;
  const drawFrom = (before?: () => string) => drawClip(ctx, from, tFrom, w, h, px, source, before);
  const drawTo = (before?: () => string) => drawClip(ctx, to, tTo, w, h, px, source, before);

  switch (type) {
    case 'dissolve':
      drawFrom();
      drawTo(() => {
        ctx.globalAlpha *= e;
        return '';
      });
      return;
    case 'dip-black':
    case 'dip-white': {
      // Out to the colour over the first half, in from it over the second.
      if (p < 0.5) drawFrom();
      else drawTo();
      ctx.save();
      ctx.globalAlpha = 1 - Math.abs(2 * p - 1);
      ctx.fillStyle = type === 'dip-black' ? '#000' : '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
      return;
    }
    case 'push-left':
    case 'push-right':
    case 'push-up':
    case 'push-down': {
      // The new clip pushes the old one out of the frame in the named direction.
      const [dx, dy] = type === 'push-left' ? [-w, 0] : type === 'push-right' ? [w, 0] : type === 'push-up' ? [0, -h] : [0, h];
      drawFrom(() => {
        ctx.translate(dx * e, dy * e);
        return '';
      });
      drawTo(() => {
        ctx.translate(-dx * (1 - e), -dy * (1 - e));
        return '';
      });
      return;
    }
    case 'zoom-in':
    case 'zoom-out':
    case 'spin':
    case 'blur':
      // The old clip goes out the same way while the new one comes in over it.
      drawFrom(() => applyTransition(ctx, type, 1 - p, 'out', w, h, px));
      drawTo(() => applyTransition(ctx, type, p, 'in', w, h, px));
      return;
    default:
      // Wipes and the circle reveal the new clip over the old one.
      drawFrom();
      drawTo(() => applyTransition(ctx, type, p, 'in', w, h, px));
  }
}
