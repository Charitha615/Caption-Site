/**
 * Moving sound between the Audio Editor and the other two editors.
 *
 * Video editor → Audio Editor: a clip's sound is left here as a file, with the clip it came from, and
 * comes back to that clip. Audio Editor → video editor: the result is left here for the open video.
 * Both live only in memory, like captionHandoff: a reload drops them.
 *
 * Caption Studio → Audio Editor needs no file: `?project=<uuid>` works on the project's video on the server.
 */
export const AUDIO_EDITOR_PATH = '/audio-tools/acoustic-cover';

export const AUDIO_PROJECT_PARAM = 'project';

export const audioEditorPathFor = (projectUuid: string) => `${AUDIO_EDITOR_PATH}?${AUDIO_PROJECT_PARAM}=${encodeURIComponent(projectUuid)}`;

/** The clip a sound was taken from. */
export interface ClipSource {
  clipId: string;
  /** What the clip played when it was taken; if that changed, the sound no longer belongs on it. */
  mediaId: string;
  offset: number;
  duration: number;
  speed: number;
}

export interface ClipSound {
  file: File;
  clip: ClipSource;
}

export interface EditedSound {
  file: File;
  /** The clip to put it on; without one it is added to the video. */
  clip: ClipSource | null;
}

let toAudio: ClipSound | null = null;
let toVideo: EditedSound | null = null;

export const handOffToAudio = (sound: ClipSound) => { toAudio = sound; };
export const peekClipSound = () => toAudio;
export const clearClipSound = () => { toAudio = null; };

export const handOffToVideo = (sound: EditedSound) => { toVideo = sound; };
export const peekEditedSound = () => toVideo;
export const clearEditedSound = () => { toVideo = null; };
