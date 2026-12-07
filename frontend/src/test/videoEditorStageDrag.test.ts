import { beforeEach, describe, expect, it } from 'vitest';
import { useVideoEditorStore } from '../features/videoEditor/store';
import { boxContains, drawFrame, hitTest, type StageBox } from '../features/videoEditor/render';
import {
  canRotate, moveOnStage, normalizeDegrees, resizeOnStage, rotateOnStage, snapDegrees, startStageDrag, startStageResize, startStageRotate,
} from '../features/videoEditor/stageDrag';

const store = () => useVideoEditorStore.getState();

/** A 2D context that draws nothing: enough for drawFrame to run and report its boxes. */
function fakeContext(): CanvasRenderingContext2D {
  const target: Record<string, unknown> = {
    measureText: (text: string) => ({ width: text.length * 10 }),
  };
  return new Proxy(target, {
    get: (t, key) => (key in t ? t[key as string] : () => undefined),
    set: (t, key, value) => {
      t[key as string] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

describe('picking elements on the preview', () => {
  const box = (clipId: string, over: Partial<StageBox> = {}): StageBox => ({
    clipId, cx: 100, cy: 100, left: -50, top: -20, right: 50, bottom: 20, scale: 1, rotation: 0, ...over,
  });

  it('tests points against scaled and turned boxes', () => {
    expect(boxContains(box('a'), 140, 110)).toBe(true);
    expect(boxContains(box('a'), 160, 100)).toBe(false);
    expect(boxContains(box('a', { scale: 2 }), 190, 100)).toBe(true);
    // Turned a quarter: now tall and thin.
    expect(boxContains(box('a', { rotation: Math.PI / 2 }), 100, 140)).toBe(true);
    expect(boxContains(box('a', { rotation: Math.PI / 2 }), 140, 100)).toBe(false);
  });

  it('picks the top-most element (drawn last)', () => {
    expect(hitTest([box('under', { right: 500 }), box('over')], 120, 100)?.clipId).toBe('over');
    expect(hitTest([box('under', { right: 500 }), box('over')], 300, 100)?.clipId).toBe('under');
    expect(hitTest([box('a')], 400, 400)).toBeUndefined();
  });

  it('drawFrame reports where text was drawn, and only when asked', () => {
    store().reset();
    store().addTextClip('Hello');
    const clip = store().clips[0];
    const boxes: StageBox[] = [];
    drawFrame(fakeContext(), 1920, 1080, clip.start + 1, store(), () => undefined, boxes);
    expect(boxes).toHaveLength(1);
    expect(boxes[0]!.clipId).toBe(clip.id);
    expect(boxes[0]!.cx).toBeCloseTo((clip.style!.x ?? 0.5) * 1920);
    // Without a list nothing is collected (the export path).
    expect(() => drawFrame(fakeContext(), 1920, 1080, clip.start + 1, store(), () => undefined)).not.toThrow();
  });
});

describe('dragging on the preview', () => {
  beforeEach(() => store().reset());

  it('moves an element by its position, keyframes included', () => {
    store().addTextClip('Move me');
    const clip = store().clips[0];
    const keyed = { ...clip, keyframes: { x: [{ t: 0, v: 0 }, { t: 1, v: 0.5 }] } };
    const drag = startStageDrag(keyed, store().tracks);
    expect(drag.mode).toBe('position');
    // A quarter of the frame to the right = half of the half-frame unit.
    const [moved] = moveOnStage([keyed], drag, 0.25, -0.1);
    expect(moved!.transform.x).toBeCloseTo(0.5);
    expect(moved!.transform.y).toBeCloseTo(-0.2);
    expect(moved!.keyframes?.x?.map((k) => k.v)).toEqual([0.5, 1]);
  });

  it('moves a subtitle line with its whole track, kept inside the frame', () => {
    const trackId = store().setSubtitles([
      { start: 0, end: 1, text: 'one' },
      { start: 1, end: 2, text: 'two' },
    ]);
    const [first] = store().clips;
    const drag = startStageDrag(first!, store().tracks);
    expect(drag.mode).toBe('subtitles');
    const moved = moveOnStage(store().clips, drag, 0.1, -0.5).filter((c) => c.trackId === trackId);
    expect(moved.map((c) => [c.style!.x, c.style!.y])).toEqual([[0.6, 0.34], [0.6, 0.34]]);
    expect(moveOnStage(store().clips, drag, 0, 2)[0]!.style!.y).toBe(0.98);
  });
});

describe('resizing from a corner', () => {
  beforeEach(() => store().reset());

  it('scales an element and its size keyframes by the same share, within the Size range', () => {
    store().addTextClip('Grow');
    const clip = store().clips[0]!;
    const keyed = { ...clip, transform: { ...clip.transform, scale: 1 }, keyframes: { scale: [{ t: 0, v: 1 }, { t: 1, v: 2 }] } };
    const resize = startStageResize(keyed, store().tracks);
    expect(resize.mode).toBe('scale');
    const [grown] = resizeOnStage([keyed], resize, 1.5);
    expect(grown!.transform.scale).toBe(1.5);
    expect(grown!.keyframes?.scale?.map((k) => k.v)).toEqual([1.5, 3]);
    expect(resizeOnStage([keyed], resize, 10)[0]!.transform.scale).toBe(4);
    expect(resizeOnStage([keyed], resize, 0.01)[0]!.transform.scale).toBe(0.1);
  });

  it('changes the font size of a whole subtitles track', () => {
    const trackId = store().setSubtitles([
      { start: 0, end: 1, text: 'one' },
      { start: 1, end: 2, text: 'two' },
    ]);
    const resize = startStageResize(store().clips[0]!, store().tracks);
    expect(resize.mode).toBe('subtitles');
    const start = resize.start;
    const sizes = resizeOnStage(store().clips, resize, 1.25).filter((c) => c.trackId === trackId).map((c) => c.style!.fontSize);
    expect(sizes).toEqual([Math.round(start * 1.25), Math.round(start * 1.25)]);
    expect(resizeOnStage(store().clips, resize, 0.1)[0]!.style!.fontSize).toBe(28);
  });
});

describe('rotating with the knob', () => {
  beforeEach(() => store().reset());

  it('keeps angles in the slider range and snaps near 15° steps', () => {
    expect(normalizeDegrees(190)).toBe(-170);
    expect(normalizeDegrees(-190)).toBe(170);
    expect(normalizeDegrees(360)).toBe(0);
    expect(snapDegrees(43)).toBe(45);
    expect(snapDegrees(-88)).toBe(-90);
    expect(snapDegrees(37)).toBe(37);
  });

  it('turns an element and its rotation keyframes by the same amount', () => {
    store().addTextClip('Spin');
    const clip = store().clips[0]!;
    const keyed = { ...clip, transform: { ...clip.transform, rotation: 10 }, keyframes: { rotation: [{ t: 0, v: 10 }, { t: 1, v: 100 }] } };
    const rotate = startStageRotate(keyed);
    const [turned] = rotateOnStage([keyed], rotate, 40);
    expect(turned!.transform.rotation).toBe(40);
    expect(turned!.keyframes?.rotation?.map((k) => k.v)).toEqual([40, 130]);
  });

  it('gives subtitle lines and colour backgrounds no knob', () => {
    store().addTextClip('Title');
    store().setSubtitles([{ start: 0, end: 1, text: 'line' }]);
    const { clips, tracks } = store();
    const title = clips.find((c) => c.text === 'Title')!;
    const line = clips.find((c) => c.text === 'line')!;
    expect(canRotate(title, tracks)).toBe(true);
    expect(canRotate(line, tracks)).toBe(false);
    expect(canRotate({ ...title, kind: 'color' }, tracks)).toBe(false);
  });
});
