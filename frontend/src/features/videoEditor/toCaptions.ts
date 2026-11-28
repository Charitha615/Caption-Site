import { exportVideo, pickExportFormat, type ExportQuality } from './exporter';
import { aspectFor } from './fromCaptions';
import {
  DEFAULT_FILTER, DEFAULT_TRANSFORM, NO_TRANSITION, type AspectRatio, type Clip, type MediaItem, type Track,
} from './model';
import { fileBase } from './sources';

/** File types the caption upload accepts (backend captions.uploads.extensions). */
const UPLOADABLE = ['mp4', 'mov', 'webm', 'mkv', 'avi', 'm4v'];

interface Scene {
  name: string;
  aspect: AspectRatio;
  tracks: Track[];
  clips: Clip[];
  media: MediaItem[];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const subtitleTrackIds = (tracks: Track[]) => new Set(tracks.filter((t) => t.subtitles).map((t) => t.id));

/** Everything on the timeline except generated subtitles (Caption Studio makes its own captions). */
export const contentClips = (scene: Pick<Scene, 'tracks' | 'clips'>) => {
  const subs = subtitleTrackIds(scene.tracks);
  return scene.clips.filter((c) => !subs.has(c.trackId));
};

/** The showing subtitles, one line each, to match to the speech as a script. */
export function subtitleScript(scene: Pick<Scene, 'tracks' | 'clips'>): string {
  const subs = scene.tracks.filter((t) => t.subtitles);
  const active = subs.find((t) => !t.hidden) ?? subs[0];
  if (!active) return '';
  return scene.clips
    .filter((c) => c.trackId === active.id && c.text?.trim())
    .sort((a, b) => a.start - b.start)
    .map((c) => c.text!.trim().replace(/\s*\n\s*/g, ' '))
    .join('\n');
}

/**
 * The original file, when the timeline is just that one video, whole and unchanged: then it can be
 * sent as it is, with no waiting for a real-time render.
 */
export function untouchedSource(scene: Scene): MediaItem | null {
  const clips = contentClips(scene);
  if (clips.length !== 1) return null;
  const clip = clips[0]!;
  const item = scene.media.find((m) => m.id === clip.mediaId);
  if (clip.kind !== 'video' || !item || item.missing) return null;
  const ext = /\.([a-z0-9]+)$/i.exec(item.name)?.[1]?.toLowerCase();
  const track = scene.tracks.find((t) => t.id === clip.trackId);
  const whole = clip.start < 0.05 && clip.offset < 0.05 && clip.speed === 1 && Math.abs(clip.duration - item.duration) < 0.1;
  const plain =
    same(clip.filter, DEFAULT_FILTER) && same(clip.transform, DEFAULT_TRANSFORM) && Object.keys(clip.keyframes ?? {}).length === 0
    && same(clip.transitionIn, NO_TRANSITION) && same(clip.transitionOut, NO_TRANSITION) && !clip.chroma?.enabled
    && clip.fadeIn === 0 && clip.fadeOut === 0 && !clip.denoise && !clip.stabilize && !clip.muted && clip.volume === 1
    && !track?.muted && !track?.hidden;
  const sameFrame = aspectFor(item.width, item.height) === scene.aspect;
  return whole && plain && sameFrame && !!ext && UPLOADABLE.includes(ext) ? item : null;
}

export interface ToCaptionsJob {
  scene: Scene;
  quality: ExportQuality;
  onProgress: (fraction: number) => void;
  signal: AbortSignal;
}

/**
 * The edited video as a file for Caption Studio: the original file when nothing changed it,
 * otherwise the timeline recorded in the browser (real time), without the editor's subtitles and
 * without a watermark (the studio's own export adds the plan's mark).
 */
export async function videoForCaptions({ scene, quality, onProgress, signal }: ToCaptionsJob): Promise<File> {
  const original = untouchedSource(scene);
  if (original) {
    const blob = await fetch(original.url, { signal }).then((r) => r.blob());
    onProgress(1);
    return new File([blob], original.name, { type: blob.type || 'video/mp4' });
  }
  const format = pickExportFormat();
  if (!format) throw new Error('This browser can’t record video. Try the latest Chrome, Edge or Firefox.');
  const blob = await exportVideo({
    aspect: scene.aspect,
    quality,
    fps: 30,
    tracks: scene.tracks,
    clips: contentClips(scene),
    media: scene.media,
    format,
    signal,
    onProgress,
  });
  return new File([blob], `${fileBase(scene.name)}.${format.extension}`, { type: format.mimeType.split(';')[0] });
}
