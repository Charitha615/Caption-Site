import { closeVideo, openVideo, seekVideo, stillOf, STILL_SIZE, type StillFrame } from '../../../utils/videoFrames';
import { clipEnd, joinLength, sourceTime, type AspectRatio, type Clip, type MediaItem, type Track } from '../model';
import { drawFrame, frameSize, type Scene } from '../render';
import { imageFor } from '../sources';

/**
 * Stills of the finished picture at these times: cuts, pictures, backgrounds, titles and filters as
 * they will be exported, without the subtitles. Made in the browser from the files on this device.
 */
export async function framesOfTimeline(
  { aspect, tracks, clips, media }: { aspect: AspectRatio; tracks: Track[]; clips: Clip[]; media: MediaItem[] }, times: number[],
): Promise<StillFrame[]> {
  const scene: Scene = { tracks: tracks.filter((t) => !t.subtitles), clips };
  const shown = new Set(scene.tracks.filter((t) => t.kind !== 'audio' && !t.hidden).map((t) => t.id));
  const urls = new Map(media.filter((m) => !m.missing).map((m) => [m.id, m.url]));
  const [a, b] = aspect.split(':').map(Number) as [number, number];
  const { width, height } = frameSize(aspect, Math.round((STILL_SIZE * Math.min(a, b)) / Math.max(a, b)));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot draw the video frames.');

  await Promise.all(
    clips
      .filter((c) => shown.has(c.trackId))
      .flatMap((c) => [c.kind === 'image' ? c.mediaId : undefined, c.backdrop?.kind === 'image' ? c.backdrop.mediaId : undefined])
      .filter((id): id is string => !!id && urls.has(id))
      .map((id) => imageFor(id, urls.get(id)!).decode().catch(() => undefined)),
  );

  const out: StillFrame[] = [];
  for (const time of times) {
    // Only the videos of this moment are open: a long timeline can have hundreds of clips.
    const videos = new Map<string, HTMLVideoElement>();
    try {
      const now = clips.filter((c) => c.kind === 'video' && shown.has(c.trackId) && time >= c.start - joinLength(clips, c) && time < clipEnd(c));
      for (const clip of now) {
        const url = clip.mediaId ? urls.get(clip.mediaId) : undefined;
        if (!url) continue;
        const video = await openVideo(url);
        videos.set(clip.id, video);
        await seekVideo(video, sourceTime(clip, time));
      }
      drawFrame(ctx, width, height, time, scene, (clip) => {
        if (clip.kind === 'video') return videos.get(clip.id);
        const url = clip.kind === 'image' && clip.mediaId ? urls.get(clip.mediaId) : undefined;
        return url ? imageFor(clip.mediaId!, url) : undefined;
      });
      out.push({ time, image: stillOf(canvas) });
    } finally {
      videos.forEach(closeVideo);
    }
  }
  return out;
}
