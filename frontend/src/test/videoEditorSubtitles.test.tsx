import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const templates = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), remove: vi.fn() }));
vi.mock('../services/exportService', async (orig) => ({
  ...(await orig<typeof import('../services/exportService')>()),
  templateService: templates,
}));
// jsdom can't record video: pretend it can, so the export dialog shows its settings.
const align = vi.hoisted(() => vi.fn());
vi.mock('../services/captionService', async (orig) => {
  const real = await orig<typeof import('../services/captionService')>();
  return { ...real, captionService: { ...real.captionService, alignScriptToSpeech: align } };
});
vi.mock('../features/videoEditor/exporter', async (orig) => ({
  ...(await orig<typeof import('../features/videoEditor/exporter')>()),
  pickExportFormat: () => ({ mimeType: 'video/webm', extension: 'webm', label: 'WebM' }),
}));

import { useVideoEditorStore } from '../features/videoEditor/store';
import { SubtitlesPanel } from '../features/videoEditor/components/SubtitlesPanel';
import { ExportDialog } from '../features/videoEditor/components/ExportDialog';
import { drawLookText } from '../features/videoEditor/captionCanvas';
import { captionStyleOf, lookOf, needsPro, presetStyle, withoutPro } from '../features/videoEditor/subtitleLook';
import { DEFAULT_TEXT_STYLE, type Clip } from '../features/videoEditor/model';
import { useTemplateStore } from '../stores/editor/templateStore';
import { useUsageStore } from '../stores/usageStore';
import { useToastStore } from '../stores/toastStore';
import type { UsageSummary } from '../types/project';

const store = () => useVideoEditorStore.getState();
const lines = () => store().clips.filter((c) => c.kind === 'text').sort((a, b) => a.start - b.start);

const setPlan = (premium: boolean) =>
  useUsageStore.setState({
    usage: { plan: { key: premium ? 'pro' : 'free', label: premium ? 'Pro' : 'Free' }, features: { max_export_height: 720, watermark: !premium, premium_styles: premium, editor_ai: premium, priority_support: false } } as unknown as UsageSummary,
    loadedAt: Date.now(),
  });

const panel = () => render(<MemoryRouter><SubtitlesPanel /></MemoryRouter>);

beforeEach(() => {
  store().reset();
  useToastStore.setState({ toasts: [] });
  useTemplateStore.setState({ templates: [], status: 'idle', error: null });
  templates.list.mockResolvedValue([]);
  setPlan(true);
  store().setSubtitles([
    { start: 0, end: 2, text: 'ආයුබෝවන් හැමෝටම' },
    { start: 3, end: 5, text: 'Hello everyone' },
  ]);
});

describe('Subtitles panel: import', () => {
  const openImport = async () => {
    panel();
    await userEvent.click(screen.getByRole('button', { name: /^Import$/ }));
    return screen.getByRole('dialog', { name: 'Import captions' });
  };

  it('opens the import as a dialog from the lines list (it used to open out of sight)', async () => {
    const dialog = await openImport();
    fireEvent.change(within(dialog).getByLabelText('Script or subtitles to import'), { target: { value: 'one\ntwo\nthree' } });
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Keep and add' }));
    await userEvent.click(within(dialog).getByRole('radio', { name: /From playhead/ }));
    store().setPlayhead(6);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Import 3 captions' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(lines().map((c) => c.text)).toEqual(['ආයුබෝවන් හැමෝටම', 'Hello everyone', 'one', 'two', 'three']);
    expect(lines()[2]!.original).toEqual({ text: 'one', from: 'script' });
  });

  it('cleans punctuation and splits a long script into short captions', async () => {
    const dialog = await openImport();
    fireEvent.change(within(dialog).getByLabelText('Script or subtitles to import'), { target: { value: 'Hello, world! This is great. Bye.' } });
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Replace' }));
    await userEvent.click(within(dialog).getByRole('button', { name: /^Import \d+ captions$/ }));
    expect(lines().map((c) => c.text)).toEqual(['Hello world', 'This is great', 'Bye']);
  });

  it('matches a script to the speech of the AI subtitles, like Caption Studio', async () => {
    store().reset();
    store().setSubtitles([
      { start: 0, end: 2, text: 'hello world', words: [{ word: 'hello', start: 0, end: 0.8 }, { word: 'world', start: 0.9, end: 2 }] },
      { start: 2, end: 4, text: 'good bye', words: [{ word: 'good', start: 2, end: 3 }, { word: 'bye', start: 3, end: 4 }] },
      { start: 4, end: 5, text: 'extra', words: [{ word: 'extra', start: 4, end: 5 }] },
    ]);
    align.mockResolvedValue({
      captions: [
        { start_time: 0, end_time: 2, text: 'Hello, world.', language: 'en', words: [{ word: 'Hello,', start: 0, end: 0.8 }, { word: 'world.', start: 0.9, end: 2 }] },
        { start_time: 2, end_time: 5, text: 'Goodbye all.', language: 'en', words: [{ word: 'Goodbye', start: 2, end: 4 }, { word: 'all.', start: 4, end: 5 }] },
      ],
      stats: { script_words: 4, matched: 4, placed: 4 },
      english_applied: false,
    });
    const dialog = await openImport();
    expect(within(dialog).getByRole('radio', { name: 'Match speech' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.change(within(dialog).getByLabelText('Script or subtitles to import'), { target: { value: 'Hello, world.\nGoodbye all.' } });
    expect(within(dialog).getByRole('button', { name: /^Import/ })).toBeDisabled();
    await userEvent.click(within(dialog).getByRole('button', { name: /Match script to speech/ }));
    expect(align).toHaveBeenCalledWith(expect.any(String), expect.arrayContaining([{ word: 'hello', start: 0, end: 0.8 }]), expect.objectContaining({ englishWords: true }));
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Import 2 captions' }));
    expect(lines().map((c) => [c.start, c.text])).toEqual([[0, 'Hello world'], [2, 'Goodbye all']]);
    expect(lines()[1]!.words?.map((w) => w.text)).toEqual(['Goodbye', 'all']);
    expect(lines()[0]!.original).toEqual({ text: 'Hello, world.', from: 'script' });
  });

  it('cannot match speech before there are AI subtitles', async () => {
    const dialog = await openImport();
    expect(within(dialog).getByRole('radio', { name: 'Match speech' })).toBeDisabled();
  });
});

describe('New subtitles start with Line Karaoke', () => {
  it('Pro: the spoken word turns yellow, no fade in or out', () => {
    const look = lines()[0]!.style!.look!;
    expect(look).toMatchObject({ preset: 'linekaraoke', animation: 'karaoke', lineTransition: 'none', highlightColor: '#FACC15', outlineWidth: 4 });
    expect(lines()[0]!.style).toMatchObject({ anchor: 'bottom-center', y: 0.92, fontSize: 58 });
  });

  it('Free: the same look without the Pro highlight, so it exports', () => {
    setPlan(false);
    store().reset();
    store().setSubtitles([{ start: 0, end: 1, text: 'Hello' }]);
    const style = lines()[0]!.style!;
    expect(style.look).toMatchObject({ preset: 'custom', animation: 'none', lineTransition: 'none', outlineWidth: 4 });
    expect(needsPro(style)).toBe(false);
  });
});

describe('Subtitles panel: line tools', () => {
  it('adds a line at the playhead in a gap, and refuses on top of a line', () => {
    const track = lines()[0]!.trackId;
    expect(store().addSubtitleLine(track, 1)).toBeNull();
    const id = store().addSubtitleLine(track, 2.2)!;
    const added = store().clips.find((c) => c.id === id)!;
    expect([added.start, added.duration]).toEqual([2.2, expect.closeTo(0.8)]);
  });

  it('splits a line at the playhead, sharing the words, and merges it back', () => {
    const [first] = lines();
    store().splitSubtitleLine(first!.id, 1);
    expect(lines().map((c) => [c.start, c.duration, c.text])).toEqual([
      [0, 1, 'ආයුබෝවන්'],
      [1, 1, 'හැමෝටම'],
      [3, 2, 'Hello everyone'],
    ]);
    store().mergeSubtitleWithNext(lines()[0]!.id);
    expect(lines()[0]!.text).toBe('ආයුබෝවන් හැමෝටම');
    expect(lines()[0]!.duration).toBe(2);
  });

  it('keeps timing edits and nudges between the neighbouring lines', () => {
    const [first, second] = lines();
    store().setSubtitleTiming(second!.id, 1, 4);
    expect([lines()[1]!.start, lines()[1]!.duration]).toEqual([2, 2]);
    store().nudgeSubtitleLine(first!.id, 0.5);
    expect(lines()[0]!.start).toBe(0);
    store().nudgeSubtitleLine(second!.id, 0.5);
    expect(lines()[1]!.start).toBe(2.5);
  });

  it('sets and detects a caption’s language, and restores the original text', async () => {
    store().reset();
    store().setSubtitles([{ start: 0, end: 2, text: 'Hello there', original: { text: 'Hello, there!', from: 'script' } }]);
    expect(lines()[0]!.language).toBe('en');
    panel();
    await userEvent.click(screen.getByLabelText('Subtitle 1 at 00:00.0'));
    await userEvent.click(screen.getByRole('button', { name: 'සිංහල' }));
    expect(lines()[0]!.language).toBe('si');
    await userEvent.click(screen.getByRole('button', { name: /Detect/ }));
    expect(lines()[0]!.language).toBe('en');
    await userEvent.click(screen.getByRole('button', { name: /Restore original/ }));
    expect(lines()[0]!.text).toBe('Hello, there!');
  });

  it('edits the selected line’s start time by typing', async () => {
    panel();
    await userEvent.click(screen.getByLabelText('Subtitle 2 at 00:03.0'));
    const start = screen.getByLabelText('Start time');
    await userEvent.clear(start);
    await userEvent.type(start, '2.5{Enter}');
    expect(lines()[1]!.start).toBe(2.5);
  });
});

describe('Subtitles panel: Caption Studio styles', () => {
  it('applies a studio preset to every line, with its layout', async () => {
    panel();
    await userEvent.click(screen.getByRole('tab', { name: 'Style' }));
    await userEvent.click(screen.getByRole('button', { name: /Hormozi Style/ }));
    for (const c of lines()) {
      expect(c.style!.look).toEqual(expect.objectContaining({ preset: 'hormozi', animation: 'highlight', textTransform: 'uppercase' }));
      expect(c.style!.y).toBe(0.5);
    }
  });

  it('styles only the selected line when asked', async () => {
    panel();
    store().select(lines()[1]!.id);
    await userEvent.click(screen.getByRole('tab', { name: 'Style' }));
    await userEvent.click(screen.getByRole('button', { name: 'Selected caption' }));
    await userEvent.click(screen.getByRole('button', { name: /^Modern/ }));
    expect(lines()[0]!.style!.look?.preset).not.toBe('modern');
    expect(lines()[1]!.style!.look?.preset).toBe('modern');
  });

  it('marks Pro styles for Free plans, and the export offers free versions instead of exporting them', async () => {
    setPlan(false);
    panel();
    await userEvent.click(screen.getByRole('tab', { name: 'Style' }));
    expect(within(screen.getByRole('button', { name: /Hormozi Style/ })).getByText('Pro')).toBeInTheDocument();
    expect(within(screen.getByRole('button', { name: /^Modern/ })).queryByText('Pro')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Spotlight/ }));

    render(<MemoryRouter><ExportDialog onClose={() => undefined} /></MemoryRouter>);
    const alert = screen.getByText(/2 lines use/).closest('[role="alert"]') as HTMLElement;
    expect(alert).toHaveTextContent(/Spotlight style, Karaoke/);
    expect(screen.getByRole('button', { name: /Export/ })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Use free styles' }));
    expect(lines().every((c) => !needsPro(c.style))).toBe(true);
    expect(screen.getByRole('button', { name: /Export/ })).toBeEnabled();
  });
});

describe('Studio looks', () => {
  it('turns Pro features into free ones', () => {
    const pro = { ...DEFAULT_TEXT_STYLE, behindSubject: true, look: { ...lookOf(presetStyle('keypop')) } };
    expect(needsPro(pro)).toBe(true);
    const free = withoutPro(pro);
    expect(needsPro(free)).toBe(false);
    expect(free.look).toEqual(expect.objectContaining({ emphasis: 'none', lineTransition: 'cascade' }));
  });

  it('round-trips a line’s style as a studio style (for templates)', () => {
    const style = { ...DEFAULT_TEXT_STYLE, y: 0.12, x: 0.06, align: 'left' as const, anchor: 'top-left' as const, look: lookOf(presetStyle('bold')) };
    expect(captionStyleOf(style)).toEqual(expect.objectContaining({ alignMatrix: 'top-left', positionX: 6, positionY: 12, textAlign: 'left', preset: 'bold', outlineWidth: 8 }));
    // Without an anchor, the text alignment picks the side (vertically centred on y).
    expect(captionStyleOf({ ...style, anchor: undefined }).alignMatrix).toBe('mid-left');
  });

  it('draws the spoken word in the karaoke colour, with the outline under the text', () => {
    const fills: { text: string; colour: string }[] = [];
    const strokes: string[] = [];
    const ctx = new Proxy({ fillStyle: '', measureText: (t: string) => ({ width: t.length * 10 }) } as Record<string, unknown>, {
      get(target, prop: string) {
        if (prop === 'fillText') return (text: string) => fills.push({ text, colour: target.fillStyle as string });
        if (prop === 'strokeText') return (text: string) => strokes.push(text);
        if (prop in target) return target[prop];
        return () => undefined;
      },
      set(target, prop: string, value) {
        target[prop] = value;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    const look = { ...lookOf(presetStyle('tiktok')), lineTransition: 'none' as const };
    const clip = {
      id: 'c', trackId: 't', kind: 'text', start: 0, duration: 2, text: 'one two',
      words: [{ text: 'one', t: 0, e: 1 }, { text: 'two', t: 1, e: 2 }],
    } as unknown as Clip;
    const tf = { fit: 'contain', scale: 1, x: 0, y: 0, rotation: 0, flip: false, flipV: false, opacity: 1, crop: { top: 0, right: 0, bottom: 0, left: 0 } } as const;
    const box = drawLookText(ctx, clip, { ...DEFAULT_TEXT_STYLE, look }, look, tf, 1.5, 1920, 1080, 1);
    expect(box).not.toBeNull();
    expect(strokes).toEqual(['one', 'two']);
    const top = fills.slice(-2);
    expect(top).toEqual([{ text: 'one', colour: look.textColor }, { text: 'two', colour: look.highlightColor }]);
  });
});
