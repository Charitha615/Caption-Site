import { memo, useEffect, useState } from 'react';
import { AudioLines,
  AlertCircle,
  Check,
  ChevronLeft,
  CloudOff,
  Download,
  Eye,
  Clapperboard,
  Bug,
  EyeOff,
  Keyboard,
  Loader2,
  PanelRight,
  Redo2,
  Save,
  Undo2,
} from 'lucide-react';
import { useCaptionStore } from '../../../../stores/editor/captionStore';
import { useEditorProjectStore } from '../../../../stores/editor/editorProjectStore';
import { useUIStore } from '../../../../stores/editor/uiStore';
import { useToastStore } from '../../../../stores/toastStore';
import { flush } from '../../services/autosave';
import { useLeaveEditor } from '../../hooks/useLeaveEditor';
import { renameProject } from '../../services/session';
import { tip } from '../../shortcuts';
import { useNavigate } from 'react-router-dom';
import { videoEditorPathFor } from '../../../handoff/captionHandoff';
import { audioEditorPathFor } from '../../../handoff/audioHandoff';
import { useAuthStore } from '../../../../stores/authStore';
import { ReportIssueDialog } from '../../../support/ReportIssueDialog';
import { IconButton } from '../controls';

function relativeTime(ts: number) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min ago` : new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export const SaveIndicator = memo(function SaveIndicator() {
  const status = useEditorProjectStore((s) => s.saveStatus);
  const lastSavedAt = useEditorProjectStore((s) => s.lastSavedAt);
  const error = useEditorProjectStore((s) => s.saveError);
  const [, force] = useState(0);
  useEffect(() => {
    const id = setInterval(() => force((n) => n + 1), 15000);
    return () => clearInterval(id);
  }, []);

  const map = {
    saved: { Icon: Check, text: 'Saved', tipText: lastSavedAt ? `All changes saved ${relativeTime(lastSavedAt)}` : 'All changes saved' },
    saving: { Icon: Loader2, text: 'Saving…', tipText: 'Saving your changes' },
    unsaved: { Icon: null, text: 'Unsaved changes', tipText: 'Saves automatically in a moment' },
    failed: { Icon: AlertCircle, text: 'Save failed', tipText: `${error ?? 'Could not reach the server'} — click to retry` },
    offline: { Icon: CloudOff, text: 'Demo · not saved', tipText: 'Demo mode: nothing is saved to the server' },
  } as const;
  const { Icon, text, tipText } = map[status];

  return (
    <button
      type="button"
      className={`ed-save-pill is-${status}`}
      onClick={() => status === 'failed' && void flush()}
      data-tip={tipText}
      aria-live="polite"
    >
      {Icon ? <Icon size={12} className={status === 'saving' ? 'ed-spin' : ''} /> : <span className="ed-dot" />}
      {text}
    </button>
  );
});

export function ProjectTitle() {
  const name = useEditorProjectStore((s) => s.projectName);
  const [draft, setDraft] = useState<string | null>(null);
  const { addToast } = useToastStore();
  const commit = async () => {
    if (draft === null) return;
    const value = draft;
    setDraft(null);
    const ok = await renameProject(value);
    if (!ok && value.trim() && value.trim() !== name) addToast({ type: 'error', message: 'Could not rename the project.' });
  };
  return (
    <input
      className="ed-title-input"
      value={draft ?? name}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setDraft(null);
          (e.target as HTMLInputElement).blur();
        }
      }}
      aria-label="Project name"
      data-native-undo
      maxLength={255}
    />
  );
}

export function UndoRedoButtons() {
  const past = useCaptionStore((s) => s.past);
  const future = useCaptionStore((s) => s.future);
  const undoLabel = past.length ? `Undo ${past[past.length - 1].label.toLowerCase()}` : 'Nothing to undo';
  const redoLabel = future.length ? `Redo ${future[future.length - 1].label.toLowerCase()}` : 'Nothing to redo';
  return (
    <>
      <IconButton tip={tip(undoLabel, 'undo')} disabled={!past.length} onClick={() => useCaptionStore.getState().undo()}>
        <Undo2 size={16} />
      </IconButton>
      <IconButton tip={tip(redoLabel, 'redo')} disabled={!future.length} onClick={() => useCaptionStore.getState().redo()}>
        <Redo2 size={16} />
      </IconButton>
    </>
  );
}

/** "Report a problem": a screenshot or short recording of what went wrong, sent to the team. */
export function ReportProblemButton() {
  const [open, setOpen] = useState(false);
  const uuid = useEditorProjectStore((s) => s.projectUuid);
  return (
    <>
      <IconButton tip="Report a problem" onClick={() => setOpen(true)}>
        <Bug size={16} />
      </IconButton>
      <ReportIssueDialog isOpen={open} onClose={() => setOpen(false)} source="caption-studio" projectUuid={uuid} className="ed-dialog" />
    </>
  );
}

/** Saves the captions, then opens this project in another editor. */
function useOpenElsewhere() {
  const navigate = useNavigate();
  const uuid = useEditorProjectStore((s) => s.projectUuid);
  const hasVideo = useEditorProjectStore((s) => s.hasServerVideo);
  const isDemo = useEditorProjectStore((s) => s.isDemo);
  const { addToast } = useToastStore();
  const [busy, setBusy] = useState(false);
  const go = async (path: string) => {
    setBusy(true);
    try {
      await flush();
    } catch {
      addToast({ type: 'warning', message: 'Some caption changes are not saved yet. They will save when you come back.' });
    } finally {
      setBusy(false);
    }
    navigate(path);
  };
  return { uuid: !isDemo && hasVideo ? uuid : null, busy, go };
}

/** Opens this project's video and captions in the video editor (cuts, music, effects). */
export function EditVideoButton({ compact = false }: { compact?: boolean }) {
  const { uuid, busy, go } = useOpenElsewhere();
  if (!uuid) return null;
  return (
    <button type="button" className="ed-btn is-ghost" disabled={busy} onClick={() => void go(videoEditorPathFor(uuid))} aria-label="Edit video" data-tip="Open this video in the video editor: cut, add music, effects and more">
      {busy ? <Loader2 size={15} className="ed-spin" /> : <Clapperboard size={15} />}
      {!compact && <span className="ed-hide-sm">Edit video</span>}
    </button>
  );
}

/** Opens this project's sound in the Audio Editor; it saves back here and the captions stay. */
export function EditSoundButton({ compact = false }: { compact?: boolean }) {
  const { uuid, busy, go } = useOpenElsewhere();
  const available = useAuthStore((s) => s.user?.audio_tools?.available || s.user?.audio_tools?.released);
  if (!uuid || !available) return null;
  return (
    <button type="button" className="ed-btn is-ghost" disabled={busy} onClick={() => void go(audioEditorPathFor(uuid))} aria-label="Edit sound" data-tip="Clean the voice, add music and more in the Audio Editor. Your captions stay as they are.">
      {busy ? <Loader2 size={15} className="ed-spin" /> : <AudioLines size={15} />}
      {!compact && <span className="ed-hide-sm">Edit sound</span>}
    </button>
  );
}

export const EditorToolbar = memo(function EditorToolbar({ showInspectorToggle }: { showInspectorToggle: boolean }) {
  const leave = useLeaveEditor();
  const isPreview = useUIStore((s) => s.isPreviewMode);
  const inspectorOpen = useUIStore((s) => s.isInspectorOpen);
  const saveStatus = useEditorProjectStore((s) => s.saveStatus);
  const isDemo = useEditorProjectStore((s) => s.isDemo);
  const ui = useUIStore.getState;

  return (
    <header className="ed-toolbar">
      <div className="ed-toolbar-group">
        <IconButton tip="Back to project" onClick={() => void leave()}>
          <ChevronLeft size={18} />
        </IconButton>
        <div className="ed-brand" aria-hidden>S</div>
        <div className="ed-title">
          <ProjectTitle />
          <SaveIndicator />
        </div>
      </div>

      <div className="ed-toolbar-group">
        <UndoRedoButtons />
        <span className="ed-toolbar-divider" />
        <button
          type="button"
          className="ed-btn is-ghost"
          disabled={isDemo || saveStatus === 'saving'}
          onClick={() => void flush()}
          data-tip={tip('Save now', 'save')}
        >
          <Save size={15} />
          <span className="ed-hide-sm">Save</span>
        </button>
        <IconButton tip={isPreview ? 'Exit preview  ·  Esc' : 'Preview (hide panels)'} active={isPreview} onClick={() => ui().setPreviewMode(!isPreview)}>
          {isPreview ? <EyeOff size={16} /> : <Eye size={16} />}
        </IconButton>
        <IconButton tip={tip('Keyboard shortcuts', 'help')} onClick={() => ui().setShortcutsOpen(true)}>
          <Keyboard size={16} />
        </IconButton>
        <ReportProblemButton />
        {showInspectorToggle && !isPreview && (
          <IconButton tip="Properties panel" active={inspectorOpen} onClick={() => ui().setInspectorOpen(!inspectorOpen)}>
            <PanelRight size={16} />
          </IconButton>
        )}
        <EditVideoButton />
        <EditSoundButton />
        <button type="button" className="ed-btn is-accent" onClick={() => ui().setExportOpen(true)}>
          <Download size={15} />
          Export
        </button>
      </div>
    </header>
  );
});
