import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Crop, Droplets, Maximize2, X } from 'lucide-react';
import { PhoneViewOverlay } from './PhoneView';
import { previewAudioContext, voiceChain } from '../audio';
import { setRate } from '../exporter';
import {
  ASPECTS, DEFAULT_BLUR_BACKDROP, clipEnd, clipPictureRatio, coverAnchor, fadeLevel, joinLength, mismatchesFrame, needsBackdrop, ratioLabel, sourceTime, type Clip, type MediaItem,
} from '../model';
import { BACKDROP_LABELS } from '../backdrop';
import { drawFrame, hitTest, type StageBox } from '../render';
import {
  canDrag, canRotate, moveOnStage, resizeOnStage, rotateOnStage, snapDegrees, startStageDrag, startStageResize, startStageRotate,
  type StageDrag, type StageResize, type StageRotate,
} from '../stageDrag';
import { previewLookup, previewVideos } from '../sources';
import { useVideoEditorStore } from '../store';
import { loadSubjectSegmenter } from '../../../utils/subjectMask';

/** Clips that start this soon get their element ready ahead of time, so cuts don't flash. */
const PRELOAD_SECONDS = 2;

/** Keeps a <video>/<audio> element in step with the timeline (time, speed, volume with fades). */
function useSyncedMedia(ref: React.RefObject<HTMLMediaElement | null>, clip: Clip, muted: boolean, lead = 0) {
  const playhead = useVideoEditorStore((s) => s.playhead);
  const playing = useVideoEditorStore((s) => s.playing);
  // Text behind the person needs the person detector; start loading it as soon as such text exists.
  const needsSubject = useVideoEditorStore((s) => s.clips.some((c) => c.style?.behindSubject));
  useEffect(() => {
    if (needsSubject) void loadSubjectSegmenter().catch(() => undefined);
  }, [needsSubject]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // `lead`: a transition from the clip before shows this one's picture a little early (silent until it starts).
    const audible = playhead >= clip.start && playhead < clipEnd(clip);
    const shown = playhead >= clip.start - lead && playhead < clipEnd(clip);
    const raw = sourceTime(clip, playhead);
    // With no footage before the in-point, the first frame waits until the clip's own start.
    const running = shown && raw >= 0;
    const target = running ? raw : shown ? 0 : clip.offset;
    setRate(el, clip.speed);
    el.volume = Math.min(1, clip.volume * fadeLevel(clip, playhead));
    el.muted = muted || !audible;
    if (playing && running) {
      // Let the element play on its own; only correct it when it drifts.
      if (Math.abs(el.currentTime - target) > 0.3 * Math.max(1, clip.speed)) el.currentTime = target;
      if (clip.denoise) void previewAudioContext()?.resume().catch(() => undefined);
      if (el.paused) void el.play().catch(() => undefined);
    } else {
      if (!el.paused) el.pause();
      if (Math.abs(el.currentTime - target) > 0.02) el.currentTime = target;
    }
  }, [ref, clip, playhead, playing, muted, lead]);
}

/**
 * Sends the element's sound through the voice clean-up chain. An element can be routed only once,
 * so the elements are keyed by the clean-up setting and re-created when it changes.
 */
function useVoiceCleanup(ref: React.RefObject<HTMLMediaElement | null>, enabled: boolean) {
  useLayoutEffect(() => {
    const el = ref.current;
    const ctx = enabled ? previewAudioContext() : null;
    if (!el || !ctx) return;
    let source: MediaElementAudioSourceNode;
    try {
      source = ctx.createMediaElementSource(el);
    } catch {
      return;
    }
    const chain = voiceChain(ctx);
    source.connect(chain.input);
    chain.output.connect(ctx.destination);
    return () => {
      source.disconnect();
      chain.output.disconnect();
    };
  }, [ref, enabled]);
}

function VideoSource({ clip, media, muted, lead }: { clip: Clip; media: MediaItem; muted: boolean; lead: number }) {
  const ref = useRef<HTMLVideoElement>(null);
  useSyncedMedia(ref, clip, muted, lead);
  useVoiceCleanup(ref, clip.denoise);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    previewVideos.set(clip.id, el);
    return () => {
      if (previewVideos.get(clip.id) === el) previewVideos.delete(clip.id);
    };
  }, [clip.id]);
  return <video ref={ref} src={media.url} playsInline preload="auto" />;
}

function AudioSource({ clip, media, muted }: { clip: Clip; media: MediaItem; muted: boolean }) {
  const ref = useRef<HTMLAudioElement>(null);
  useSyncedMedia(ref, clip, muted);
  useVoiceCleanup(ref, clip.denoise);
  return <audio ref={ref} src={media.url} preload="auto" />;
}

/**
 * Shown over the preview when the selected video or picture has another shape than the frame
 * (say a 9:16 phone video in a 16:9 project): fill the bars with a blurred copy of it (more
 * backgrounds in the clip's Background section), or crop it to fill the frame and pick which part
 * stays, or show the whole picture again.
 */
function FrameFitBar({ frameRatio, aspectLabel }: { frameRatio: number; aspectLabel: string }) {
  const clip = useVideoEditorStore((s) => (s.selectedIds.length <= 1 ? s.clips.find((c) => c.id === s.selectedId) : undefined));
  const media = useVideoEditorStore((s) => s.media);
  const clips = useVideoEditorStore((s) => s.clips);
  if (!clip) return null;
  const byId = new Map(media.map((m) => [m.id, m]));
  const item = clip.mediaId ? byId.get(clip.mediaId) : undefined;
  if (!mismatchesFrame(clip, item, frameRatio)) return null;

  const ratio = clipPictureRatio(clip, item)!;
  const noun = clip.kind === 'video' ? 'video' : 'picture';
  const { updateClip, updateClips } = useVideoEditorStore.getState();
  const fill = { transform: { fit: 'cover' as const, scale: 1, x: 0, y: 0 } };
  // Other full-size clips with the same problem, still showing bars.
  const others = clips.filter((c) => c.id !== clip.id && c.transform.fit === 'contain' && mismatchesFrame(c, c.mediaId ? byId.get(c.mediaId) : undefined, frameRatio));

  if (clip.transform.fit === 'contain') {
    if (clip.backdrop) {
      return (
        <div className="ve-fit-bar" role="group" aria-label="Frame fit">
          <span>Background: {BACKDROP_LABELS[clip.backdrop.kind]} · change it under Background</span>
          <button type="button" onClick={() => updateClip(clip.id, { backdrop: null })} title="Back to black bars">
            <X size={14} aria-hidden="true" /> Remove
          </button>
          <button type="button" onClick={() => updateClip(clip.id, fill)} title={`Crop the ${noun} so it fills the ${aspectLabel} frame instead`}>
            <Crop size={14} aria-hidden="true" /> Crop to {aspectLabel}
          </button>
        </div>
      );
    }
    const blur = { backdrop: { ...DEFAULT_BLUR_BACKDROP } };
    const bare = others.filter((c) => needsBackdrop(c, c.mediaId ? byId.get(c.mediaId) : undefined, frameRatio));
    return (
      <div className="ve-fit-bar" role="group" aria-label="Frame fit">
        <span>This {noun} is {ratioLabel(ratio)}, the frame is {aspectLabel}</span>
        <button type="button" className="is-primary" onClick={() => updateClip(clip.id, blur)} title={`Keep the whole ${noun} and fill the bars with a blurred copy of it`}>
          <Droplets size={14} aria-hidden="true" /> Blur background
        </button>
        {bare.length > 0 && (
          <button type="button" onClick={() => updateClips([clip.id, ...bare.map((c) => c.id)], blur)} title={`Also fill the bars of the other ${bare.length} clips that don't fit the frame`}>
            Blur all {bare.length + 1}
          </button>
        )}
        <button type="button" onClick={() => updateClip(clip.id, fill)} title={`Crop the ${noun} so it fills the ${aspectLabel} frame with no bars`}>
          <Crop size={14} aria-hidden="true" /> Crop to {aspectLabel}
        </button>
        {others.length > 0 && (
          <button type="button" onClick={() => updateClips([clip.id, ...others.map((c) => c.id)], fill)} title={`Also crop the other ${others.length} clips that don't fit the frame`}>
            Crop all {others.length + 1}
          </button>
        )}
      </div>
    );
  }

  // Filled: choose the part that stays.
  const anchors = (['start', 'centre', 'end'] as const).map((where) => ({ where, ...coverAnchor(ratio, frameRatio, where) }));
  const axis = anchors[0].axis;
  const names = axis === 'x' ? { start: 'Left', centre: 'Centre', end: 'Right' } : { start: 'Top', centre: 'Centre', end: 'Bottom' };
  const hasKeys = !!clip.keyframes?.[axis]?.length;
  return (
    <div className="ve-fit-bar" role="group" aria-label="Frame fit">
      {!hasKeys && (
        <span className="ve-fit-anchors" role="group" aria-label="Part to keep">
          <span>Keep</span>
          {anchors.map((a) => {
            const on = Math.abs(clip.transform[axis] - a.value) < 0.01;
            return (
              <button key={a.where} type="button" className={on ? 'is-on' : ''} aria-pressed={on} onClick={() => updateClip(clip.id, { transform: { [axis]: a.value, scale: 1 } })}>
                {names[a.where]}
              </button>
            );
          })}
        </span>
      )}
      <button type="button" onClick={() => updateClip(clip.id, { transform: { fit: 'contain', scale: 1, x: 0, y: 0 } })} title={`Show the whole ${noun} with bars`}>
        <Maximize2 size={14} aria-hidden="true" /> Show whole {noun}
      </button>
    </div>
  );
}

/** Within this many screen pixels of the frame's centre line, a dragged element snaps onto it. */
const SNAP_PX = 8;
/** A press that moves less than this is a click (select), not a drag. */
const DRAG_START_PX = 3;
const ACCENT = '#8b5cf6';
/** Half the size of a corner handle, and how close (screen pixels) a press must be to grab it. */
const HANDLE_PX = 5;
const HANDLE_GRAB_PX = 12;

/** The four corners of a box on the canvas (top-left, top-right, bottom-right, bottom-left), rotation included. */
function boxCorners(b: StageBox): [number, number][] {
  const s = b.scale || 1;
  const cos = Math.cos(b.rotation);
  const sin = Math.sin(b.rotation);
  return ([[b.left, b.top], [b.right, b.top], [b.right, b.bottom], [b.left, b.bottom]] as const).map(([lx, ly]) => [
    b.cx + lx * s * cos - ly * s * sin,
    b.cy + lx * s * sin + ly * s * cos,
  ]);
}

/** A corner handle of a selected element under canvas point (x, y). */
function cornerAt(boxes: StageBox[], selected: string[], x: number, y: number, reach: number): { box: StageBox; corner: number } | undefined {
  for (let i = boxes.length - 1; i >= 0; i--) {
    const box = boxes[i]!;
    if (!selected.includes(box.clipId)) continue;
    const corner = boxCorners(box).findIndex(([cx, cy]) => Math.hypot(cx - x, cy - y) <= reach);
    if (corner >= 0) return { box, corner };
  }
  return undefined;
}

/** How far (screen pixels) the rotate knob sits above the element's top edge, and its radius. */
const ROTATE_OFFSET_PX = 26;
const ROTATE_KNOB_PX = 6;

/** The rotate knob of a box and the middle of its top edge (where the knob's stem starts), on the canvas. */
function rotateKnob(b: StageBox, scale: number): { x: number; y: number; baseX: number; baseY: number } {
  const s = b.scale || 1;
  const cos = Math.cos(b.rotation);
  const sin = Math.sin(b.rotation);
  const mx = ((b.left + b.right) / 2) * s;
  const top = b.top * s;
  const at = (ly: number) => [b.cx + mx * cos - ly * sin, b.cy + mx * sin + ly * cos] as const;
  const [baseX, baseY] = at(top);
  const [x, y] = at(top - ROTATE_OFFSET_PX * scale);
  return { x, y, baseX, baseY };
}

/** The rotate knob of a rotatable selected element under canvas point (x, y). */
function knobAt(boxes: StageBox[], rotatable: string[], x: number, y: number, scale: number): StageBox | undefined {
  for (let i = boxes.length - 1; i >= 0; i--) {
    const box = boxes[i]!;
    if (!rotatable.includes(box.clipId)) continue;
    const k = rotateKnob(box, scale);
    if (Math.hypot(k.x - x, k.y - y) <= HANDLE_GRAB_PX * scale) return box;
  }
  return undefined;
}

/** Selected elements that can be turned with the knob. */
function rotatableIds(): string[] {
  const s = useVideoEditorStore.getState();
  return s.selectedIds.filter((id) => {
    const clip = s.clips.find((c) => c.id === id);
    return !!clip && canRotate(clip, s.tracks);
  });
}

/** Resize cursor for a corner, turned with the element. */
function cornerCursor(corner: number, rotation: number): string {
  const base = corner % 2 === 0 ? 45 : 135;
  const angle = (((base + (rotation * 180) / Math.PI) % 180) + 180) % 180;
  return angle < 22.5 || angle >= 157.5 ? 'ew-resize' : angle < 67.5 ? 'nwse-resize' : angle < 112.5 ? 'ns-resize' : 'nesw-resize';
}

/** Draws the selection outline (and snap guides) over the preview frame. Never part of the export. */
function drawOverlay(
  ctx: CanvasRenderingContext2D, boxes: StageBox[], selected: string[], rotatable: string[], guides: { x: boolean; y: boolean }, w: number, h: number, dpr: number, label: string | null,
) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.filter = 'none';
  ctx.shadowColor = 'transparent';
  if (guides.x || guides.y) {
    ctx.strokeStyle = '#f472b6';
    ctx.lineWidth = dpr;
    ctx.setLineDash([6 * dpr, 4 * dpr]);
    ctx.beginPath();
    if (guides.x) {
      ctx.moveTo(w / 2, 0);
      ctx.lineTo(w / 2, h);
    }
    if (guides.y) {
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }
  for (const b of boxes) {
    if (!selected.includes(b.clipId)) continue;
    ctx.save();
    ctx.translate(b.cx, b.cy);
    ctx.rotate(b.rotation);
    const s = b.scale || 1;
    const x = b.left * s;
    const y = b.top * s;
    const bw = (b.right - b.left) * s;
    const bh = (b.bottom - b.top) * s;
    ctx.lineWidth = 3 * dpr;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.strokeRect(x, y, bw, bh);
    ctx.lineWidth = 1.5 * dpr;
    ctx.strokeStyle = ACCENT;
    ctx.strokeRect(x, y, bw, bh);
    // Corner marks.
    ctx.fillStyle = '#fff';
    const k = HANDLE_PX * dpr;
    for (const [cx, cy] of [[x, y], [x + bw, y], [x, y + bh], [x + bw, y + bh]] as const) {
      ctx.fillRect(cx - k, cy - k, k * 2, k * 2);
      ctx.strokeRect(cx - k, cy - k, k * 2, k * 2);
    }
    ctx.restore();
    if (rotatable.includes(b.clipId)) {
      // Rotate knob on a short stem above the top edge.
      const k = rotateKnob(b, dpr);
      ctx.lineWidth = 1.5 * dpr;
      ctx.strokeStyle = ACCENT;
      ctx.beginPath();
      ctx.moveTo(k.baseX, k.baseY);
      ctx.lineTo(k.x, k.y);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(k.x, k.y, ROTATE_KNOB_PX * dpr, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.stroke();
    }
    if (label) {
      // Size readout while resizing, above the element's top edge.
      const [tx, ty] = boxCorners(b).reduce((top, c) => (c[1] < top[1] ? c : top));
      ctx.font = `600 ${12 * dpr}px system-ui, sans-serif`;
      const tw = ctx.measureText(label).width + 12 * dpr;
      const lx = Math.min(Math.max(tx - tw / 2, 4 * dpr), w - tw - 4 * dpr);
      const ly = Math.max(ty - 28 * dpr, 4 * dpr);
      ctx.fillStyle = ACCENT;
      ctx.beginPath();
      ctx.roundRect(lx, ly, tw, 20 * dpr, 6 * dpr);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, lx + 6 * dpr, ly + 10 * dpr);
    }
  }
  ctx.restore();
}

/** Centre of a box on the canvas, as it looks (rotation included). */
function boxCentre(b: StageBox): [number, number] {
  const s = b.scale || 1;
  const lx = ((b.left + b.right) / 2) * s;
  const ly = ((b.top + b.bottom) / 2) * s;
  const cos = Math.cos(b.rotation);
  const sin = Math.sin(b.rotation);
  return [b.cx + lx * cos - ly * sin, b.cy + lx * sin + ly * cos];
}

interface DragState {
  pointerId: number;
  x: number;
  y: number;
  box: StageBox;
  /** Moving the element, resizing it from a corner, or turning it with the knob. */
  kind: 'move' | 'resize' | 'rotate';
  drag: StageDrag | null;
  resize: StageResize | null;
  rotate: StageRotate | null;
  moved: boolean;
}

export function Preview() {
  const aspect = useVideoEditorStore((s) => s.aspect);
  const tracks = useVideoEditorStore((s) => s.tracks);
  const clips = useVideoEditorStore((s) => s.clips);
  const media = useVideoEditorStore((s) => s.media);
  const playhead = useVideoEditorStore((s) => s.playhead);
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  /** Where each element was drawn in the last frame, bottom first. */
  const boxesRef = useRef<StageBox[]>([]);
  const dragRef = useRef<DragState | null>(null);
  const guidesRef = useRef({ x: false, y: false });
  /** "120%" / "64 px" while a corner is dragged. */
  const sizeLabelRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => setBox({ width: el.clientWidth, height: el.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const ratio = ASPECTS.find((a) => a.value === aspect)?.ratio ?? 16 / 9;
  const aspectLabel = ASPECTS.find((a) => a.value === aspect)?.value ?? '16:9';
  const width = Math.floor(Math.min(box.width, box.height * ratio));
  const height = Math.floor(width / ratio);

  // Redraw every frame: videos keep decoding while playing, and seeks land a moment after the playhead moves.
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    let raf = 0;
    const draw = () => {
      const s = useVideoEditorStore.getState();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(width * dpr));
      const h = Math.max(1, Math.round(height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const urls = new Map(s.media.map((m) => [m.id, m.url]));
      const boxes: StageBox[] = [];
      drawFrame(ctx, w, h, s.playhead, s, previewLookup(urls), boxes);
      boxesRef.current = boxes;
      drawOverlay(ctx, boxes, s.selectedIds, rotatableIds(), guidesRef.current, w, h, dpr, sizeLabelRef.current);
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [width, height]);

  /** Pointer position in canvas pixels. */
  const toCanvas = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    return [((e.clientX - rect.left) / (rect.width || 1)) * canvas.width, ((e.clientY - rect.top) / (rect.height || 1)) * canvas.height] as const;
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const [x, y] = toCanvas(e);
    const s = useVideoEditorStore.getState();
    const scale = e.currentTarget.width / (e.currentTarget.getBoundingClientRect().width || 1);
    const knob = knobAt(boxesRef.current, rotatableIds(), x, y, scale);
    if (knob) {
      e.currentTarget.setPointerCapture?.(e.pointerId);
      dragRef.current = { pointerId: e.pointerId, x, y, box: knob, kind: 'rotate', drag: null, resize: null, rotate: null, moved: false };
      return;
    }
    const reach = HANDLE_GRAB_PX * scale;
    const corner = cornerAt(boxesRef.current, s.selectedIds, x, y, reach);
    const cornerClip = corner && s.clips.find((c) => c.id === corner.box.clipId);
    if (corner && cornerClip && canDrag(cornerClip)) {
      e.currentTarget.setPointerCapture?.(e.pointerId);
      dragRef.current = { pointerId: e.pointerId, x, y, box: corner.box, kind: 'resize', drag: null, resize: null, rotate: null, moved: false };
      return;
    }
    const hit = hitTest(boxesRef.current, x, y);
    if (!hit) {
      s.select(null);
      return;
    }
    s.select(hit.clipId);
    const clip = s.clips.find((c) => c.id === hit.clipId);
    if (!clip || !canDrag(clip)) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = { pointerId: e.pointerId, x, y, box: hit, kind: 'move', drag: null, resize: null, rotate: null, moved: false };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = e.currentTarget;
    const [x, y] = toCanvas(e);
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) {
      // Hover: show what can be picked or moved.
      const s = useVideoEditorStore.getState();
      const scale = canvas.width / (canvas.getBoundingClientRect().width || 1);
      if (knobAt(boxesRef.current, rotatableIds(), x, y, scale)) {
        canvas.style.cursor = 'grab';
        return;
      }
      const reach = HANDLE_GRAB_PX * scale;
      const corner = cornerAt(boxesRef.current, s.selectedIds, x, y, reach);
      const cornerClip = corner && s.clips.find((c) => c.id === corner.box.clipId);
      if (corner && cornerClip && canDrag(cornerClip)) {
        canvas.style.cursor = cornerCursor(corner.corner, corner.box.rotation);
        return;
      }
      const hit = hitTest(boxesRef.current, x, y);
      const clip = hit && s.clips.find((c) => c.id === hit.clipId);
      canvas.style.cursor = clip ? (canDrag(clip) ? 'move' : 'pointer') : '';
      return;
    }
    const scale = canvas.width / (canvas.getBoundingClientRect().width || 1);
    let dx = x - d.x;
    let dy = y - d.y;
    if (!d.moved) {
      if (Math.hypot(dx, dy) < DRAG_START_PX * scale) return;
      const s = useVideoEditorStore.getState();
      const clip = s.clips.find((c) => c.id === d.box.clipId);
      if (!clip) return;
      s.setPlaying(false);
      // One undo step for the whole drag.
      s.commit();
      if (d.kind === 'resize') d.resize = startStageResize(clip, s.tracks);
      else if (d.kind === 'rotate') d.rotate = startStageRotate(clip);
      else d.drag = startStageDrag(clip, s.tracks);
      d.moved = true;
    }
    if (d.kind === 'rotate') {
      // Turns by the change in angle around the element's anchor; snaps to 15° steps (Alt: freely).
      const turned = (Math.atan2(y - d.box.cy, x - d.box.cx) - Math.atan2(d.y - d.box.cy, d.x - d.box.cx)) * (180 / Math.PI);
      const rotate = d.rotate!;
      const target = rotate.start + turned;
      const degrees = e.altKey ? target : snapDegrees(target);
      useVideoEditorStore.setState((s) => ({ clips: rotateOnStage(s.clips, rotate, degrees) }));
      const now = useVideoEditorStore.getState().clips.find((c) => c.id === rotate.clipId);
      sizeLabelRef.current = now ? `${Math.round(now.transform.rotation)}°` : null;
      canvas.style.cursor = 'grabbing';
      return;
    }
    if (d.kind === 'resize') {
      // Grows with the distance from the element's anchor, the point it is scaled around.
      const from = Math.hypot(d.x - d.box.cx, d.y - d.box.cy);
      const factor = from > 1 ? Math.hypot(x - d.box.cx, y - d.box.cy) / from : 1;
      const resize = d.resize!;
      useVideoEditorStore.setState((s) => ({ clips: resizeOnStage(s.clips, resize, factor) }));
      const now = useVideoEditorStore.getState().clips.find((c) => c.id === resize.clipId);
      sizeLabelRef.current = !now ? null : resize.mode === 'subtitles' ? `${now.style?.fontSize ?? ''} px` : `${Math.round(now.transform.scale * 100)}%`;
      return;
    }
    // Shift: only along the main direction.
    if (e.shiftKey) {
      if (Math.abs(dx) > Math.abs(dy)) dy = 0;
      else dx = 0;
    }
    // Snap the element's centre onto the frame's centre lines (hold Alt to place freely).
    const guides = { x: false, y: false };
    if (!e.altKey) {
      const [cx, cy] = boxCentre(d.box);
      const snap = SNAP_PX * scale;
      if (dx !== 0 && Math.abs(cx + dx - canvas.width / 2) < snap) {
        dx = canvas.width / 2 - cx;
        guides.x = true;
      }
      if (dy !== 0 && Math.abs(cy + dy - canvas.height / 2) < snap) {
        dy = canvas.height / 2 - cy;
        guides.y = true;
      }
    }
    guidesRef.current = guides;
    const drag = d.drag!;
    useVideoEditorStore.setState((s) => ({ clips: moveOnStage(s.clips, drag, dx / canvas.width, dy / canvas.height) }));
  };

  const endDrag = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current?.pointerId !== e.pointerId) return;
    dragRef.current = null;
    guidesRef.current = { x: false, y: false };
    sizeLabelRef.current = null;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };

  const byId = new Map(media.map((m) => [m.id, m]));
  const mutedTrack = new Map(tracks.map((t) => [t.id, t.muted]));
  // Elements for clips under the playhead or starting soon.
  const leads = new Map(clips.filter((c) => c.kind === 'video' && c.join).map((c) => [c.id, joinLength(clips, c)]));
  const sources = clips.filter(
    (c) => (c.kind === 'video' || c.kind === 'audio') && clipEnd(c) > playhead && c.start - (leads.get(c.id) ?? 0) < playhead + PRELOAD_SECONDS,
  );

  return (
    <div
      ref={boxRef}
      className="ve-preview-box"
      // A press on the empty space around the frame clears the selection, like one on the frame's empty parts.
      onPointerDown={(e) => e.target === e.currentTarget && e.button === 0 && useVideoEditorStore.getState().select(null)}
    >
      <canvas
        ref={canvasRef}
        className="ve-stage"
        style={{ width, height }}
        aria-label="Video preview. Click an element to select it, drag to move it, drag a corner to resize it, drag the round handle to rotate it."
        role="img"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      />
      <PhoneViewOverlay width={width} height={height} />
      {clips.length === 0 && (
        <div className="ve-stage-empty" style={{ width: width || undefined, height: height || undefined }}>
          <strong>Your video shows here</strong>
          <span>Import media on the left and add it to the timeline.</span>
        </div>
      )}
      <FrameFitBar frameRatio={ratio} aspectLabel={aspectLabel} />
      <div className="ve-sources" aria-hidden="true">
        {sources.map((clip) => {
          const item = clip.mediaId ? byId.get(clip.mediaId) : undefined;
          if (!item || item.missing || !item.url) return null;
          const muted = (mutedTrack.get(clip.trackId) ?? false) || !!clip.muted;
          return clip.kind === 'video'
            ? <VideoSource key={`${clip.id}-${clip.denoise}`} clip={clip} media={item} muted={muted} lead={leads.get(clip.id) ?? 0} />
            : <AudioSource key={`${clip.id}-${clip.denoise}`} clip={clip} media={item} muted={muted} />;
        })}
      </div>
    </div>
  );
}
