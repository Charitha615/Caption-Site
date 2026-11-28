/**
 * Moving work between the video editor and Caption Studio.
 *
 * Editor → Studio: the editor prepares the edited video (and the subtitle text it already has) and
 * leaves it here; the New project page picks it up on its next visit, so nothing is downloaded or
 * picked again. It lives only in memory: a reload drops it, like any file chosen on a page.
 *
 * Studio → Editor: the studio opens `/video-editor?captions=<project uuid>`, and the editor loads
 * that project's video and captions (see videoEditor/fromCaptions.ts).
 */

export interface CaptionHandoff {
  file: File;
  /** The project name to suggest. */
  name: string;
  /** Subtitle text the editor already had, one line each: matched to the speech instead of guessed. */
  script: string;
}

let pending: CaptionHandoff | null = null;

export function handOffToCaptions(handoff: CaptionHandoff): void {
  pending = handoff;
}

/** The prepared video waiting for the New project page, if any. */
export function peekCaptionHandoff(): CaptionHandoff | null {
  return pending;
}

/** Forgets the prepared video once the page has used it. */
export function clearCaptionHandoff(): void {
  pending = null;
}

/** The query parameter the video editor reads to open a caption project. */
export const FROM_CAPTIONS_PARAM = 'captions';

export const videoEditorPathFor = (projectUuid: string) => `/video-editor?${FROM_CAPTIONS_PARAM}=${encodeURIComponent(projectUuid)}`;
