import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useVideoEditorStore } from '../features/videoEditor/store';
import { joinLength, joinPartner, motionKeyframes, transformAt, type MediaItem } from '../features/videoEditor/model';
import { activeJoin, drawFrame } from '../features/videoEditor/render';
import { EffectsPanel } from '../features/videoEditor/components/EffectsPanel';

const video: MediaItem = { id: 'm-video', kind: 'video', name: 'vlog.mp4', url: 'blob:vlog', duration: 10, width: 1920, height: 1080 };
const store = () => useVideoEditorStore.getState();

/** A canvas context that records every call (jsdom has no canvas drawing). */
function recordingContext() {
  const calls: { name: string; args: unknown[]; alpha: number }[] = [];
  const target: Record<string, unknown> = { globalAlpha: 1 };
  const ctx = new Proxy(target, {
    get(t, prop: string) {
      if (prop in t) return t[prop];
      return (...args: unknown[]) => calls.push({ name: prop, args, alpha: t.globalAlpha as number });
    },
    set(t, prop: string, value) {
      t[prop] = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

/** One 10 s video split at 5 s: two touching clips on the same track. */
function twoClips() {
  store().addMedia(video);
  store().addMediaClip('m-video');
  store().setPlayhead(5);
  store().splitAtPlayhead();
  const [a, b] = [...store().clips].sort((x, y) => x.start - y.start);
  return { a: a!, b: b! };
}
const byId = (id: string) => store().clips.find((c) => c.id === id)!;

describe('Video editor effects', () => {
  beforeEach(() => {
    store().reset();
  });

  it('finds touching clips and limits the transition to the clip before', () => {
    const { a, b } = twoClips();
    expect(joinPartner(store().clips, b)?.id).toBe(a.id);
    expect(joinPartner(store().clips, a)).toBeUndefined();

    store().setJoin(b.id, { type: 'dissolve', duration: 2 });
    expect(joinLength(store().clips, byId(b.id))).toBe(2);
    store().setJoin(b.id, { duration: 9 });
    // Never longer than the 5 s clip before (nor the 3 s maximum).
    expect(joinLength(store().clips, byId(b.id))).toBe(3);

    // Moved apart, the transition no longer runs.
    store().moveClip(b.id, 7, b.trackId);
    expect(joinLength(store().clips, byId(b.id))).toBe(0);
  });

  it('adding a transition clears the fades at that cut, and undo brings them back', () => {
    const { a, b } = twoClips();
    store().updateClip(a.id, { fadeOut: 1 });
    store().updateClip(b.id, { fadeIn: 1, transitionIn: { type: 'slide-left' } });
    store().setJoin(b.id, { type: 'push-left', duration: 0.5 });
    expect(byId(a.id).fadeOut).toBe(0);
    expect(byId(b.id)).toMatchObject({ fadeIn: 0, transitionIn: { type: 'none' }, join: { type: 'push-left', duration: 0.5 } });
    store().undo();
    expect(byId(b.id).join).toBeUndefined();
    expect(byId(b.id).fadeIn).toBe(1);

    store().setJoin(b.id, { type: 'dissolve' });
    store().setJoin(b.id, null);
    expect(byId(b.id).join).toBeUndefined();
  });

  it('a clip with no clip before it cannot get a transition', () => {
    store().addMedia(video);
    store().addMediaClip('m-video');
    const only = store().clips[0]!;
    store().setJoin(only.id, { type: 'dissolve' });
    expect(byId(only.id).join).toBeUndefined();
  });

  it('splitting keeps the transition on the left part only', () => {
    const { b } = twoClips();
    store().setJoin(b.id, { type: 'dissolve' });
    store().select(b.id);
    store().setPlayhead(7);
    store().splitAtPlayhead();
    const withJoin = store().clips.filter((c) => c.join);
    expect(withJoin.map((c) => c.start)).toEqual([5]);
  });

  it('sets the same transition at every cut in one step', () => {
    twoClips();
    store().setPlayhead(7);
    store().select(null);
    store().splitAtPlayhead();
    store().setJoinEverywhere({ type: 'circle', duration: 0.4 });
    expect(store().clips.filter((c) => c.join?.type === 'circle').length).toBe(2);
    store().undo();
    expect(store().clips.some((c) => c.join)).toBe(false);
  });

  it('runs the transition over the end of the clip before and draws both clips', () => {
    const { a, b } = twoClips();
    store().setJoin(b.id, { type: 'dissolve', duration: 1 });
    const clips = store().clips;
    expect(activeJoin(clips, a.trackId, 3.9)).toBeUndefined();
    expect(activeJoin(clips, a.trackId, 4.5)).toMatchObject({ from: { id: a.id }, to: { id: b.id }, progress: 0.5 });
    expect(activeJoin(clips, a.trackId, 5)).toBeUndefined();

    const picture = Object.assign(document.createElement('img'), {});
    Object.defineProperty(picture, 'naturalWidth', { value: 1920 });
    Object.defineProperty(picture, 'naturalHeight', { value: 1080 });
    const { ctx, calls } = recordingContext();
    drawFrame(ctx, 1920, 1080, 4.5, store(), () => picture);
    const draws = calls.filter((c) => c.name === 'drawImage');
    expect(draws.length).toBe(2);
    // The incoming clip is drawn half see-through at the midpoint.
    expect(draws[1]!.alpha).toBeCloseTo(0.5, 2);
  });

  it('motion presets animate size and position across the clip', () => {
    expect(motionKeyframes('zoom-out', 4, 1)).toEqual({ scale: [{ t: 0, v: 1.25 }, { t: 4, v: 1 }] });
    const { a } = twoClips();
    store().updateClip(a.id, { transform: { x: 0.3 } });
    store().addMotion(a.id, 'pan-right');
    const panned = byId(a.id);
    expect(transformAt(panned, 0).x).toBeCloseTo(-0.12);
    expect(transformAt(panned, 5).x).toBeCloseTo(0.12);
    expect(panned.transform.x).toBe(0);
    // Zooms keep the picture where it is.
    store().updateClip(a.id, { keyframes: { x: [] }, transform: { x: 0.3 } });
    store().addMotion(a.id, 'zoom-in');
    expect(transformAt(byId(a.id), 2.5).x).toBe(0.3);
  });

  it('the Effects panel applies fades and transitions to the selected clip', async () => {
    const user = userEvent.setup();
    const { b } = twoClips();
    store().select(b.id);
    render(<EffectsPanel />);
    await user.click(screen.getByRole('button', { name: 'Fade in & out' }));
    expect(byId(b.id)).toMatchObject({ fadeIn: 0.8, fadeOut: 0.8 });
    await user.click(screen.getByRole('button', { name: 'Dip to black' }));
    expect(byId(b.id).join?.type).toBe('dip-black');
    // Click again to remove.
    await user.click(screen.getByRole('button', { name: 'Dip to black' }));
    expect(byId(b.id).join).toBeUndefined();
    await user.click(screen.getByRole('button', { name: 'Ken Burns' }));
    expect(byId(b.id).keyframes.scale?.length).toBe(2);
  });
});
