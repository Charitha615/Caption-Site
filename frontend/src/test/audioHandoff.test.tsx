import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { placeEditedSound } from '../features/videoEditor/clipSound';
import { repeatLoop } from '../features/videoEditor/ai/music';
import { useVideoEditorStore } from '../features/videoEditor/store';
import type { ClipSource } from '../features/handoff/audioHandoff';
import { AcousticCoverPage } from '../pages/AudioTools/AcousticCoverPage';
import { apiClient } from '../services/api';
import { projectService } from '../services/projectService';
import { useAuthStore } from '../stores/authStore';
import type { Project } from '../types/project';
import type { User } from '../types/auth';

const store = () => useVideoEditorStore.getState();
const sourceOf = (): ClipSource => {
  const c = store().clips[0]!;
  return { clipId: c.id, mediaId: c.mediaId!, offset: c.offset, duration: c.duration, speed: c.speed };
};

describe('Audio Editor → video editor', () => {
  beforeEach(() => {
    store().reset();
    store().addMedia({ id: 'm-video', kind: 'video', name: 'vlog.mp4', url: 'blob:vlog', duration: 10 });
    store().addMediaClip('m-video', { start: 2 });
    store().addMedia({ id: 'm-new', kind: 'audio', name: 'vlog (clean-voice).wav', url: 'blob:new', duration: 10 });
  });

  it('puts the sound back under the clip it came from and silences the clip itself', () => {
    expect(placeEditedSound('m-new', sourceOf())).toBe('clip');
    const [video, audio] = store().clips;
    expect(video).toMatchObject({ kind: 'video', volume: 0 });
    expect(audio).toMatchObject({ kind: 'audio', mediaId: 'm-new', start: 2, offset: 0, duration: 10 });
  });

  it('adds it on its own track when the clip was cut or deleted in the meantime', () => {
    const from = sourceOf();
    store().setPlayhead(5);
    store().splitAtPlayhead();
    expect(placeEditedSound('m-new', from)).toBe('track');
    expect(store().clips.filter((c) => c.kind === 'video').every((c) => c.volume === 1)).toBe(true);
    expect(store().clips.some((c) => c.mediaId === 'm-new' && c.start === 2)).toBe(true);
  });
});

describe('Background music', () => {
  it('repeats a loop to the full length, lets its tail ring on, and fades out', () => {
    // Loop of 3 samples with a tail of 1.
    expect([...repeatLoop(new Float32Array([1, 2, 3, 0.5]), 3, 7, 2)]).toEqual([1, 2, 3, 1.5, 2, 3, 0.75]);
  });
});

describe('Caption project in the Audio Editor', () => {
  it('saves the sound to the project at its own speed, and offers the original back', async () => {
    useAuthStore.setState({ user: { audio_tools: { released: true, available: true } } as User });
    vi.spyOn(projectService, 'getProject').mockResolvedValue({ uuid: 'p-1', name: 'My vlog', video_url: 'x', duration: 60, sound_edited: false } as Project);
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: {} });
    render(<MemoryRouter initialEntries={['/audio-tools/acoustic-cover?project=p-1']}><AcousticCoverPage /></MemoryRouter>);

    expect(await screen.findByText('My vlog')).toBeInTheDocument();
    // Nothing that would move the sound away from the captions.
    expect(screen.queryByText('Slowed + reverb')).not.toBeInTheDocument();
    expect(screen.queryByText(/^Speed/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(/I own this song/));
    fireEvent.click(screen.getByRole('button', { name: 'Save to caption project' }));
    expect(await screen.findByRole('button', { name: 'Put the original sound back' })).toBeInTheDocument();
    await waitFor(() => expect(post).toHaveBeenCalledWith('/projects/p-1/sound', expect.any(FormData), expect.anything()));
    const sent = post.mock.calls[0]![1] as FormData;
    expect([sent.get('preset'), sent.get('speed'), sent.get('trim_silence')]).toEqual(['clean_voice', '1', '0']);
  });
});
