import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useVideoEditorStore } from '../features/videoEditor/store';
import { SHAPE_TYPES, isProShape, type MediaItem } from '../features/videoEditor/model';
import { traceShape } from '../features/videoEditor/shapes';
import { drawFrame } from '../features/videoEditor/render';
import { ElementsPanel } from '../features/videoEditor/components/LibraryPanels';
import { Inspector } from '../features/videoEditor/components/Inspector';
import { useUsageStore } from '../stores/usageStore';
import { useToastStore } from '../stores/toastStore';
import type { UsageSummary } from '../types/project';

const video: MediaItem = { id: 'm-video', kind: 'video', name: 'vlog.mp4', url: 'blob:vlog', duration: 10, width: 1920, height: 1080 };
const store = () => useVideoEditorStore.getState();

/** A canvas context that records every call (jsdom has no canvas drawing). */
function recordingContext() {
  const calls: { name: string; args: unknown[] }[] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      return (...args: unknown[]) => calls.push({ name: prop, args });
    },
    set(target, prop: string, value) {
      target[prop] = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

const setPlan = (premium: boolean) =>
  useUsageStore.setState({
    usage: { plan: { key: premium ? 'pro' : 'free', label: premium ? 'Pro' : 'Free' }, features: { max_export_height: 720, watermark: !premium, premium_styles: premium, editor_ai: premium, priority_support: false } } as unknown as UsageSummary,
    loadedAt: Date.now(),
  });

describe('Video editor shapes', () => {
  beforeEach(() => {
    store().reset();
    useToastStore.setState({ toasts: [] });
  });

  it('draws every shape as a closed outline', () => {
    for (const { id } of SHAPE_TYPES) {
      const { ctx, calls } = recordingContext();
      traceShape(ctx, id, 300, 200);
      expect(calls.length, id).toBeGreaterThan(0);
      expect(calls.some((c) => c.name === 'closePath' || c.name === 'rect'), id).toBe(true);
    }
  });

  it('adds a shape over the video, on the top video track, and draws it', () => {
    store().addMedia(video);
    store().addMediaClip('m-video');
    store().setPlayhead(2);
    store().addShapeClip({ type: 'circle', fill: null, stroke: '#ef4444' }, 'Highlight ring');

    const shape = store().clips.find((c) => c.kind === 'shape')!;
    const videoClip = store().clips.find((c) => c.kind === 'video')!;
    expect(shape).toMatchObject({ start: 2, duration: 3, label: 'Highlight ring', shape: { type: 'circle', fill: null, stroke: '#ef4444', strokeWidth: 10 } });
    expect(store().selectedId).toBe(shape.id);
    // A new video track above the one with the video, so the shape is drawn on top.
    const tracks = store().tracks;
    expect(tracks.findIndex((t) => t.id === shape.trackId)).toBeLessThan(tracks.findIndex((t) => t.id === videoClip.trackId));

    store().updateClip(shape.id, { shape: { strokeWidth: 20 } });
    expect(store().clips.find((c) => c.id === shape.id)!.shape).toMatchObject({ type: 'circle', strokeWidth: 20, stroke: '#ef4444' });

    const { ctx, calls } = recordingContext();
    drawFrame(ctx, 1920, 1080, 3, { tracks: store().tracks, clips: store().clips }, () => undefined);
    expect(calls.filter((c) => c.name === 'stroke')).toHaveLength(1);
    expect(calls.some((c) => c.name === 'ellipse')).toBe(true);
  });

  it('keeps Pro shapes for Pro, and lets Free add the basic ones', async () => {
    setPlan(false);
    render(<ElementsPanel />);
    expect(isProShape('star')).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: /^Star/ }));
    expect(store().clips).toHaveLength(0);
    expect(useToastStore.getState().toasts[0]?.message).toMatch(/part of Pro/);

    await userEvent.click(screen.getByRole('button', { name: /^Arrow/ }));
    expect(store().clips[0]).toMatchObject({ kind: 'shape', shape: { type: 'arrow' } });

    // The shape picker in the clip panel locks the Pro shapes too.
    render(<Inspector />);
    expect(screen.getByRole('option', { name: 'Star (Pro)' })).toBeDisabled();
    expect(screen.getByRole('option', { name: 'Circle' })).not.toBeDisabled();
  });

  it('adds Pro shapes on Pro', async () => {
    setPlan(true);
    render(<ElementsPanel />);
    await userEvent.click(screen.getByRole('button', { name: /^Speech bubble/ }));
    expect(store().clips[0]).toMatchObject({ kind: 'shape', shape: { type: 'bubble' } });
  });
});
