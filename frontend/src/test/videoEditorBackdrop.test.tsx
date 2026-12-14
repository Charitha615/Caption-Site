import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { useVideoEditorStore } from '../features/videoEditor/store';
import { DEFAULT_BLUR_BACKDROP, type MediaItem } from '../features/videoEditor/model';
import { drawFrame } from '../features/videoEditor/render';
import { VideoEditorPage } from '../pages/VideoEditor/VideoEditorPage';

const store = () => useVideoEditorStore.getState();
const tall: MediaItem = { id: 'm-tall', kind: 'video', name: 'phone.mp4', url: 'blob:tall', duration: 8, width: 1080, height: 1920 };
const wide: MediaItem = { id: 'm-wide', kind: 'video', name: 'wide.mp4', url: 'blob:wide', duration: 8, width: 1920, height: 1080 };
const photo: MediaItem = { id: 'm-photo', kind: 'image', name: 'beach.jpg', url: 'blob:photo', duration: 0, width: 1600, height: 900 };

describe('Backgrounds when the frame shape changes', () => {
  beforeEach(() => store().reset());

  it('fills the bars of full-size clips with a blur when 9:16 becomes 16:9, as one undo step', () => {
    store().setAspect('9:16');
    store().addMedia(tall);
    store().addMediaClip('m-tall');
    store().addMediaClip('m-tall');
    store().addMediaClip('m-tall');
    const [plain, cropped, small] = store().clips.map((c) => c.id);
    store().updateClip(cropped!, { transform: { fit: 'cover' } });
    store().updateClip(small!, { transform: { scale: 0.4 } });

    expect(store().changeAspect('16:9')).toBe(1);
    expect(store().aspect).toBe('16:9');
    const byId = (id: string) => store().clips.find((c) => c.id === id)!;
    expect(byId(plain!).backdrop).toEqual(DEFAULT_BLUR_BACKDROP);
    // Cropped to fill, or made small on purpose: left alone.
    expect(byId(cropped!).backdrop).toBeUndefined();
    expect(byId(small!).backdrop).toBeUndefined();

    store().undo();
    expect(store().aspect).toBe('9:16');
    expect(byId(plain!).backdrop).toBeUndefined();
  });

  it('can change the shape without backgrounds, and does nothing for the same shape', () => {
    store().setAspect('9:16');
    store().addMedia(tall);
    store().addMediaClip('m-tall');
    expect(store().changeAspect('9:16')).toBe(0);
    expect(store().changeAspect('16:9', false)).toBe(0);
    expect(store().clips[0]!.backdrop).toBeUndefined();
  });
});

describe('Background from the preview bar and the clip panel', () => {
  beforeEach(() => store().reset());

  it('blurs the background of one or all mismatched clips, and removes it', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><VideoEditorPage /></MemoryRouter>);
    store().addMedia(tall);
    store().addMediaClip('m-tall');
    store().addMediaClip('m-tall');
    store().select(store().clips[0]!.id);

    await user.click(await screen.findByRole('button', { name: 'Blur all 2' }));
    expect(store().clips.every((c) => c.backdrop?.kind === 'blur')).toBe(true);
    expect(screen.getByText(/Background: Blurred video/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remove' }));
    expect(store().clips[0]!.backdrop).toBeUndefined();
    expect(store().clips[1]!.backdrop?.kind).toBe('blur');
  });

  it('picks a colour or a picture as the background in the clip panel', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><VideoEditorPage /></MemoryRouter>);
    store().addMedia(tall);
    store().addMediaClip('m-tall');
    store().select(store().clips[0]!.id);

    await user.click(await screen.findByRole('radio', { name: 'Picture' }));
    expect(screen.getByText('Add a picture in Media first, then pick it here.')).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Colour' }));
    // The test browser can't read video pixels: a calm dark gradient instead of matched colours.
    expect(store().clips[0]!.backdrop).toEqual({ kind: 'color', fill: { from: '#1f2937', to: '#0b0f19' } });

    store().addMedia(photo);
    await user.click(screen.getByRole('radio', { name: 'Picture' }));
    expect(store().clips[0]!.backdrop).toMatchObject({ kind: 'image', mediaId: 'm-photo' });

    await user.click(screen.getByRole('radio', { name: 'None' }));
    expect(store().clips[0]!.backdrop).toBeUndefined();
  });
});

describe('Drawing the background', () => {
  beforeEach(() => store().reset());

  it('paints the background over the whole frame before the picture', () => {
    store().addMedia(wide);
    store().addMediaClip('m-wide');
    const clip = { ...store().clips[0]!, backdrop: { kind: 'color' as const, fill: { from: '#112233', to: null } } };
    const calls: string[] = [];
    let fillStyle = '';
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (target, key: string) => {
        if (key === 'fillStyle') return fillStyle;
        if (key in target) return target[key];
        return (...args: unknown[]) => {
          if (key === 'fillRect') calls.push(`fillRect ${fillStyle} ${args.join(',')}`);
          if (key === 'drawImage') calls.push('drawImage');
          return key === 'createLinearGradient' ? { addColorStop: () => undefined } : undefined;
        };
      },
      set: (target, key: string, value) => {
        if (key === 'fillStyle') fillStyle = String(value);
        else target[key] = value;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    const img = new Image();
    Object.defineProperty(img, 'naturalWidth', { value: 1920 });
    Object.defineProperty(img, 'naturalHeight', { value: 1080 });

    drawFrame(ctx, 1080, 1920, 1, { tracks: store().tracks, clips: [{ ...clip, kind: 'image' }] }, () => img);

    expect(calls).toEqual(['fillRect #000 0,0,1080,1920', 'fillRect #112233 0,0,1080,1920', 'drawImage']);
  });
});
