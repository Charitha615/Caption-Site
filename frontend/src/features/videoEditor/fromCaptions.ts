import { keyWordFromMeta } from '../editor/utils/keyword';
import { captionService } from '../../services/captionService';
import { projectService } from '../../services/projectService';
import { deserializeCaptions, deserializeEditorSettings } from '../editor/services/serialization';
import { resolveStyle } from '../editor/utils/captionStyle';
import { textPatchOf } from './subtitleLook';
import { PEAKS_PER_SECOND, computePeaks } from './audio';
import { readMediaFile } from './importMedia';
import type { AspectRatio } from './model';
import { useVideoEditorStore, type SubtitleLine } from './store';

const RATIOS: [AspectRatio, number][] = [['16:9', 16 / 9], ['9:16', 9 / 16], ['1:1', 1], ['4:5', 4 / 5]];

/** The editor frame closest to the video's shape. */
export function aspectFor(width?: number, height?: number): AspectRatio {
  if (!width || !height) return '16:9';
  const ratio = width / height;
  return RATIOS.reduce((best, cur) => (Math.abs(Math.log(cur[1] / ratio)) < Math.abs(Math.log(best[1] / ratio)) ? cur : best))[0];
}

export interface FromCaptionsProgress {
  phase: 'loading' | 'downloading';
  /** 0 … 1 while downloading, when the size is known. */
  fraction: number | null;
}

export interface CaptionProjectForEditor {
  name: string;
  file: File;
  width?: number;
  height?: number;
  lines: SubtitleLine[];
}

/** Downloads a Caption Studio project's source video and captions. Changes nothing in the editor. */
export async function fetchCaptionProject(
  uuid: string,
  onProgress: (p: FromCaptionsProgress) => void,
  signal?: AbortSignal,
): Promise<CaptionProjectForEditor> {
  onProgress({ phase: 'loading', fraction: null });
  const [project, captionRes] = await Promise.all([projectService.getProject(uuid), captionService.getCaptions(uuid)]);
  if (!project.video_url) throw new Error('This project has no video to open in the editor.');

  onProgress({ phase: 'downloading', fraction: 0 });
  const file = await projectService.downloadSource(uuid, (loaded, total) => onProgress({ phase: 'downloading', fraction: total ? loaded / total : null }), signal);
  // The studio's caption style comes along (each caption's own changes too), so it looks the same here.
  const { style } = deserializeEditorSettings((project.settings ?? {}) as Record<string, unknown>);
  const lines: SubtitleLine[] = deserializeCaptions(captionRes.captions ?? []).map((c) => ({
    start: c.start,
    end: c.end,
    text: c.text,
    words: c.words?.map((w) => ({ word: w.text, start: w.start, end: w.end })),
    style: textPatchOf(resolveStyle(style, c.styleOverride)),
    language: c.language,
    keyWord: keyWordFromMeta(c.meta),
  }));
  return { name: project.name, file, width: project.width ?? undefined, height: project.height ?? undefined, lines };
}

/**
 * Puts a downloaded caption project into the (empty) editor: its video on the main track and its
 * captions, with word timings and the studio's caption style, on a subtitles track.
 */
export async function placeCaptionProject(data: CaptionProjectForEditor): Promise<void> {
  const item = await readMediaFile(data.file);
  const s = useVideoEditorStore.getState();
  s.setName(data.name);
  s.setAspect(aspectFor(item.width ?? data.width, item.height ?? data.height));
  s.addMedia(item);
  s.addMediaClip(item.id, { start: 0 });
  void computePeaks(data.file).then((peaks) => peaks && useVideoEditorStore.getState().setMediaPeaks(item.id, peaks, PEAKS_PER_SECOND));
  if (data.lines.length) s.setSubtitles(data.lines);
  // Opening is not an edit: nothing to undo back to.
  useVideoEditorStore.setState({ past: [], future: [], selectedId: null, selectedIds: [], playhead: 0 });
}
