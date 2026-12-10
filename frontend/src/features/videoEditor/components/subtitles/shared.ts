import { clipEnd, type Clip } from '../../model';
import { useVideoEditorStore, type SubtitleLine } from '../../store';

/** Asks the editor page to show the Subtitles panel (from the clip properties or the export, for example). */
export const OPEN_SUBTITLES = 've-open-subtitles';
export type SubtitlesTab = 'lines' | 'style' | 'tools';
let requestedTab: SubtitlesTab | undefined;
/** Shows the Subtitles panel, on one of its tabs. */
export function openSubtitles(tab?: SubtitlesTab) {
  requestedTab = tab;
  window.dispatchEvent(new Event(OPEN_SUBTITLES));
}
/** The tab last asked for (once): read by the panel when it opens or hears the event. */
export function takeRequestedTab(): SubtitlesTab | undefined {
  const tab = requestedTab;
  requestedTab = undefined;
  return tab;
}

/** A subtitles track's lines back as timeline lines, with word timings and each line's own style. */
export function linesOf(trackId: string): SubtitleLine[] {
  return useVideoEditorStore.getState().clips
    .filter((c) => c.trackId === trackId && c.text?.trim())
    .map((c) => ({
      start: c.start,
      end: clipEnd(c),
      text: c.text!,
      style: c.style,
      language: c.language,
      original: c.original,
      keyWord: c.keyWord,
      words: c.words?.map((w) => ({ word: w.text, start: c.start + w.t, end: c.start + w.e })),
    }));
}

const vttTime = (s: number) => {
  const ms = Math.round(Math.max(0, s) * 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}.${pad(ms % 1000, 3)}`;
};

const spoken = (clips: Clip[]) => clips.filter((c) => c.text?.trim()).sort((a, b) => a.start - b.start);

/** The lines as a WebVTT file. */
export const toVtt = (clips: Clip[]) =>
  `WEBVTT\n\n${spoken(clips).map((c) => `${vttTime(c.start)} --> ${vttTime(clipEnd(c))}\n${c.text!.trim()}\n`).join('\n')}`;

/** The lines as plain text, one per row. */
export const toTxt = (clips: Clip[]) => `${spoken(clips).map((c) => c.text!.trim()).join('\n')}\n`;

/** Characters a second above which a line is hard to read in time. */
export const MAX_CPS = 17;

/** "1:23.4", "01:23.40", "83.4" or "1:02:03" → seconds (null when it isn't a time). */
export function parseTime(input: string): number | null {
  const parts = input.trim().replace(',', '.').split(':');
  if (parts.length > 3 || parts.some((p) => p === '' || Number.isNaN(Number(p)))) return null;
  return parts.reduce((sum, p) => sum * 60 + Number(p), 0);
}
