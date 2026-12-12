import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { linesInGaps, speechParts, uncoveredRanges } from '../features/videoEditor/ai/missingSpeech';
import { useVideoEditorStore } from '../features/videoEditor/store';
import { tickerLocalTime, DEFAULT_TICKER, type MediaItem } from '../features/videoEditor/model';
import { SubtitlesPanel } from '../features/videoEditor/components/SubtitlesPanel';
import { DeleteAllCaptionsDialog } from '../features/editor/components/dialogs/CaptionActionsDialogs';
import { useCaptionStore } from '../stores/editor/captionStore';
import { DEFAULT_STYLE } from '../features/editor/model/presets';

const store = () => useVideoEditorStore.getState();
const video: MediaItem = { id: 'm-video', kind: 'video', name: 'vlog.mp4', url: 'blob:vlog', duration: 30, width: 1920, height: 1080 };

describe('Missing captions', () => {
  it('finds the gaps between captions that are long enough to be missing ones', () => {
    const caps = [{ start: 3, end: 5 }, { start: 5.5, end: 8 }, { start: 15, end: 20 }];
    // 0–3 before the first, 8–15 in the middle, 20–30 after the last; 5–5.5 is just a pause.
    expect(uncoveredRanges(caps, 0, 30)).toEqual([{ start: 0, end: 3 }, { start: 8, end: 15 }, { start: 20, end: 30 }]);
    expect(uncoveredRanges([], 2, 10)).toEqual([{ start: 2, end: 10 }]);
    expect(uncoveredRanges([{ start: 0, end: 30 }], 0, 30)).toEqual([]);
  });

  it('only sends gaps with sound, trimmed to it', () => {
    const rate = 1000;
    const samples = new Float32Array(20 * rate);
    // A tone from 12 s to 14 s; the rest is silence.
    for (let i = 12 * rate; i < 14 * rate; i++) samples[i] = Math.sin(i / 3) * 0.5;
    const parts = speechParts(samples, rate, [{ start: 0, end: 8 }, { start: 10, end: 18 }]);
    expect(parts).toHaveLength(1);
    expect(parts[0]!.offset).toBeGreaterThan(11);
    expect(parts[0]!.offset).toBeLessThan(12);
    const end = parts[0]!.offset + parts[0]!.samples.length / rate;
    expect(end).toBeGreaterThan(14);
    expect(end).toBeLessThan(15);
  });

  it('drops new lines that repeat an existing caption', () => {
    const existing = [{ start: 0, end: 4 }];
    expect(linesInGaps([{ start: 3, end: 4.5 }, { start: 4.2, end: 6 }], existing)).toEqual([{ start: 4.2, end: 6 }]);
  });
});

describe('Video editor subtitles: regenerate and delete all', () => {
  beforeEach(() => store().reset());

  it('deletes every line and the track in one undo step', async () => {
    store().addMedia(video);
    store().addMediaClip('m-video');
    const trackId = store().setSubtitles([{ start: 0, end: 2, text: 'one' }, { start: 2, end: 4, text: 'two' }]);
    render(<MemoryRouter><SubtitlesPanel /></MemoryRouter>);

    await userEvent.click(screen.getByRole('button', { name: /Delete all/ }));
    await userEvent.click(screen.getAllByRole('button', { name: /Delete all/ }).at(-1)!);
    expect(store().tracks.some((t) => t.id === trackId)).toBe(false);
    expect(store().clips.filter((c) => c.kind === 'text')).toHaveLength(0);
    // Back to the start: generate or import.
    expect(screen.getByRole('button', { name: /Generate subtitles/ })).toBeTruthy();

    store().undo();
    expect(store().clips.filter((c) => c.trackId === trackId)).toHaveLength(2);
  });

  it('asks whether to fill in the missing lines or regenerate everything', async () => {
    store().addMedia(video);
    store().addMediaClip('m-video');
    store().setSubtitles([{ start: 0, end: 5, text: 'start' }, { start: 20, end: 30, text: 'end' }]);
    render(<MemoryRouter><SubtitlesPanel /></MemoryRouter>);

    await userEvent.click(screen.getByRole('button', { name: /Regenerate/ }));
    expect(screen.getByRole('button', { name: /Fill in missing subtitles.*1 gap without lines/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Regenerate everything.*replaces all 2 lines/ })).toBeTruthy();
  });
});

describe('Caption Studio: delete all captions', () => {
  it('removes every caption, undoably', async () => {
    useCaptionStore.getState().load({
      captions: [
        { id: 'a', start: 0, end: 1, text: 'one', language: 'en' },
        { id: 'b', start: 1, end: 2, text: 'two', language: 'en' },
      ],
      style: DEFAULT_STYLE,
      customPresets: [],
      canvas: { aspect: 'source' },
    });
    render(<DeleteAllCaptionsDialog open onClose={() => undefined} />);
    await userEvent.click(screen.getByRole('button', { name: /Delete all/ }));
    expect(useCaptionStore.getState().captions).toHaveLength(0);
    useCaptionStore.getState().undo();
    expect(useCaptionStore.getState().captions).toHaveLength(2);
  });
});

describe('News bar timing', () => {
  beforeEach(() => store().reset());

  it('shows now and then, starting the news from the edge each time', () => {
    const ticker = { ...DEFAULT_TICKER, repeat: { show: 10, every: 30 } };
    expect(tickerLocalTime(ticker, 4)).toBe(4);
    expect(tickerLocalTime(ticker, 15)).toBeNull();
    expect(tickerLocalTime(ticker, 33)).toBe(3);
    expect(tickerLocalTime(DEFAULT_TICKER, 45)).toBe(45);
  });

  it('can be set to the whole video or from one time to another', () => {
    store().addMedia(video);
    store().addMediaClip('m-video');
    store().setPlayhead(5);
    store().addTicker('news');
    const id = store().clips.find((c) => c.ticker)!.id;
    store().setTextSpan(id, 0, 30);
    expect(store().clips.find((c) => c.id === id)).toMatchObject({ start: 0, duration: 30 });
    store().setTextSpan(id, 8, 12);
    expect(store().clips.find((c) => c.id === id)).toMatchObject({ start: 8, duration: 4 });
    store().undo();
    expect(store().clips.find((c) => c.id === id)).toMatchObject({ start: 0, duration: 30 });
  });
});
