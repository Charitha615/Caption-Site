export const VIDEO_EDITOR_PATH = '/video-editor';

/** `?open=<uuid>` opens a video project saved to the account (from the dashboard or the projects page). */
export const OPEN_VIDEO_PROJECT_PARAM = 'open';

/** Link that opens a saved video project in the editor. */
export const videoProjectLink = (uuid: string) => `${VIDEO_EDITOR_PATH}?${OPEN_VIDEO_PROJECT_PARAM}=${encodeURIComponent(uuid)}`;
