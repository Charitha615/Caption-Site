import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { useVideoEditorStore } from '../features/videoEditor/store';
import { coverAnchor, mismatchesFrame, ratioLabel, type MediaItem } from '../features/videoEditor/model';
import { VideoEditorPage } from '../pages/VideoEditor/VideoEditorPage';

const store = () => useVideoEditorStore.getState();
const wide: MediaItem = { id: 'm-wide', kind: 'video', name: 'wide.mp4', url: 'blob:wide', duration: 8, width: 1920, height: 1080 };
const tall: MediaItem = { id: 'm-tall', kind: 'video', name: 'tall.mp4', url: 'blob:tall', duration: 8, width: 1080, height: 1920 };

describe('frame shape helpers', () => {
  beforeEach(() => store().reset());

  it('flags full-size pictures of another shape, not matching or picture-in-picture ones', () => {
    store().addMedia(wide);
    store().addMediaClip('m-wide');
    const clip = store().clips[0];
    expect(mismatchesFrame(clip, wide, 9 / 16)).toBe(true);
    expect(mismatchesFrame(clip, wide, 16 / 9)).toBe(false);
    expect(mismatchesFrame({ ...clip, transform: { ...clip.transform, scale: 0.4 } }, wide, 9 / 16)).toBe(false);
    // Turned on its side, a 16:9 video is 9:16.
    expect(mismatchesFrame({ ...clip, transform: { ...clip.transform, rotation: 90 } }, wide, 9 / 16)).toBe(false);
  });

  it('lines a filled picture up with an edge of the frame', () => {
    // 16:9 in 9:16: the picture is (16/9)/(9/16) ≈ 3.16 frames wide.
    expect(coverAnchor(16 / 9, 9 / 16, 'start').axis).toBe('x');
    expect(coverAnchor(16 / 9, 9 / 16, 'start').value).toBeCloseTo(256 / 81 - 1);
    expect(coverAnchor(16 / 9, 9 / 16, 'end').value).toBeCloseTo(-(256 / 81 - 1));
    expect(coverAnchor(9 / 16, 16 / 9, 'centre')).toEqual({ axis: 'y', value: 0 });
    expect(ratioLabel(1920 / 1080)).toBe('16:9');
    expect(ratioLabel(1.5)).toBe('landscape');
  });
});

describe('Crop to the frame from the preview', () => {
  beforeEach(() => store().reset());

  it('offers to crop a 16:9 video in a 9:16 project, picks the part to keep, and undoes', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><VideoEditorPage /></MemoryRouter>);
    store().setAspect('9:16');
    store().addMedia(wide);
    store().addMediaClip('m-wide');
    expect(screen.queryByRole('group', { name: 'Frame fit' })).not.toBeInTheDocument();

    const id = store().clips[0].id;
    store().select(id);
    expect(await screen.findByText('This video is 16:9, the frame is 9:16')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Crop to 9:16/ }));
    expect(store().clips[0].transform.fit).toBe('cover');

    expect(screen.getByRole('button', { name: 'Centre' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Left' }));
    expect(store().clips[0].transform.x).toBeCloseTo(256 / 81 - 1);

    await user.click(screen.getByRole('button', { name: /Show whole video/ }));
    expect(store().clips[0].transform).toMatchObject({ fit: 'contain', x: 0 });
  });

  it('crops every mismatched clip at once in one undo step', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><VideoEditorPage /></MemoryRouter>);
    store().setAspect('9:16');
    store().addMedia(wide);
    store().addMedia(tall);
    store().addMediaClip('m-wide');
    store().addMediaClip('m-wide');
    store().addMediaClip('m-tall');
    store().select(store().clips[0].id);
    await user.click(await screen.findByRole('button', { name: 'Crop all 2' }));
    const fits = () => store().clips.map((c) => [c.mediaId, c.transform.fit]);
    expect(fits()).toEqual([['m-wide', 'cover'], ['m-wide', 'cover'], ['m-tall', 'contain']]);
    store().undo();
    expect(fits().every(([, f]) => f === 'contain')).toBe(true);
  });
});

describe('Clicking outside the selected element', () => {
  beforeEach(() => store().reset());

  it('clears the selection around the frame, but not in the clip panels', async () => {
    const { container } = render(<MemoryRouter><VideoEditorPage /></MemoryRouter>);
    store().addTextClip('Hello');
    const id = store().clips[0]!.id;

    store().select(id);
    fireEvent.pointerDown(container.querySelector('.ve-preview-box')!, { button: 0 });
    expect(store().selectedId).toBeNull();

    store().select(id);
    fireEvent.pointerDown(container.querySelector('.ve-center')!, { button: 0 });
    expect(store().selectedId).toBeNull();

    // Pressing in the clip's own panel or the buttons bar keeps it.
    store().select(id);
    fireEvent.pointerDown(await screen.findByRole('button', { name: 'Close clip properties' }));
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Delete selected clip' }));
    expect(store().selectedId).toBe(id);
  });
});
