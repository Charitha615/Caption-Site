import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const grab = vi.hoisted(() => ({ timeline: vi.fn(), video: vi.fn() }));
vi.mock('../features/videoEditor/ai/timelineFrames', () => ({ framesOfTimeline: grab.timeline }));
vi.mock('../utils/videoFrames', async (orig) => ({ ...(await orig<typeof import('../utils/videoFrames')>()), framesOfVideo: grab.video }));

import { aiService } from '../features/videoEditor/ai/aiService';
import { AutoStyle } from '../features/videoEditor/components/subtitles/AutoStyle';
import { useVideoEditorStore } from '../features/videoEditor/store';
import { AutoStyleCard } from '../features/editor/components/panels/AutoStyleCard';
import { DEFAULT_STYLE } from '../features/editor/model/presets';
import { frameTimes, planAutoStyle, settleRoles, type AutoStyleReview, type AutoStyleRole } from '../features/editor/utils/autoStyle';
import { useCaptionStore } from '../stores/editor/captionStore';
import { useVideoStore } from '../stores/editor/videoStore';
import { useToastStore } from '../stores/toastStore';
import { useUsageStore } from '../stores/usageStore';
import type { UsageSummary } from '../types/project';

const line = (i: number, text: string, start = i * 2) => ({ id: `c${i}`, start, end: start + 1.8, text });
const review = (roles: [AutoStyleRole, string][], extra: Partial<AutoStyleReview> = {}): AutoStyleReview => ({
  mood: 'energetic', accent: 'lime', background: 'dark', place: 'bottom', frame_places: [], lines: roles.map(([role, key_word]) => ({ role, key_word })), ...extra,
});

const setPlan = (pro: boolean) =>
  useUsageStore.setState({
    usage: { plan: { key: pro ? 'pro' : 'free', label: pro ? 'Pro' : 'Free' }, features: { max_export_height: 720, watermark: !pro, premium_styles: pro, editor_ai: pro, priority_support: false } } as unknown as UsageSummary,
    loadedAt: Date.now(),
  });

describe('auto-style rules', () => {
  it('uses one look per role, with the accent and the highlighted word', () => {
    const lines = [line(0, 'මේක බලන්න'), line(1, 'මිල රු. 4,500 යි'), line(2, 'හරි ලස්සනයි'), line(3, 'අපි යමු')];
    const plan = planAutoStyle(lines, review([['hook', 'බලන්න'], ['detail', '4,500'], ['normal', ''], ['normal', '']]), [], { portrait: true });
    expect(plan.lines.map((l) => l.style.preset)).toEqual(['hookposter', 'keypop', 'linekaraoke', 'linekaraoke']);
    expect(plan.lines[1]).toMatchObject({ keyWord: '4,500', style: { emphasisColor: '#B6FF3B' } });
    expect(plan.lines[2]!.style).toBe(plan.base);
    expect(plan).toMatchObject({ hooks: 1, details: 1 });
  });

  it('limits hooks (length, distance) and details, keeping the numbers', () => {
    const long = 'one two three four five six seven eight nine ten';
    expect(settleRoles([line(0, 'Watch this'), line(1, 'And this'), line(2, long, 40)], review([['hook', 'Watch'], ['hook', ''], ['hook', 'ten']])))
      .toEqual(['hook', 'normal', 'detail']);
    const many = Array.from({ length: 10 }, (_, i) => line(i, `word ${i === 9 ? '500' : 'x'}`));
    const roles = settleRoles(many, review(many.map((_, i) => ['detail', i === 9 ? '500' : 'word'])));
    expect(roles.filter((r) => r === 'detail')).toHaveLength(4);
    expect(roles[9]).toBe('detail');
  });

  it('puts a hook where its own frame has room, and outlines plain text over a busy picture', () => {
    const lines = [line(0, 'Watch this'), line(1, 'Hello there'), line(2, 'Big news today', 60)];
    const plan = planAutoStyle(lines, review([['hook', ''], ['normal', ''], ['hook', '']], { frame_places: ['top', 'middle'], background: 'busy', mood: 'calm' }), [1, 61], { portrait: true });
    expect(plan.lines[0]!.style.positionY).toBeLessThan(plan.lines[2]!.style.positionY);
    expect(plan.lines[2]!.style.positionY).toBe(50);
    expect(plan.lines[1]!.style).toMatchObject({ positionY: 80, outlineWidth: 4 });
  });

  it('keeps a key word the user picked while it is still in the caption', () => {
    const lines = [{ ...line(0, 'Only today 500'), keyWord: 'today' }, { ...line(1, 'Price is 900'), keyWord: 'gone' }, line(2, 'a'), line(3, 'b'), line(4, 'c')];
    const plan = planAutoStyle(lines, review([['detail', '500'], ['detail', '900'], ['normal', ''], ['normal', ''], ['normal', '']]), [], { portrait: false });
    expect(plan.lines.slice(0, 2).map((l) => l.keyWord)).toEqual(['today', '900']);
  });

  it('looks at captions from all over the video', () => {
    const times = frameTimes(Array.from({ length: 80 }, (_, i) => line(i, 'x')));
    expect(times).toHaveLength(8);
    expect(times[0]).toBeCloseTo(0.9);
    expect(times[7]).toBeGreaterThan(130);
  });
});

describe('auto-style buttons', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useToastStore.setState({ toasts: [] });
    grab.timeline.mockReset().mockResolvedValue([{ time: 1, image: 'AAAA' }]);
    grab.video.mockReset().mockRejectedValue(new Error('no picture'));
    setPlan(true);
  });
  const answer = review([['hook', 'this'], ['detail', '500'], ['normal', '']], { frame_places: ['top'] });

  it('styles the subtitle lines in the video editor as one undo step', async () => {
    const store = () => useVideoEditorStore.getState();
    store().reset();
    store().setSubtitles([{ start: 0, end: 2, text: 'Watch this' }, { start: 2, end: 4, text: 'Only 500 rupees' }, { start: 4, end: 6, text: 'Thank you' }]);
    const lines = () => store().clips.filter((c) => c.kind === 'text').sort((a, b) => a.start - b.start);
    const before = JSON.stringify(lines());
    const ask = vi.spyOn(aiService, 'autoStyle').mockResolvedValue(answer);

    render(<MemoryRouter><AutoStyle lines={lines()} /></MemoryRouter>);
    await userEvent.click(screen.getByRole('button', { name: /Auto-style/ }));
    await waitFor(() => expect(lines()[0]!.style!.look?.preset).toBe('hookposter'));

    expect(ask).toHaveBeenCalledWith([{ start: 0, end: 2, text: 'Watch this' }, expect.anything(), expect.anything()], [{ time: 1, image: 'AAAA' }]);
    expect(lines()[1]).toMatchObject({ keyWord: '500', style: { look: { preset: 'keypop' } } });
    expect(lines()[2]!.style!.look?.preset).toBe('linekaraoke');
    expect(useToastStore.getState().toasts[0]).toMatchObject({ type: 'success' });
    store().undo();
    expect(JSON.stringify(lines())).toBe(before);
  });

  it('styles Caption Studio captions in one undo step, and says so when the picture could not be read', async () => {
    useVideoStore.setState({ videoUrl: 'https://example.test/v.mp4', videoWidth: 1080, videoHeight: 1920 });
    const caption = (i: number, text: string) => ({ id: `s${i}`, start: i * 2, end: i * 2 + 2, text, language: 'en' as const });
    useCaptionStore.getState().load({ captions: [caption(0, 'Watch this'), caption(1, 'Only 500 rupees'), caption(2, 'Thank you')], style: DEFAULT_STYLE, customPresets: [], canvas: { aspect: 'source' } });
    const ask = vi.spyOn(aiService, 'autoStyle').mockResolvedValue({ ...answer, frame_places: [] });

    render(<MemoryRouter><AutoStyleCard /></MemoryRouter>);
    await userEvent.click(screen.getByRole('button', { name: /Auto-style video/ }));
    await waitFor(() => expect(useCaptionStore.getState().style.preset).toBe('linekaraoke'));

    expect(ask.mock.calls[0]![1]).toEqual([]);
    const { captions } = useCaptionStore.getState();
    expect(captions.map((c) => c.styleOverride?.preset)).toEqual(['hookposter', 'keypop', undefined]);
    expect(captions[1]!.meta).toEqual({ key_word: '500' });
    expect(useToastStore.getState().toasts[0]).toMatchObject({ type: 'warning', message: expect.stringContaining('from the words only') });
    useCaptionStore.getState().undo();
    expect(useCaptionStore.getState().style).toBe(DEFAULT_STYLE);
    expect(useCaptionStore.getState().captions[0]!.styleOverride).toBeUndefined();
  });

  it('is locked on Free', () => {
    setPlan(false);
    render(<MemoryRouter><AutoStyleCard /></MemoryRouter>);
    expect(screen.getByRole('button', { name: /Auto-style video/ })).toBeDisabled();
  });
});
