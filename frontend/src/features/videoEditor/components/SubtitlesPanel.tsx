import { useEffect, useState } from 'react';
import { ArrowRight, Captions, Download, Languages, Loader2, RefreshCw, RotateCcw, SearchCheck, Trash2, Upload, Wand2, X } from 'lucide-react';
import { Modal } from '../../../components/Modal/Modal';
import { useToastStore } from '../../../stores/toastStore';
import { aiErrorMessage, aiService, type SpeechLanguage, type TextLanguage } from '../ai/aiService';
import { generateSubtitles, toSrt, type MissingRange, type SubtitleProgress } from '../ai/subtitles';
import { linesInGaps, uncoveredRanges } from '../ai/missingSpeech';
import { soundingClips } from '../ai/timelineAudio';
import { REMOVE_LIMIT_ACTION, dailyMinutesProblem, isDailyLimitError, stoppedByDailyLimit } from '../ai/dailyMinutes';
import { clipEnd, formatTime, type Clip } from '../model';
import { downloadBlob, fileBase } from '../sources';
import { usePlan } from '../../../hooks/usePlan';
import { useVideoEditorStore } from '../store';
import { OPEN_CAPTION_STUDIO } from './CaptionStudioDialog';
import { awayAction, trackTask, useTaskState } from '../tasks';
import { SubtitleImportDialog } from './subtitles/SubtitleImportDialog';
import { AutoStyle } from './subtitles/AutoStyle';
import { SubtitleLines } from './subtitles/SubtitleLines';
import { SubtitleStyle } from './subtitles/SubtitleStyle';
import { OPEN_SUBTITLES, linesOf, takeRequestedTab, toTxt, toVtt, type SubtitlesTab } from './subtitles/shared';

export { OPEN_SUBTITLES };

const SPEECH_LANGUAGES: { value: SpeechLanguage; label: string }[] = [
  { value: 'si', label: 'Sinhala (සිංහල)' },
  { value: 'mixed', label: 'Sinhala with English words' },
  { value: 'en', label: 'English' },
  { value: 'auto', label: 'Detect automatically' },
];

const TEXT_LANGUAGES: { value: TextLanguage; label: string }[] = [
  { value: 'si', label: 'Sinhala' },
  { value: 'en', label: 'English' },
  { value: 'ta', label: 'Tamil' },
];

function useToastError() {
  const addToast = useToastStore((s) => s.addToast);
  return async (err: unknown) => addToast({ type: 'error', message: await aiErrorMessage(err), action: awayAction() });
}

/** "0:35–1:08, 2:10–2:41" */
const rangesLabel = (ranges: MissingRange[]) => ranges.map((r) => `${formatTime(r.start, false)}–${formatTime(r.end, false)}`).join(', ');

/** Parts of the timeline to caption: failed parts of the last run, or (`gapsOnly`) every gap between lines. */
interface Fill {
  trackId: string;
  ranges: MissingRange[];
  /** The ranges are gaps between lines: silent ones are skipped, and lines that repeat an existing one are dropped. */
  gapsOnly?: boolean;
}

/** Seconds of sound on the timeline (from the first sounding clip to the end of the last). */
function soundSeconds(): number {
  const { clips, tracks } = useVideoEditorStore.getState();
  const sounding = soundingClips(clips, tracks);
  return sounding.length ? Math.max(...sounding.map(clipEnd)) - Math.min(...sounding.map((c) => c.start)) : 0;
}

/** Where sound plays on the timeline but the track has no lines (gaps of a pause or more). */
function uncaptioned(trackId: string): MissingRange[] {
  const { clips, tracks } = useVideoEditorStore.getState();
  const sounding = soundingClips(clips, tracks);
  if (sounding.length === 0) return [];
  const from = Math.min(...sounding.map((c) => c.start));
  const to = Math.max(...sounding.map(clipEnd));
  return uncoveredRanges(linesOf(trackId), from, to);
}

function AutoSubtitles({ replaceTrackId }: { replaceTrackId?: string }) {
  const hasClips = useVideoEditorStore((s) => s.clips.some((c) => c.kind === 'video' || c.kind === 'audio'));
  const tracks = useVideoEditorStore((s) => s.tracks);
  const lineCount = useVideoEditorStore((s) => (replaceTrackId ? s.clips.filter((c) => c.trackId === replaceTrackId).length : 0));
  const addToast = useToastStore((s) => s.addToast);
  // Kept in the task store, so generating carries on when the panel or the editor page is closed.
  const [language, setLanguage] = useTaskState<SpeechLanguage>('subs.auto.language', 'si');
  const [progress, setProgress] = useTaskState<SubtitleProgress | null>('subs.auto.progress', null);
  /** Stretches left without subtitles by the last run (its parts failed), on the track it made. */
  const [missing, setMissing] = useTaskState<{ trackId: string; ranges: MissingRange[] } | null>('subs.auto.missing', null);
  /** Only Cancel stops a run, not closing the panel or the page. */
  const [controllerNow, setController] = useTaskState<AbortController | null>('subs.auto.controller', null);
  const [asking, setAsking] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  /** Whole timeline, or (`fill`) only some stretches, merged into their track. */
  const run = (fill?: Fill) => trackTask('Generating subtitles', () => generate(fill), { notify: false });

  const generate = async (fill?: Fill) => {
    const s = useVideoEditorStore.getState();
    s.setPlaying(false);
    // A free Google key has a few caption minutes a day: say so plainly before reading any sound.
    // (Gaps: how much of them is speech isn't known yet, so only whether any minutes are left.)
    const needed = fill?.gapsOnly ? null : fill ? fill.ranges.reduce((sum, r) => sum + r.end - r.start, 0) : soundSeconds();
    const problem = await dailyMinutesProblem(needed);
    if (problem) {
      addToast({ type: 'warning', title: 'Not enough free caption minutes today', message: problem, action: REMOVE_LIMIT_ACTION, duration: 15000 });
      return;
    }
    const controller = new AbortController();
    setController(controller);
    try {
      const result = await generateSubtitles(s, language, setProgress, controller.signal, fill?.ranges, { skipSilence: fill?.gapsOnly });
      const { missing: gaps, error } = result;
      // As in Caption Studio, AI captions keep what the AI heard, to check and restore.
      let lines = result.lines.map((l) => ({ ...l, original: { text: l.text, from: 'speech' as const } }));
      if (controller.signal.aborted) return;
      let trackId = fill?.trackId ?? replaceTrackId;
      if (fill) {
        const existing = linesOf(fill.trackId);
        lines = linesInGaps(lines, existing);
        if (lines.length > 0) {
          const style = useVideoEditorStore.getState().clips.find((c) => c.trackId === fill.trackId)?.style;
          trackId = useVideoEditorStore.getState().setSubtitles([...existing, ...lines], { replaceTrackId: fill.trackId, style });
        }
      } else if (lines.length > 0) {
        trackId = useVideoEditorStore.getState().setSubtitles(lines, { replaceTrackId });
      }
      setMissing(gaps.length && trackId ? { trackId, ranges: gaps } : null);

      if (gaps.length && isDailyLimitError(error)) {
        // Ran out of today's free minutes partway: the rest can be captioned after the reset.
        addToast({ type: 'warning', title: 'Free caption minutes used up', message: stoppedByDailyLimit(lines.length, 'lines', 'press “Caption the missing parts”'), action: REMOVE_LIMIT_ACTION, duration: 15000 });
      } else if (gaps.length) {
        const why = error ? ` (${await aiErrorMessage(error)})` : '';
        addToast({
          type: lines.length ? 'warning' : 'error',
          message: `No subtitles yet for ${rangesLabel(gaps)}${why}. ${lines.length ? 'Everything else was added. ' : ''}Use “Caption the missing parts” to try those again.`,
          action: awayAction(),
        });
      } else if (lines.length === 0) {
        addToast({
          type: 'info',
          message: fill?.gapsOnly ? 'No speech was found where lines are missing. The subtitles are complete.' : fill ? 'No speech was found in the missing parts.' : 'No speech was found on the timeline.',
          action: awayAction(),
        });
      } else {
        addToast({ type: 'success', message: fill ? `${lines.length} missing ${lines.length === 1 ? 'line' : 'lines'} added. Your other lines are unchanged.` : `${lines.length} subtitle lines added.`, action: awayAction() });
      }
    } catch (err) {
      if (!controller.signal.aborted) addToast({ type: 'error', message: await aiErrorMessage(err), action: awayAction() });
    } finally {
      setController(null);
      setProgress(null);
    }
  };

  const busy = progress !== null;
  const gaps = missing && tracks.some((t) => t.id === missing.trackId) ? missing : null;
  const languageField = (
    <label className="ve-field">
      <span>Spoken language</span>
      <select className="ve-select" value={language} disabled={busy} onChange={(e) => setLanguage(e.target.value as SpeechLanguage)}>
        {SPEECH_LANGUAGES.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
      </select>
    </label>
  );
  const holes = asking && replaceTrackId ? uncaptioned(replaceTrackId) : [];
  const holeSeconds = holes.reduce((sum, r) => sum + r.end - r.start, 0);

  return (
    <div className="ve-recorder">
      {!replaceTrackId && languageField}
      {busy ? (
        <>
          <div className="ve-progress" role="progressbar" aria-label="Subtitle progress" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
            <span style={{ width: `${progress.phase === 'mixing' ? 3 : Math.max(3, (progress.done / progress.total) * 100)}%` }} />
          </div>
          <p className="ve-panel-hint" aria-live="polite">
            {progress.phase === 'mixing' ? 'Reading the sound…' : `Listening… part ${Math.min(progress.done + 1, progress.total)} of ${progress.total}`}
          </p>
          <button type="button" className="ve-secondary-btn" onClick={() => controllerNow?.abort()}><X size={14} aria-hidden="true" /> Cancel</button>
        </>
      ) : (
        <>
          {gaps && (
            <div className="ve-sub-missing" role="status">
              <p className="ve-panel-hint"><strong>Missing subtitles:</strong> {rangesLabel(gaps.ranges)}</p>
              <button type="button" className="ve-export" onClick={() => void run(gaps)}>
                <RotateCcw size={16} aria-hidden="true" /> Caption the missing parts
              </button>
            </div>
          )}
          {replaceTrackId ? (
            <div className="ve-field-row is-wrap">
              <button type="button" className="ve-secondary-btn" onClick={() => setAsking(true)} disabled={!hasClips} title="Caption the parts without lines, or write every line again">
                <RefreshCw size={14} aria-hidden="true" /> Regenerate…
              </button>
              <button type="button" className="ve-secondary-btn is-danger" onClick={() => setConfirmDelete(true)} disabled={lineCount === 0} title="Delete every line of these subtitles">
                <Trash2 size={14} aria-hidden="true" /> Delete all
              </button>
            </div>
          ) : (
            <button type="button" className={gaps ? 've-secondary-btn' : 've-export'} onClick={() => void run()} disabled={!hasClips}>
              <Captions size={16} aria-hidden="true" /> Generate subtitles
            </button>
          )}
        </>
      )}
      {!replaceTrackId && (
        <p className="ve-panel-hint">
          {hasClips
            ? 'The sound is sent to our server in short parts and written by Google AI, using your API key and caption minutes.'
            : 'Add a video with sound or an audio clip first.'}
        </p>
      )}

      {replaceTrackId && (
        <Modal isOpen={asking} onClose={() => setAsking(false)} title="Generate subtitles again" size="sm">
          <div className="ve-reset-options">
            {languageField}
            <button
              type="button"
              className="ve-reset-option"
              disabled={holes.length === 0}
              onClick={() => {
                setAsking(false);
                void run({ trackId: replaceTrackId, ranges: holes, gapsOnly: true });
              }}
            >
              <SearchCheck size={18} aria-hidden="true" />
              <span>
                <strong>Fill in missing subtitles</strong>
                <small>
                  {holes.length === 0
                    ? 'Every part with sound already has lines.'
                    : `Keeps your lines and edits. Listens only to the ${holes.length} ${holes.length === 1 ? 'gap' : 'gaps'} without lines (${formatTime(holeSeconds, false)} in all); silent gaps are skipped and cost nothing.`}
                </small>
              </span>
            </button>
            <button
              type="button"
              className="ve-reset-option is-danger"
              onClick={() => {
                setAsking(false);
                void run();
              }}
            >
              <RefreshCw size={18} aria-hidden="true" />
              <span>
                <strong>Regenerate everything</strong>
                <small>Writes every line again from the sound and replaces all {lineCount} lines, with your edits. Uses caption minutes for the whole video. Undo with Ctrl+Z.</small>
              </span>
            </button>
            <p className="ve-panel-hint">The sound is sent to our server in short parts and written by Google AI, using your API key and caption minutes.</p>
          </div>
        </Modal>
      )}
      {replaceTrackId && (
        <Modal isOpen={confirmDelete} onClose={() => setConfirmDelete(false)} title="Delete all subtitles?" size="sm">
          <div className="ve-reset-options">
            <p className="ve-panel-hint">Deletes all {lineCount} lines of this subtitles track. You can then generate or import new ones. Undo with Ctrl+Z.</p>
            <div className="ve-modal-actions">
              <button type="button" className="ve-secondary-btn" onClick={() => setConfirmDelete(false)}>Keep them</button>
              <button
                type="button"
                className="ve-export is-danger"
                onClick={() => {
                  setConfirmDelete(false);
                  setMissing(null);
                  useVideoEditorStore.getState().deleteSubtitles(replaceTrackId);
                }}
              >
                <Trash2 size={16} aria-hidden="true" /> Delete all
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

const TASK_LABELS: Record<string, string> = {
  translate: 'Translating subtitles',
  singlish: 'Converting subtitles to Sinhala',
  convert: 'Converting to Sinhala',
};

/**
 * A small "busy while running" wrapper that shows errors as toasts. The job and its busy state live
 * in the task store under `scope`, so it carries on when the panel or the editor page is closed.
 */
function useTask(scope: string) {
  const [busy, setBusy] = useTaskState<string | null>(`${scope}.busy`, null);
  const toastError = useToastError();
  const run = async (name: string, fn: () => Promise<void>) => {
    setBusy(name);
    try {
      await trackTask(TASK_LABELS[name] ?? 'Subtitles', fn);
    } catch (err) {
      await toastError(err);
    } finally {
      setBusy(null);
    }
  };
  return { busy, run };
}

function SinglishConverter() {
  const [input, setInput] = useTaskState('subs.singlish.input', '');
  const [output, setOutput] = useTaskState('subs.singlish.output', '');
  const { busy, run } = useTask('subs.singlish');
  const addTextClip = useVideoEditorStore((s) => s.addTextClip);
  return (
    <div className="ve-recorder">
      <label className="ve-field">
        <span>Type in Singlish</span>
        <textarea rows={2} value={input} placeholder="ada api yamu kandy balanna" onChange={(e) => setInput(e.target.value)} />
      </label>
      <button
        type="button"
        className="ve-secondary-btn"
        disabled={!input.trim() || busy !== null}
        onClick={() => void run('convert', async () => setOutput((await aiService.singlishToSinhala(input.split('\n'))).join('\n')))}
      >
        {busy ? <Loader2 size={14} className="ve-spin" aria-hidden="true" /> : <Languages size={14} aria-hidden="true" />} Convert to Sinhala
      </button>
      {output && (
        <>
          <label className="ve-field">
            <span>Sinhala</span>
            <textarea rows={2} value={output} onChange={(e) => setOutput(e.target.value)} />
          </label>
          <button type="button" className="ve-secondary-btn" onClick={() => addTextClip(output)}>Add as text at the playhead</button>
        </>
      )}
    </div>
  );
}


const TABS: { id: SubtitlesTab; label: string }[] = [
  { id: 'lines', label: 'Lines' },
  { id: 'style', label: 'Style' },
  { id: 'tools', label: 'Language & files' },
];

/** Translate, Singlish → Sinhala and the subtitle files, for the shown track. */
function SubtitleTools({ trackId, lines }: { trackId: string; lines: Clip[] }) {
  const name = useVideoEditorStore((s) => s.name);
  const { setSubtitles } = useVideoEditorStore.getState();
  const { busy, run } = useTask('subs.panel');
  const [to, setTo] = useTaskState<TextLanguage>('subs.panel.to', 'en');
  const addToast = useToastStore((s) => s.addToast);
  const plan = usePlan();
  const translateLocked = plan.known && !plan.features.editor_ai;
  const first = lines[0]?.style;

  const translate = () => run('translate', async () => {
    const texts = await aiService.translate(lines.map((c) => c.text ?? ''), to);
    const label = TEXT_LANGUAGES.find((l) => l.value === to)!.label;
    setSubtitles(
      lines.map((c, i) => ({ start: c.start, end: clipEnd(c), text: texts[i] ?? '', style: c.style })),
      { name: `Subtitles (${label})`, style: first },
    );
    addToast({ type: 'success', message: `Translated to ${label} on a new subtitles track, in the same style.` });
  });

  const singlish = () => run('singlish', async () => {
    const texts = await aiService.singlishToSinhala(lines.map((c) => c.text ?? ''));
    setSubtitles(lines.map((c, i) => ({ start: c.start, end: clipEnd(c), text: texts[i] ?? c.text ?? '', style: c.style })), { replaceTrackId: trackId, style: first });
  });

  const download = (text: string, type: string, ext: string) => downloadBlob(new Blob([text], { type }), `${fileBase(name)}.${ext}`);

  return (
    <>
      <h2 className="ve-panel-title">Translate</h2>
      <div className="ve-field-row">
        <select className="ve-select" value={to} onChange={(e) => setTo(e.target.value as TextLanguage)} aria-label="Translate to">
          {TEXT_LANGUAGES.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
        </select>
        <button type="button" className="ve-secondary-btn" disabled={busy !== null || lines.length === 0 || translateLocked} title={translateLocked ? 'Translation is part of Pro' : 'Makes a translated copy on a new subtitles track'} onClick={() => void translate()}>
          {busy === 'translate' ? <Loader2 size={14} className="ve-spin" aria-hidden="true" /> : <Languages size={14} aria-hidden="true" />} Translate
          {translateLocked && <span className="ve-pro-badge">Pro</span>}
        </button>
      </div>
      <button type="button" className="ve-secondary-btn" disabled={busy !== null || lines.length === 0} onClick={() => void singlish()} title="For subtitles written in English letters">
        {busy === 'singlish' ? <Loader2 size={14} className="ve-spin" aria-hidden="true" /> : <Wand2 size={14} aria-hidden="true" />} Singlish lines → Sinhala
      </button>

      <h2 className="ve-panel-title">Subtitle files</h2>
      <div className="ve-field-row is-wrap">
        <button type="button" className="ve-secondary-btn" disabled={lines.length === 0} onClick={() => download(toSrt(lines), 'application/x-subrip', 'srt')}>
          <Download size={14} aria-hidden="true" /> Download .srt
        </button>
        <button type="button" className="ve-secondary-btn" disabled={lines.length === 0} onClick={() => download(toVtt(lines), 'text/vtt', 'vtt')}>
          <Download size={14} aria-hidden="true" /> .vtt
        </button>
        <button type="button" className="ve-secondary-btn" disabled={lines.length === 0} onClick={() => download(toTxt(lines), 'text/plain', 'txt')}>
          <Download size={14} aria-hidden="true" /> .txt
        </button>
      </div>
      <p className="ve-panel-hint">For YouTube, Facebook and other players that show subtitles on their own. To put them in the video, use Export.</p>

      <h2 className="ve-panel-title">Singlish to Sinhala</h2>
      <SinglishConverter />
    </>
  );
}

/**
 * Subtitles: make them (AI or import), edit the lines, style them with Caption Studio's styles,
 * translate and download them. Everything Caption Studio does with captions, inside the editor.
 */
export function SubtitlesPanel() {
  const tracks = useVideoEditorStore((s) => s.tracks);
  const clips = useVideoEditorStore((s) => s.clips);
  const { toggleTrack } = useVideoEditorStore.getState();
  const [importing, setImporting] = useState(false);
  const [tab, setTab] = useState<SubtitlesTab>(() => takeRequestedTab() ?? 'lines');

  // "Edit subtitle styles" elsewhere in the editor opens a tab here.
  useEffect(() => {
    const onOpen = () => {
      const wanted = takeRequestedTab();
      if (wanted) setTab(wanted);
    };
    window.addEventListener(OPEN_SUBTITLES, onOpen);
    return () => window.removeEventListener(OPEN_SUBTITLES, onOpen);
  }, []);

  const subtitleTracks = tracks.filter((t) => t.subtitles);
  const active = subtitleTracks.find((t) => !t.hidden) ?? subtitleTracks[0];
  const lines = active ? clips.filter((c) => c.trackId === active.id).sort((a, b) => a.start - b.start) : [];
  const show = (id: string) => subtitleTracks.forEach((t) => (t.id === id) === t.hidden && toggleTrack(t.id, 'hidden'));
  const hasSound = clips.some((c) => c.kind === 'video' || c.kind === 'audio');

  return (
    <div className="ve-panel">
      {active ? (
        <AutoSubtitles replaceTrackId={active.id} />
      ) : (
        <>
          <h2 className="ve-panel-title">Auto subtitles</h2>
          <AutoSubtitles />
          <button type="button" className="ve-secondary-btn" onClick={() => setImporting(true)}>
            <Upload size={14} aria-hidden="true" /> Import subtitles (.srt / .vtt / text)
          </button>
          <p className="ve-panel-hint">Or paste your script: it is split into lines and timed over the video. Then style them with the same styles as Caption Studio.</p>
        </>
      )}

      {active && (
        <>
          {subtitleTracks.length > 1 && (
            <label className="ve-field">
              <span>Showing</span>
              <select className="ve-select" value={active.id} onChange={(e) => show(e.target.value)}>
                {subtitleTracks.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
          )}
          <AutoStyle lines={lines} />
          <div className="ve-sub-tabs" role="tablist" aria-label="Subtitles">
            {TABS.map((t) => (
              <button key={t.id} type="button" role="tab" id={`ve-sub-tab-${t.id}`} aria-selected={tab === t.id} aria-controls="ve-sub-tabpanel" className={tab === t.id ? 'is-on' : ''} onClick={() => setTab(t.id)}>
                {t.label}
              </button>
            ))}
          </div>
          <div className="ve-sub-tabpanel" id="ve-sub-tabpanel" role="tabpanel" aria-labelledby={`ve-sub-tab-${tab}`}>
            {tab === 'lines' && <SubtitleLines trackId={active.id} lines={lines} onImport={() => setImporting(true)} />}
            {tab === 'style' && (lines.length > 0
              ? <SubtitleStyle trackId={active.id} lines={lines} />
              : <p className="ve-panel-hint">Add a line first, then style it here.</p>)}
            {tab === 'tools' && <SubtitleTools trackId={active.id} lines={lines} />}
          </div>
        </>
      )}

      {!active && (
        <>
          <h2 className="ve-panel-title">Singlish to Sinhala</h2>
          <SinglishConverter />
        </>
      )}

      <p className="ve-panel-hint ve-studio-link">
        Prefer to finish in Caption Studio?{' '}
        <button type="button" className="ve-link-btn" disabled={!hasSound} onClick={() => window.dispatchEvent(new Event(OPEN_CAPTION_STUDIO))}>
          Send this video there <ArrowRight size={12} aria-hidden="true" />
        </button>
      </p>

      {importing && <SubtitleImportDialog trackId={active?.id} lines={lines} style={lines[0]?.style} onClose={() => setImporting(false)} />}
    </div>
  );
}
