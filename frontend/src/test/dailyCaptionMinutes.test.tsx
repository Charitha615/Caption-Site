import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const account = vi.hoisted(() => ({ getUsage: vi.fn() }));
vi.mock('../services/accountService', () => ({ accountService: account }));
const ai = vi.hoisted(() => ({ transcribePart: vi.fn() }));
vi.mock('../features/videoEditor/ai/aiService', async (orig) => {
  const real = await orig<typeof import('../features/videoEditor/ai/aiService')>();
  return { ...real, aiService: { ...real.aiService, transcribePart: ai.transcribePart } };
});

import { dailyMinutesProblem, minutesText } from '../features/videoEditor/ai/dailyMinutes';
import { useUsageStore } from '../stores/usageStore';
import { useToastStore } from '../stores/toastStore';
import { useVideoEditorStore } from '../features/videoEditor/store';
import { SubtitlesPanel } from '../features/videoEditor/components/SubtitlesPanel';
import type { MediaItem } from '../features/videoEditor/model';

const usage = (used: number, limit: number | null) => ({
  ai_key: { source: limit === null ? 'own_paid' : 'own_free', tier: limit === null ? 'paid' : 'free', economy: true, caption_minutes_today: { used, limit }, resets_at: '2026-12-13T08:00:00Z' },
});

describe('Free Google key: daily caption minutes', () => {
  beforeEach(() => {
    account.getUsage.mockReset();
    ai.transcribePart.mockReset();
    useUsageStore.setState({ usage: null, loadedAt: 0 });
    useToastStore.setState({ toasts: [] });
  });

  it('explains in plain words when the minutes are used up or not enough', async () => {
    account.getUsage.mockResolvedValue(usage(5.1, 5));
    expect(await dailyMinutesProblem(null)).toMatch(/^You have used all 5 free caption minutes for today\. You get 5 more at .+\. To caption now, turn on billing/);

    account.getUsage.mockResolvedValue(usage(3.6, 5));
    expect(await dailyMinutesProblem(168)).toMatch(/^This video needs about 2\.8 minutes of captioning, but only 1\.4 minutes of today's 5 free minutes are left\./);
    expect(await dailyMinutesProblem(60)).toBeNull();
    expect(await dailyMinutesProblem(null)).toBeNull();

    account.getUsage.mockResolvedValue(usage(40, null));
    expect(await dailyMinutesProblem(600)).toBeNull(); // a key with billing has no daily limit
    expect(minutesText(1.02)).toBe('1 minute');
    expect(minutesText(0.4)).toBe('less than a minute');
  });

  it('stops before reading the video, with the reason and a way out', async () => {
    account.getUsage.mockResolvedValue(usage(5.1, 5));
    const video: MediaItem = { id: 'm-video', kind: 'video', name: 'vlog.mp4', url: 'blob:vlog', duration: 168, width: 1080, height: 1920 };
    useVideoEditorStore.getState().reset();
    useVideoEditorStore.getState().addMedia(video);
    useVideoEditorStore.getState().addMediaClip('m-video');
    render(<MemoryRouter><SubtitlesPanel /></MemoryRouter>);

    await userEvent.click(screen.getByRole('button', { name: /Generate subtitles/ }));
    await vi.waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(1));
    const toast = useToastStore.getState().toasts[0]!;
    expect(toast.title).toBe('Not enough free caption minutes today');
    expect(toast.message).toMatch(/You have used all 5 free caption minutes/);
    expect(toast.message).not.toMatch(/missing parts/);
    expect(toast.action).toEqual({ label: 'Remove the daily limit', href: '/profile#ai-key' });
    expect(ai.transcribePart).not.toHaveBeenCalled();
  });
});
