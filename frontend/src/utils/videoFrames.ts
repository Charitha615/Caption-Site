/** Small still pictures of a video, made in the browser (auto-style sends a few for review). */

export interface StillFrame {
  time: number;
  /** Base64 JPEG, without the data: prefix. */
  image: string;
}

/** Long side of a still, in pixels: enough to see faces and text, small to send. */
export const STILL_SIZE = 512;

function once(el: HTMLMediaElement, event: string, timeoutMs: number, start: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = (error?: Error) => {
      el.removeEventListener(event, ok);
      el.removeEventListener('error', failed);
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };
    const ok = () => finish();
    const failed = () => finish(new Error('The video could not be read.'));
    const timer = setTimeout(() => finish(new Error('The video took too long to read.')), timeoutMs);
    el.addEventListener(event, ok);
    el.addEventListener('error', failed);
    start();
  });
}

/** A hidden video ready to be drawn. Release it with `closeVideo`. */
export async function openVideo(url: string): Promise<HTMLVideoElement> {
  const video = document.createElement('video');
  if (!url.startsWith('blob:')) video.crossOrigin = 'anonymous';
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  try {
    await once(video, 'loadeddata', 20_000, () => {
      video.src = url;
    });
  } catch (err) {
    closeVideo(video);
    throw err;
  }
  return video;
}

export function closeVideo(video: HTMLVideoElement) {
  video.removeAttribute('src');
  video.load();
}

export async function seekVideo(video: HTMLVideoElement, time: number): Promise<void> {
  const end = Number.isFinite(video.duration) ? Math.max(0, video.duration - 0.05) : time;
  const target = Math.max(0, Math.min(end, time));
  if (Math.abs(video.currentTime - target) < 0.01) return;
  await once(video, 'seeked', 10_000, () => {
    video.currentTime = target;
  });
}

export const stillOf = (canvas: HTMLCanvasElement) => canvas.toDataURL('image/jpeg', 0.7).split(',')[1] ?? '';

/** Stills of one video file at these times. */
export async function framesOfVideo(url: string, times: number[]): Promise<StillFrame[]> {
  const video = await openVideo(url);
  try {
    const scale = STILL_SIZE / Math.max(video.videoWidth, video.videoHeight, 1);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(2, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(2, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser cannot draw the video frames.');
    const out: StillFrame[] = [];
    for (const time of times) {
      await seekVideo(video, time);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      out.push({ time, image: stillOf(canvas) });
    }
    return out;
  } finally {
    closeVideo(video);
  }
}
