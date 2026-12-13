import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { cutToRange, useVideoEditorStore } from '../features/videoEditor/store';
import { keyframeValue, transformAt, type MediaItem } from '../features/videoEditor/model';
import { fillerCuts, findFillers, groupFillers, isFillerSound, normalizeWord } from '../features/videoEditor/fillers';
import { fillGaps, offsetFor, overflow, personPoint, planFromPoints, windowPath } from '../features/videoEditor/reframe';
import { aiService } from '../features/videoEditor/ai/aiService';
import { VideoEditorPage } from '../pages/VideoEditor/VideoEditorPage';

const video: MediaItem = { id: 'm-video', kind: 'video', name: 'talk.mp4', url: 'blob:talk', duration: 60, width: 1920, height: 1080 };
const store = () => useVideoEditorStore.getState();
const subtitleLines = () => store().clips.filter((c) => c.kind === 'text').sort((a, b) => a.start - b.start);
const w = (word: string, start: number, end: number) => ({ word, start, end });

describe('Filler words', () => {
  beforeEach(() => {
    store().reset();
    store().addMedia(video);
    store().addMediaClip('m-video');
  });

  it('knows hesitation sounds in English, Singlish and Sinhala, but not real words', () => {
    for (const sound of ['um', 'Ummm,', 'uh', 'hmm', 'mhm', 'erm', 'අ', 'අ...', 'ආ', 'අං', 'ම්', 'ම්ම්', 'හ්ම්']) expect(isFillerSound(normalizeWord(sound)), sound).toBe(true);
    for (const word of ['am', 'I', 'මම', 'අපි', 'ආවා', 'hello', 'umbrella', 'එක']) expect(isFillerSound(normalizeWord(word)), word).toBe(false);
  });

  it('finds sounds, filler words and repeats with their timeline times, and skips lines without timings', () => {
    store().setSubtitles([
      { start: 10, end: 14, text: 'අ... මම um කියන්නේ', words: [w('අ...', 10, 10.4), w('මම', 10.5, 11), w('um', 11.1, 11.5), w('කියන්නේ', 11.6, 12.5)] },
      { start: 14, end: 17, text: 'I I like it', words: [w('I', 14, 14.2), w('I', 14.3, 14.5), w('like', 14.6, 15), w('it', 15.1, 15.4)] },
      { start: 17, end: 19, text: 'um typed line' },
    ]);
    const hits = findFillers(subtitleLines());
    expect(hits.map((h) => [h.key, h.kind, h.start])).toEqual([
      ['අ', 'sound', 10], ['um', 'sound', 11.1], ['i', 'repeat', 14], ['like', 'word', 14.6],
    ]);
    expect(groupFillers(hits).map((g) => [g.key, g.count])).toEqual([['අ', 1], ['um', 1], ['i', 1], ['like', 1]]);
  });

  it('cuts the picked fillers from the subtitles and every track in one undo step', () => {
    store().setSubtitles([
      { start: 10, end: 14, text: 'අ... මම um කියන්නේ', words: [w('අ...', 10, 10.4), w('මම', 10.5, 11), w('um', 11.1, 11.5), w('කියන්නේ', 11.6, 12.5)] },
    ]);
    const lines = subtitleLines();
    const hits = findFillers(lines);
    const { words, ranges } = fillerCuts(hits, lines);
    // Padded, but never into the words next to it or before the line.
    expect(ranges.flat().map((t) => Number(t.toFixed(3)))).toEqual([10, 10.45, 11.05, 11.55]);
    store().removeWords(words, ranges);

    const [line] = subtitleLines();
    expect(line!.text).toBe('මම කියන්නේ');
    expect(line!.words!.map((x) => x.text)).toEqual(['මම', 'කියන්නේ']);
    const videoLength = store().clips.filter((c) => c.kind === 'video').reduce((n, c) => n + c.duration, 0);
    expect(videoLength).toBeCloseTo(60 - 0.45 - 0.5);
    // The line shrinks with the cut and its words move with the sound.
    expect(line!.start).toBe(10);
    expect(line!.words![0]!.t).toBeCloseTo(0.05);

    store().undo();
    expect(subtitleLines()[0]!.text).toBe('අ... මම um කියන්නේ');
    expect(store().clips.find((c) => c.kind === 'video')!.duration).toBe(60);
  });
});

describe('Auto-reframe', () => {
  it('finds the head and shoulders of a person mask, and no one in an empty one', () => {
    const width = 100;
    const height = 50;
    const data = new Uint8Array(width * height);
    // A person standing on the right: rows 10–49, columns 70–80.
    for (let y = 10; y < height; y++) for (let x = 70; x <= 80; x++) data[y * width + x] = 255;
    const point = personPoint({ width, height, data })!;
    expect(point.x).toBeCloseTo(0.755, 2);
    expect(point.y).toBeLessThan(0.45);
    expect(personPoint({ width, height, data: new Uint8Array(width * height) })).toBeNull();
  });

  it('puts the window centre in the middle of the frame, never showing past the picture', () => {
    const { axis, share } = overflow(16 / 9, 9 / 16);
    expect(axis).toBe('x');
    // At the far left the picture's left edge meets the frame's: the same as "align left".
    expect(offsetFor(share / 2, share)).toBeCloseTo(16 / 9 / (9 / 16) - 1);
    expect(offsetFor(0.5, share)).toBe(0);
    expect(fillGaps([null, 0.3, null, 0.7])).toEqual([0.3, 0.3, 0.3, 0.7]);
  });

  it('holds still for small moves and glides after the person settles somewhere new', () => {
    const share = 0.3;
    const still = windowPath([0.5, 0.52, 0.48, 0.53, 0.5], 0.5, share);
    expect(still).toEqual([{ t: 0, v: 0.5 }]);

    const moved = windowPath([0.5, 0.5, 0.65, 0.65, 0.65, 0.65], 0.5, share);
    expect(moved[0]).toEqual({ t: 0, v: 0.5 });
    expect(moved.at(-1)!.v).toBeCloseTo(0.65);
    // It waited for the person to stay there before moving.
    expect(moved[1]!.t).toBe(1);
  });

  it('plans a clip that follows a person on the right of a landscape video in a 9:16 frame', () => {
    store().reset();
    store().addMedia(video);
    store().addMediaClip('m-video');
    const clip = store().clips[0]!;
    const plan = planFromPoints(clip, video, 9 / 16, Array.from({ length: 10 }, () => ({ x: 0.8, y: 0.3 })), 0)!;
    expect(plan.transform).toMatchObject({ fit: 'cover', scale: 1, y: 0 });
    // Person on the right: the picture moves left (negative x).
    expect(plan.transform.x).toBeLessThan(-1);
    expect(plan.keyframes.x).toEqual([]);
  });
});

describe('Shorts on the timeline', () => {
  beforeEach(() => {
    store().reset();
    store().addMedia(video);
    store().addMediaClip('m-video');
    store().setSubtitles([{ start: 20, end: 25, text: 'The best part' }, { start: 40, end: 45, text: 'Later' }]);
  });

  it('cuts one range out for export without touching the timeline, keeping clip ids', () => {
    const before = store().clips;
    const cut = cutToRange(before, [18, 30]);
    expect(store().clips).toBe(before);
    const videoClip = cut.find((c) => c.kind === 'video')!;
    expect(videoClip).toMatchObject({ id: before.find((c) => c.kind === 'video')!.id, start: 0, duration: 12, offset: 18 });
    expect(cut.filter((c) => c.kind === 'text').map((c) => [c.start, c.text])).toEqual([[2, 'The best part']]);
  });

  it('makes a 9:16 Short with a reframe and a hook in one undo step, and redoes it', () => {
    const videoId = store().clips.find((c) => c.kind === 'video')!.id;
    const keys = [{ t: 0, v: -1 }, { t: 5, v: 1 }];
    store().makeShort([18, 30], '9:16', { [videoId]: { transform: { fit: 'cover', scale: 1, x: -1 }, keyframes: { x: keys } } }, 'Watch this');

    expect(store().aspect).toBe('9:16');
    const short = store().clips;
    const videoClip = short.find((c) => c.id === videoId)!;
    expect(videoClip).toMatchObject({ start: 0, duration: 12, offset: 18 });
    expect(keyframeValue(videoClip.keyframes.x!, 5)).toBe(1);
    expect(transformAt(videoClip, 0).fit).toBe('cover');
    const hook = short.find((c) => c.text === 'Watch this')!;
    expect(hook).toMatchObject({ start: 0, duration: 3 });
    expect(store().tracks[0]!.id).toBe(hook.trackId);

    store().undo();
    expect(store().aspect).toBe('16:9');
    expect(store().clips.find((c) => c.kind === 'video')!.duration).toBe(60);
    expect(store().clips.some((c) => c.text === 'Watch this')).toBe(false);

    store().redo();
    expect(store().aspect).toBe('9:16');
    expect(store().clips.some((c) => c.text === 'Watch this')).toBe(true);
  });

  it('changes the frame and framing together, undone together', () => {
    const videoId = store().clips.find((c) => c.kind === 'video')!.id;
    store().applyReframe('1:1', { [videoId]: { transform: { fit: 'cover', scale: 1, x: 0.4 }, keyframes: {} } });
    expect(store().aspect).toBe('1:1');
    expect(store().clips.find((c) => c.id === videoId)!.transform).toMatchObject({ fit: 'cover', x: 0.4 });
    store().undo();
    expect(store().aspect).toBe('16:9');
    expect(store().clips.find((c) => c.id === videoId)!.transform.fit).toBe('contain');
  });

  it('finds Shorts with the chosen length and lists them best first', async () => {
    const highlights = vi.spyOn(aiService, 'highlights').mockResolvedValue([
      { start: 40, end: 45, title: 'Later bit', reason: 'ok', hook: 'Then this', score: 5 },
      { start: 20, end: 25, title: 'Best part', reason: 'Strong', hook: 'You won’t guess', score: 9 },
    ]);
    const user = userEvent.setup();
    render(<MemoryRouter><VideoEditorPage /></MemoryRouter>);
    await user.click(screen.getByRole('button', { name: 'AI tools' }));
    await user.click(screen.getByRole('button', { name: /^Shorts/ }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Length of each Short' }), 'short');
    await user.click(screen.getByRole('button', { name: /Find Shorts/ }));

    expect(highlights).toHaveBeenCalledWith(expect.any(Array), 3, { min: 15, max: 30 });
    const list = await screen.findByRole('list', { name: 'Shorts found' });
    const items = within(list).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Best part');
    expect(within(items[0]!).getByRole('textbox', { name: /Hook for/ })).toHaveValue('You won’t guess');
    expect(screen.getByRole('button', { name: /Export all 2/ })).toBeEnabled();

    // An edit to the timeline makes the found times unsafe to use.
    store().addTextClip('New');
    expect(await screen.findByText(/timeline changed since these were found/)).toBeInTheDocument();
    expect(within(items[0]!).getByRole('button', { name: /Open as Short/ })).toBeDisabled();
    highlights.mockRestore();
  });

  it('lists the new tools in the AI panel', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><VideoEditorPage /></MemoryRouter>);
    await user.click(screen.getByRole('button', { name: 'AI tools' }));
    await user.click(screen.getByRole('button', { name: /^Fillers/ }));
    expect(screen.getByRole('button', { name: /Find filler words/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Reframe/ }));
    expect(screen.getByRole('button', { name: /Reframe 1 clip to 9:16/ })).toBeInTheDocument();
  });
});
