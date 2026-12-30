import { Loader2 } from 'lucide-react';
import { useToastStore } from '../../../stores/toastStore';
import { aiErrorMessage } from '../ai/aiService';
import { clipEnd } from '../model';
import { useVideoEditorStore } from '../store';
import { awayAction, trackTask, useTaskState } from '../tasks';

/** Helpers shared by the AI tools. */

/** What each job is called while it runs (the app shows it outside the editor too). */
export const TASK_LABELS: Record<string, string> = {
  dialogue: 'Making a conversation voice-over',
  voice: 'Making a voice-over',
  find: 'Finding pauses',
  clean: 'Removing noise',
  script: 'Writing a script',
  titles: 'Suggesting titles',
  shorts: 'Finding Shorts',
  openShort: 'Making a Short',
  exportShorts: 'Exporting Shorts',
  reframe: 'Reframing',
  autoStyle: 'Styling the subtitles',
};

/**
 * Runs one job at a time and shows its error as a toast. The job and its "busy" state live in the
 * task store under `scope`, so it carries on when the panel or the editor page is closed.
 */
export function useTask(scope: string) {
  const [busy, setBusy] = useTaskState<string | null>(`${scope}.busy`, null);
  const run = async (name: string, fn: () => Promise<void>) => {
    setBusy(name);
    try {
      await trackTask(TASK_LABELS[name] ?? 'AI tool', fn);
    } catch (err) {
      useToastStore.getState().addToast({ type: 'error', message: await aiErrorMessage(err), action: awayAction() });
    } finally {
      setBusy(null);
    }
  };
  return { busy, run };
}

export const Spin = ({ on, icon }: { on: boolean; icon: React.ReactNode }) => (on ? <Loader2 size={14} className="ve-spin" aria-hidden="true" /> : <>{icon}</>);

/** Everything said in the visible subtitles, for titles and highlights. */
export function useTranscript() {
  const tracks = useVideoEditorStore((s) => s.tracks);
  const clips = useVideoEditorStore((s) => s.clips);
  const track = tracks.find((t) => t.subtitles && !t.hidden) ?? tracks.find((t) => t.subtitles);
  return track
    ? clips.filter((c) => c.trackId === track.id && c.text?.trim()).sort((a, b) => a.start - b.start).map((c) => ({ start: c.start, end: clipEnd(c), text: c.text!.trim() }))
    : [];
}

/** The subtitle track the tools read: the first visible one, else any. */
export function useSubtitleTrackId(): string | null {
  return useVideoEditorStore((s) => (s.tracks.find((t) => t.subtitles && !t.hidden) ?? s.tracks.find((t) => t.subtitles))?.id ?? null);
}
