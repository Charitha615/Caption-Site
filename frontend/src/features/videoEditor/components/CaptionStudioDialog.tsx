import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Captions, Check, X } from 'lucide-react';
import { usePlan } from '../../../hooks/usePlan';
import { handOffToCaptions } from '../../handoff/captionHandoff';
import type { ExportQuality } from '../exporter';
import { formatTime } from '../model';
import { totalDuration, useVideoEditorStore } from '../store';
import { contentClips, subtitleScript, untouchedSource, videoForCaptions } from '../toCaptions';

/** Asks the editor to open this dialog (from the Subtitles panel, for example). */
export const OPEN_CAPTION_STUDIO = 've-open-caption-studio';

type Phase = { kind: 'setup' } | { kind: 'running'; progress: number } | { kind: 'error'; message: string };

const STUDIO_EXTRAS = ['Word-by-word animations and karaoke', 'Premium caption styles and templates', 'Line-by-line timing and style on every caption', 'SRT, VTT and a high-quality MP4 export'];

/**
 * Sends the edited video to Caption Studio: it becomes a new caption project, with the subtitle text
 * the editor already has used as the script. The editor's video stays as it is.
 */
export function CaptionStudioDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const plan = usePlan();
  const name = useVideoEditorStore((s) => s.name);
  const aspect = useVideoEditorStore((s) => s.aspect);
  const tracks = useVideoEditorStore((s) => s.tracks);
  const clips = useVideoEditorStore((s) => s.clips);
  const media = useVideoEditorStore((s) => s.media);
  const scene = useMemo(() => ({ name, aspect, tracks, clips, media }), [name, aspect, tracks, clips, media]);
  const total = totalDuration(contentClips(scene));
  const direct = useMemo(() => untouchedSource(scene) !== null, [scene]);
  const lines = useMemo(() => subtitleScript(scene).split('\n').filter(Boolean).length, [scene]);
  const [phase, setPhase] = useState<Phase>({ kind: 'setup' });
  const abortRef = useRef<AbortController | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const quality = Math.min(1080, plan.known ? plan.features.max_export_height : 720) as ExportQuality;

  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => dialogRef.current?.focus(), []);

  const start = async () => {
    const s = useVideoEditorStore.getState();
    s.setPlaying(false);
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase({ kind: 'running', progress: 0 });
    let shown = -1;
    try {
      const current = { name: s.name, aspect: s.aspect, tracks: s.tracks, clips: s.clips, media: s.media };
      const file = await videoForCaptions({
        scene: current,
        quality,
        signal: controller.signal,
        onProgress: (done) => {
          const pct = Math.floor(done * 100);
          if (pct !== shown) {
            shown = pct;
            setPhase({ kind: 'running', progress: done });
          }
        },
      });
      handOffToCaptions({ file, name: s.name, script: subtitleScript(current) });
      navigate('/projects/create');
    } catch (err) {
      if ((err instanceof DOMException && err.name === 'AbortError') || controller.signal.aborted) setPhase({ kind: 'setup' });
      else setPhase({ kind: 'error', message: err instanceof Error ? err.message : 'The video could not be prepared.' });
    } finally {
      abortRef.current = null;
    }
  };

  const running = phase.kind === 'running';
  const close = () => {
    abortRef.current?.abort();
    onClose();
  };

  return (
    <div className="ve-modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && !running && close()}>
      <div
        ref={dialogRef}
        className="ve-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ve-studio-title"
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !running) close();
          e.stopPropagation();
        }}
      >
        <div className="ve-modal-head">
          <h2 id="ve-studio-title">Advanced captions in Caption Studio</h2>
          <button type="button" className="ve-icon-btn" onClick={close} aria-label="Close" disabled={running}><X size={16} /></button>
        </div>

        {phase.kind === 'running' ? (
          <>
            <div className="ve-progress" role="progressbar" aria-label="Preparing the video" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(phase.progress * 100)}>
              <span style={{ width: `${Math.max(3, phase.progress * 100)}%` }} />
            </div>
            <p className="ve-progress-text">
              <strong>{Math.round(phase.progress * 100)}%</strong>
              {direct ? ' · Getting your video ready…' : ` · ${formatTime(phase.progress * total, false)} of ${formatTime(total, false)}`}
            </p>
            {!direct && <p className="ve-panel-hint">Keep this tab in front while your edit is recorded.</p>}
            <div className="ve-modal-actions">
              <button type="button" className="ve-secondary-btn" onClick={() => abortRef.current?.abort()}>Stop</button>
            </div>
          </>
        ) : (
          <>
            <p className="ve-panel-hint">Your edited video opens as a new caption project. Captions are made from its speech, then you can style them in the studio.</p>
            <ul className="ve-studio-list">
              {STUDIO_EXTRAS.map((t) => <li key={t}><Check size={14} aria-hidden="true" /> {t}</li>)}
            </ul>
            <dl className="ve-export-facts">
              <div><dt>Video</dt><dd>{name || 'Untitled'}</dd></div>
              <div><dt>Length</dt><dd>{formatTime(total)}</dd></div>
              <div><dt>Your subtitles</dt><dd>{lines ? `${lines} lines, used as the script` : 'None yet'}</dd></div>
            </dl>
            <p className="ve-panel-hint">
              {direct
                ? 'The timeline is your original video, so it is sent as it is. No waiting.'
                : `Your edit is recorded first, as it plays (about ${formatTime(total, false)}, at ${quality}p). The editor’s subtitles are left out, because the studio makes its own.`}
              {' '}Uses caption minutes like any new project. This video stays open here.
            </p>
            {phase.kind === 'error' && <p className="ve-modal-error" role="alert"><AlertTriangle size={16} aria-hidden="true" /> {phase.message}</p>}
            <div className="ve-modal-actions">
              <button type="button" className="ve-secondary-btn" onClick={close}>Cancel</button>
              <button type="button" className="ve-export" onClick={() => void start()} disabled={total === 0}>
                <Captions size={16} aria-hidden="true" /> Continue <ArrowRight size={14} aria-hidden="true" />
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
