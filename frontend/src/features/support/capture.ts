/**
 * Screenshots and short screen recordings for problem reports, with the browser's screen
 * sharing (the person picks this tab, a window or the screen). Not available on phones.
 */

/** Longest recording, in seconds: enough to show a problem, small enough to upload quickly. */
export const MAX_RECORDING_SECONDS = 30;

export function canCaptureScreen(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function';
}

export function canRecordScreen(): boolean {
  return canCaptureScreen() && typeof MediaRecorder !== 'undefined';
}

function shareScreen(): Promise<MediaStream> {
  // preferCurrentTab / selfBrowserSurface: Chrome offers this tab first (others ignore them).
  return navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: 30 },
    audio: false,
    preferCurrentTab: true,
    selfBrowserSurface: 'include',
  } as DisplayMediaStreamOptions);
}

const stopAll = (stream: MediaStream) => stream.getTracks().forEach((t) => t.stop());
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

/** One picture of what the person shares, as a PNG. */
export async function takeScreenshot(): Promise<File> {
  const stream = await shareScreen();
  try {
    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    await video.play();
    // Give the browser's "choose what to share" prompt time to disappear from the picture.
    await wait(450);
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx || !canvas.width) throw new Error('Could not take the screenshot.');
    ctx.drawImage(video, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('Could not take the screenshot.');
    return new File([blob], `screenshot-${stamp()}.png`, { type: 'image/png' });
  } finally {
    stopAll(stream);
  }
}

const RECORDING_TYPES = [
  { mime: 'video/webm;codecs=vp9', ext: 'webm' },
  { mime: 'video/webm;codecs=vp8', ext: 'webm' },
  { mime: 'video/webm', ext: 'webm' },
  { mime: 'video/mp4', ext: 'mp4' },
];

export interface ScreenRecording {
  /** Stops now (otherwise it stops at the time limit, or when sharing ends). */
  stop: () => void;
  /** The recording, once it has stopped. */
  done: Promise<File>;
}

/** Records what the person shares for up to MAX_RECORDING_SECONDS. */
export async function startRecording(onSecond: (seconds: number) => void): Promise<ScreenRecording> {
  const stream = await shareScreen();
  const type = RECORDING_TYPES.find((t) => MediaRecorder.isTypeSupported(t.mime)) ?? RECORDING_TYPES[2]!;
  const recorder = new MediaRecorder(stream, { mimeType: type.mime, videoBitsPerSecond: 2_500_000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
  let seconds = 0;
  const timer = window.setInterval(() => {
    seconds++;
    onSecond(seconds);
    if (seconds >= MAX_RECORDING_SECONDS) stop();
  }, 1000);
  const stop = () => {
    window.clearInterval(timer);
    if (recorder.state !== 'inactive') recorder.stop();
    stopAll(stream);
  };
  // "Stop sharing" in the browser's own bar ends the recording too.
  stream.getVideoTracks()[0]?.addEventListener('ended', stop);
  const done = new Promise<File>((resolve, reject) => {
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: type.mime.split(';')[0] });
      if (blob.size === 0) reject(new Error('Nothing was recorded.'));
      else resolve(new File([blob], `recording-${stamp()}.${type.ext}`, { type: blob.type }));
    };
    recorder.onerror = () => reject(new Error('The recording failed.'));
  });
  recorder.start(1000);
  onSecond(0);
  return { stop, done };
}

/** Browser, screen and language, so the problem can be reproduced. */
export function reportContext(extra: Record<string, string | null | undefined> = {}): Record<string, string> {
  const context: Record<string, string> = {
    browser: navigator.userAgent.slice(0, 300),
    platform: (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform ?? '',
    screen: `${window.screen.width}x${window.screen.height}`,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    language: navigator.language,
    time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
  Object.entries(extra).forEach(([k, v]) => v && (context[k] = v));
  return context;
}
