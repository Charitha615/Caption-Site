import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useVideoEditorStore } from '../features/videoEditor/store';
import { tickerSegments, type MediaItem } from '../features/videoEditor/model';
import { drawFrame } from '../features/videoEditor/render';
import { TextPanel } from '../features/videoEditor/components/LibraryPanels';
import { Inspector } from '../features/videoEditor/components/Inspector';

const video: MediaItem = { id: 'm-video', kind: 'video', name: 'vlog.mp4', url: 'blob:vlog', duration: 30, width: 1920, height: 1080 };
const store = () => useVideoEditorStore.getState();

/** A canvas context that records fillText calls with the colour used (jsdom has no canvas drawing). */
function textContext() {
  const texts: { text: string; x: number; colour: string }[] = [];
  const target: Record<string, unknown> = {
    measureText: (s: string) => ({ width: s.length * 10 }),
    fillText(this: Record<string, unknown>, text: string, x: number) {
      texts.push({ text, x, colour: String(this.fillStyle) });
    },
  };
  const ctx = new Proxy(target, {
    get: (t, prop: string) => (prop in t ? t[prop] : () => undefined),
    set: (t, prop: string, value) => {
      t[prop] = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, texts };
}

describe('Video editor news bar', () => {
  beforeEach(() => store().reset());

  it('splits marked words and joins stories', () => {
    expect(tickerSegments('*BREAKING:* rain today\nroads closed')).toEqual([
      { text: 'BREAKING:', marked: true },
      { text: ' rain today   •   roads closed', marked: false },
    ]);
  });

  it('adds a news bar from the playhead to the end and scrolls it with the highlight colour', () => {
    store().addMedia(video);
    store().addMediaClip('m-video');
    store().setPlayhead(5);
    store().addTicker('*HOT* news', { label: 'LIVE', highlight: '#ff0000', speed: 100 });
    const bar = store().clips.find((c) => c.ticker)!;
    expect(bar).toMatchObject({ kind: 'text', start: 5, duration: 25, ticker: { label: 'LIVE', highlight: '#ff0000', direction: 'left' } });

    const frame = (t: number) => {
      const { ctx, texts } = textContext();
      drawFrame(ctx, 1920, 1080, t, { tracks: store().tracks, clips: store().clips }, () => undefined);
      return texts;
    };
    // Just started: the news is still off the right edge; only the label shows.
    expect(frame(5).map((x) => x.text)).toEqual(['LIVE']);
    // Two seconds later it has moved in from the right, highlighted word first.
    const later = frame(7);
    const hot = later.find((x) => x.text === 'HOT')!;
    expect(hot.colour).toBe('#ff0000');
    expect(hot.x).toBeLessThan(1920);
    expect(later.find((x) => x.text === ' news')!.colour).toBe('#ffffff');
    // And keeps moving left.
    expect(frame(8).find((x) => x.text === 'HOT')!.x).toBeLessThan(hot.x);

    store().updateClip(bar.id, { ticker: { direction: 'right' } });
    expect(store().clips.find((c) => c.id === bar.id)!.ticker).toMatchObject({ direction: 'right', label: 'LIVE' });
  });

  it('adds a news bar from the Text panel and shows its settings', async () => {
    render(<><TextPanel /><Inspector /></>);
    await userEvent.click(screen.getByRole('button', { name: /Breaking news/ }));
    expect(store().clips.some((c) => c.ticker)).toBe(true);
    expect(screen.getAllByRole('heading', { name: 'News bar' })).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Left to right' })).toBeTruthy();
  });
});
