import type { ClipSource, ClipSound } from '../handoff/audioHandoff';
import { encodeWav } from './audio';
import { decodeMedia } from './ai/timelineAudio';
import type { Clip } from './model';
import { useVideoEditorStore } from './store';

const sourceOf = (clip: Clip): ClipSource => ({ clipId: clip.id, mediaId: clip.mediaId!, offset: clip.offset, duration: clip.duration, speed: clip.speed });

/** The part of its source a clip plays, as a WAV file for the Audio Editor. */
export async function takeClipSound(clipId: string): Promise<ClipSound> {
  const { clips, media } = useVideoEditorStore.getState();
  const clip = clips.find((c) => c.id === clipId);
  const item = media.find((m) => m.id === clip?.mediaId);
  if (!clip || !item || item.missing) throw new Error('The media for this clip is missing.');
  const buffer = await decodeMedia(item);
  if (!buffer) throw new Error('This clip has no sound to edit.');
  const from = Math.max(0, Math.floor(clip.offset * buffer.sampleRate));
  const to = Math.min(buffer.length, Math.ceil((clip.offset + clip.duration * clip.speed) * buffer.sampleRate));
  const wav = encodeWav({
    numberOfChannels: buffer.numberOfChannels,
    sampleRate: buffer.sampleRate,
    length: Math.max(0, to - from),
    getChannelData: (i) => buffer.getChannelData(i).subarray(from, to),
  });
  return { file: new File([wav], `${item.name.replace(/\.[^.]+$/, '')}.wav`, { type: 'audio/wav' }), clip: sourceOf(clip) };
}

/**
 * Puts an edited sound (already imported as `mediaId`) on the clip it was taken from; a video clip's
 * sound moves to its own audio track. If that clip is gone or was cut since, or there was none, the
 * sound is added on a free track. Returns where it went.
 */
export function placeEditedSound(mediaId: string, from: ClipSource | null): 'clip' | 'track' {
  const store = useVideoEditorStore.getState;
  const item = store().media.find((m) => m.id === mediaId);
  let clip = from && store().clips.find((c) => c.id === from.clipId);
  const same = clip && from && clip.mediaId === from.mediaId && clip.offset === from.offset && clip.duration === from.duration && clip.speed === from.speed;
  if (!clip || !same || !item) {
    store().addMediaClip(mediaId, { start: clip?.start ?? 0, freeTrack: true });
    return 'track';
  }
  if (clip.kind === 'video') {
    store().detachAudio(clip.id);
    clip = store().clips.find((c) => c.id === store().selectedId)!;
  }
  store().replaceClipMedia(clip.id, mediaId, 0);
  const plays = item.duration / clip.speed;
  // A shorter sound ends the clip sooner; a longer one is cut at the clip's end and can be dragged out.
  if (plays < clip.duration - 0.05) store().trimClip(clip.id, 'end', clip.start + plays);
  return 'clip';
}
