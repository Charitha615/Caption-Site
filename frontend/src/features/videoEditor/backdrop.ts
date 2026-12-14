import type { Backdrop, Clip, Fill, MediaItem } from './model';
import { imageFor, previewVideos } from './sources';

/** The picture a clip shows now in the preview: its <video> element, or its image. */
export function clipPicture(clip: Clip, media: MediaItem | undefined): HTMLVideoElement | HTMLImageElement | undefined {
  if (clip.kind === 'video') return previewVideos.get(clip.id);
  if (clip.kind === 'image' && clip.mediaId && media) return imageFor(clip.mediaId, media.url);
  return undefined;
}

const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;

/**
 * Average colours along two opposite edges of a picture: left and right for a tall picture (those
 * edges meet the bars in a wide frame), top and bottom for a wide one. A little darker, so text and
 * the picture stand out. Null when the picture isn't ready or can't be read.
 */
export function edgeColours(picture: HTMLVideoElement | HTMLImageElement, tall: boolean): Fill | null {
  const w = picture instanceof HTMLVideoElement ? picture.videoWidth : picture.naturalWidth;
  const h = picture instanceof HTMLVideoElement ? picture.videoHeight : picture.naturalHeight;
  if (!w || !h) return null;
  const size = 24;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  try {
    ctx.drawImage(picture, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);
    const band = 4;
    const average = (first: boolean) => {
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const along = tall ? x : y;
          if (first ? along >= band : along < size - band) continue;
          const i = (y * size + x) * 4;
          r += data[i]!;
          g += data[i + 1]!;
          b += data[i + 2]!;
          n++;
        }
      }
      const darker = 0.75;
      return hex((r / n) * darker, (g / n) * darker, (b / n) * darker);
    };
    const from = average(true);
    const to = average(false);
    return { from, to: from === to ? null : to };
  } catch {
    // A picture from another site without permission can't be read.
    return null;
  }
}

/** A colour background matching the clip's picture edges, or a calm dark gradient when they can't be read. */
export function matchingColourBackdrop(clip: Clip, media: MediaItem | undefined, frameRatio: number): Backdrop {
  const picture = clipPicture(clip, media);
  const ratio = media?.width && media.height ? media.width / media.height : 1;
  const fill = picture ? edgeColours(picture, ratio < frameRatio) : null;
  return { kind: 'color', fill: fill ?? { from: '#1f2937', to: '#0b0f19' } };
}

export const BACKDROP_LABELS: Record<Backdrop['kind'], string> = { blur: 'Blurred video', color: 'Colour', image: 'Picture' };
