import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, RefreshCw, SearchCheck, Trash2, X } from 'lucide-react';
import { Modal } from '../../../../components/Modal/Modal';
import { useCaptionStore } from '../../../../stores/editor/captionStore';
import { useEditorProjectStore } from '../../../../stores/editor/editorProjectStore';
import { useVideoStore } from '../../../../stores/editor/videoStore';
import { useToastStore } from '../../../../stores/toastStore';
import { captionService } from '../../../../services/captionService';
import { aiErrorMessage, type SpeechLanguage } from '../../../videoEditor/ai/aiService';
import { formatTime } from '../../../videoEditor/model';
import { sortCaptions } from '../../model/captionOps';
import type { CaptionSegment } from '../../model/types';
import { flush } from '../../services/autosave';
import { captionGaps, fillMissingCaptions, type FillProgress } from '../../services/fillMissingCaptions';
import { REMOVE_LIMIT_ACTION, dailyMinutesProblem, isDailyLimitError, stoppedByDailyLimit } from '../../../videoEditor/ai/dailyMinutes';

const LANGUAGES: { value: SpeechLanguage; label: string }[] = [
  { value: 'si', label: 'Sinhala (සිංහල)' },
  { value: 'mixed', label: 'Sinhala with English words' },
  { value: 'en', label: 'English' },
  { value: 'auto', label: 'Detect automatically' },
];

/** The language most captions are in, as the spoken language to listen for. */
function usualLanguage(captions: CaptionSegment[]): SpeechLanguage {
  const counts = { si: 0, en: 0, mixed: 0 };
  captions.forEach((c) => counts[c.language]++);
  const top = (Object.keys(counts) as Array<keyof typeof counts>).sort((a, b) => counts[b] - counts[a])[0]!;
  return counts[top] > 0 ? top : 'si';
}

const rangesLabel = (ranges: Array<{ start: number; end: number }>) =>
  ranges.map((r) => `${formatTime(r.start, false)}–${formatTime(r.end, false)}`).join(', ');

/**
 * "Regenerate captions": fill in only the captions that are missing (keeps every caption and edit),
 * or write every caption again on the server, as when the video was uploaded.
 */
export function RegenerateCaptionsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const captions = useCaptionStore((s) => s.captions);
  const duration = useVideoStore((s) => s.duration);
  const videoUrl = useVideoStore((s) => s.videoUrl);
  const uuid = useEditorProjectStore((s) => s.projectUuid);
  const hasServerVideo = useEditorProjectStore((s) => s.hasServerVideo);
  const addToast = useToastStore((s) => s.addToast);
  const [language, setLanguage] = useState<SpeechLanguage>(() => usualLanguage(useCaptionStore.getState().captions));
  const [progress, setProgress] = useState<FillProgress | null>(null);
  const [starting, setStarting] = useState(false);
  /** Why captioning can't run now (today's free minutes), in plain words; shown in the dialog. */
  const [limitProblem, setLimitProblem] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const gaps = useMemo(() => (open ? captionGaps(captions, duration) : []), [open, captions, duration]);
  const gapSeconds = gaps.reduce((sum, g) => sum + g.end - g.start, 0);
  const busy = progress !== null || starting;

  /** Today's free caption minutes on a free Google key: false (and explains) when they don't cover the run. */
  const minutesLeftFor = async (seconds: number | null) => {
    setLimitProblem(null);
    setStarting(true);
    const problem = await dailyMinutesProblem(seconds);
    setStarting(false);
    setLimitProblem(problem);
    return problem === null;
  };

  const fill = async () => {
    if (!videoUrl) return;
    // How much of the gaps is speech isn't known yet: only whether any minutes are left.
    if (!(await minutesLeftFor(null))) return;
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const before = useCaptionStore.getState().captions;
      const { added, missing, error } = await fillMissingCaptions({ videoUrl, duration, captions: before, language, onProgress: setProgress, signal: controller.signal });
      if (controller.signal.aborted) return;
      if (added.length > 0) {
        useCaptionStore.getState().commit('Fill missing captions', (d) => ({ captions: sortCaptions([...d.captions, ...added]) }), { select: added[0]!.id });
      }
      if (missing.length > 0 && isDailyLimitError(error)) {
        addToast({ type: 'warning', title: 'Free caption minutes used up', message: stoppedByDailyLimit(added.length, 'captions', 'choose Regenerate → “Fill in missing captions”'), action: REMOVE_LIMIT_ACTION, duration: 15000 });
      } else if (missing.length > 0) {
        const why = error ? ` (${await aiErrorMessage(error)})` : '';
        addToast({ type: added.length ? 'warning' : 'error', message: `Could not caption ${rangesLabel(missing)}${why}. ${added.length ? `${added.length} captions were added. ` : ''}Try again in a moment.` });
      } else if (added.length === 0) {
        addToast({ type: 'info', message: 'No speech was found where captions are missing. Your captions are complete.' });
      } else {
        addToast({ type: 'success', message: `${added.length} missing ${added.length === 1 ? 'caption' : 'captions'} added. Your other captions are unchanged. Undo with Ctrl+Z.` });
      }
      onClose();
    } catch (err) {
      if (!controller.signal.aborted) addToast({ type: 'error', message: err instanceof Error && !('isAxiosError' in err) ? err.message : await aiErrorMessage(err) });
    } finally {
      abortRef.current = null;
      setProgress(null);
    }
  };

  const regenerateAll = async () => {
    if (!uuid) return;
    if (!(await minutesLeftFor(duration))) return;
    setStarting(true);
    try {
      // Save what is open first, so nothing saved later overwrites the new captions.
      await flush();
      await captionService.generateCaptions(uuid, language);
      addToast({ type: 'info', title: 'Generating captions', message: 'This usually takes a minute or two. The editor opens again when they are ready.' });
      navigate(`/projects/${uuid}`);
    } catch {
      /* the API client shows why (minutes, already running, …) */
      setStarting(false);
    }
  };

  return (
    <Modal isOpen={open} onClose={() => { if (busy) return; setLimitProblem(null); onClose(); }} dismissible={!busy} title="Generate captions again" size="sm" className="ed-dialog">
      <div className="ed-regen">
        {progress ? (
          <div className="ed-regen-progress" role="status">
            <div className="ed-progress" role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
              <div style={{ width: `${progress.phase === 'transcribing' ? Math.max(3, (progress.done / progress.total) * 100) : 3}%` }} />
            </div>
            <p className="ed-help" aria-live="polite">
              {progress.phase === 'loading'
                ? 'Reading the video’s sound…'
                : progress.phase === 'mixing'
                  ? 'Finding the parts without captions…'
                  : `Listening… part ${Math.min(progress.done + 1, progress.total)} of ${progress.total}`}
            </p>
            <button type="button" className="ed-btn" onClick={() => abortRef.current?.abort()}>
              <X size={14} aria-hidden="true" /> Cancel
            </button>
          </div>
        ) : (
          <>
            {limitProblem && (
              <div className="ed-notice ed-regen-limit" role="alert">
                <p><strong>Not enough free caption minutes today.</strong> {limitProblem}</p>
                <button
                  type="button"
                  className="ed-btn is-sm"
                  onClick={() => void flush().catch(() => undefined).finally(() => navigate(REMOVE_LIMIT_ACTION.href))}
                >
                  {REMOVE_LIMIT_ACTION.label}
                </button>
              </div>
            )}
            <label className="ed-regen-field">
              <span className="ed-field-label">Spoken language</span>
              <select className="ed-input" value={language} disabled={busy} onChange={(e) => setLanguage(e.target.value as SpeechLanguage)}>
                {LANGUAGES.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
              </select>
            </label>
            <button type="button" className="ed-regen-option" disabled={busy || !videoUrl || gaps.length === 0} onClick={() => void fill()}>
              <SearchCheck size={18} aria-hidden="true" />
              <span>
                <strong>Fill in missing captions</strong>
                <small>
                  {!videoUrl
                    ? 'The video is not loaded in the editor.'
                    : gaps.length === 0
                      ? 'Every part of the video already has captions.'
                      : `Keeps your captions and edits. Listens only to the ${gaps.length} ${gaps.length === 1 ? 'gap' : 'gaps'} without captions (${formatTime(gapSeconds, false)} in all); silent gaps are skipped and cost nothing.`}
                </small>
              </span>
            </button>
            <button type="button" className="ed-regen-option is-danger" disabled={busy || !uuid || !hasServerVideo} onClick={() => void regenerateAll()}>
              {starting ? <Loader2 size={18} className="ed-spin" aria-hidden="true" /> : <RefreshCw size={18} aria-hidden="true" />}
              <span>
                <strong>Regenerate everything</strong>
                <small>Writes every caption again, as when the video was uploaded, and replaces all {captions.length} captions with your edits to them. Your style stays. Uses caption minutes for the whole video.</small>
              </span>
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}

/** "Delete all captions", undoable. */
export function DeleteAllCaptionsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const count = useCaptionStore((s) => s.captions.length);
  return (
    <Modal isOpen={open} onClose={onClose} title="Delete all captions?" size="sm" className="ed-dialog">
      <div className="ed-regen">
        <p className="ed-help">Deletes all {count} captions. Your style stays, and you can then add, import or generate new ones. Undo with Ctrl+Z.</p>
        <div className="ed-regen-actions">
          <button type="button" className="ed-btn is-ghost" onClick={onClose}>Keep them</button>
          <button
            type="button"
            className="ed-btn is-danger"
            onClick={() => {
              useCaptionStore.getState().commit('Delete all captions', () => ({ captions: [] }), { select: null });
              onClose();
            }}
          >
            <Trash2 size={14} aria-hidden="true" /> Delete all
          </button>
        </div>
      </div>
    </Modal>
  );
}
