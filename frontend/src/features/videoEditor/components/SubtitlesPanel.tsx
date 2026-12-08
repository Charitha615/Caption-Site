import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Captions, Copy, Download, FileText, Languages, Loader2, RotateCcw, Sparkles, Trash2, Upload, Wand2, X } from 'lucide-react';
import { useToastStore } from '../../../stores/toastStore';
import { aiErrorMessage, aiService, type SpeechLanguage, type TextLanguage } from '../ai/aiService';
import { generateSubtitles, toSrt, type MissingRange, type SubtitleProgress } from '../ai/subtitles';
import { clipEnd, fontCss, formatTime, type Clip, type TextStyle } from '../model';
import { downloadBlob, fileBase } from '../sources';
import { usePlan } from '../../../hooks/usePlan';
import { SUBTITLE_STYLE, useVideoEditorStore, type SubtitleLine } from '../store';
import { loadSubjectSegmenter } from '../../../utils/subjectMask';
import { OPEN_CAPTION_STUDIO } from './CaptionStudioDialog';
import { parseSubtitles } from '../../editor/utils/importCaptions';
import { awayAction, trackTask, useTaskState } from '../tasks';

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

/** Ready-made subtitle looks ("auto caption styling"). */
const CAPTION_STYLES: { label: string; style: Partial<TextStyle> }[] = [
  { label: 'Classic', style: { ...SUBTITLE_STYLE, color: '#ffffff', background: null, font: 'sans' } },
  { label: 'Karaoke', style: { ...SUBTITLE_STYLE, captionMode: 'karaoke', highlight: '#facc15', color: '#ffffff', background: null, font: 'rounded' } },
  { label: 'Word pop', style: { ...SUBTITLE_STYLE, captionMode: 'word', fontSize: 104, y: 0.7, font: 'impact', color: '#ffffff', background: null } },
  { label: 'Boxed', style: { ...SUBTITLE_STYLE, outline: false, background: 'rgba(0, 0, 0, 0.72)', color: '#ffffff', font: 'sans' } },
  { label: 'Yellow', style: { ...SUBTITLE_STYLE, color: '#ffd400', background: null, font: 'sans' } },
  { label: 'Neon', style: { ...SUBTITLE_STYLE, captionMode: 'karaoke', color: '#a5f3fc', highlight: '#f0abfc', font: 'rounded', background: null } },
  { label: 'Purple box', style: { ...SUBTITLE_STYLE, outline: false, background: 'rgba(124, 58, 237, 0.92)', color: '#ffffff', font: 'rounded', captionMode: 'karaoke', highlight: '#fde047' } },
  { label: 'Minimal', style: { ...SUBTITLE_STYLE, fontSize: 44, bold: false, outline: false, background: null, color: '#ffffff', font: 'sans' } },
  // Pro: big outlined words drawn behind the person.
  { label: 'Behind me', style: { ...SUBTITLE_STYLE, captionMode: 'word', fontSize: 150, y: 0.32, font: 'impact', color: '#facc15', outline: true, background: null, behindSubject: true } },
];

/** Where subtitles sit: a row (height) and a column (side, with the text aligned to that side). */
const POSITION_ROWS = [
  { label: 'Top', y: 0.12 },
  { label: 'Middle', y: 0.5 },
  { label: 'Bottom', y: 0.84 },
];
const POSITION_COLUMNS: { label: string; x: number; align: TextStyle['align'] }[] = [
  { label: 'left', x: 0.06, align: 'left' },
  { label: 'centre', x: 0.5, align: 'center' },
  { label: 'right', x: 0.94, align: 'right' },
];

/**
 * 3 × 3 position picker for every line of a subtitles track (top / middle / bottom × left /
 * centre / right), plus a slider to fine-tune the height.
 */
function SubtitlePosition({ style, onChange }: { style: TextStyle; onChange: (patch: Partial<TextStyle>) => void }) {
  const align = style.align ?? 'center';
  const x = style.x ?? 0.5;
  return (
    <div className="ve-field">
      <span>Position <small>(all lines)</small></span>
      <div className="ve-position-grid" role="group" aria-label="Subtitle position">
        {POSITION_ROWS.map((row) => POSITION_COLUMNS.map((col) => {
          const on = Math.abs(style.y - row.y) < 0.05 && align === col.align && Math.abs(x - col.x) < 0.05;
          const label = row.label === 'Middle' && col.align === 'center' ? 'Centre' : `${row.label} ${col.label}`;
          return (
            <button
              key={label}
              type="button"
              className={on ? 'is-on' : ''}
              aria-pressed={on}
              aria-label={label}
              title={label}
              onClick={() => onChange({ y: row.y, x: col.x, align: col.align })}
            >
              <span className={`ve-position-mark is-${col.align}`} aria-hidden="true" />
            </button>
          );
        }))}
      </div>
      <label className="ve-field">
        <span>Up / down <b>{Math.round(style.y * 100)}%</b></span>
        <input type="range" min={5} max={95} value={Math.round(style.y * 100)} onChange={(e) => onChange({ y: Number(e.target.value) / 100 })} aria-label="Subtitle height" />
      </label>
    </div>
  );
}

function useToastError() {
  const addToast = useToastStore((s) => s.addToast);
  return async (err: unknown) => addToast({ type: 'error', message: await aiErrorMessage(err), action: awayAction() });
}

/** "0:35–1:08, 2:10–2:41" */
const rangesLabel = (ranges: MissingRange[]) => ranges.map((r) => `${formatTime(r.start, false)}–${formatTime(r.end, false)}`).join(', ');

/** A subtitles track's lines back as timeline lines (word timings included). */
function trackLines(trackId: string): SubtitleLine[] {
  return useVideoEditorStore.getState().clips
    .filter((c) => c.trackId === trackId && c.text?.trim())
    .map((c) => ({
      start: c.start,
      end: clipEnd(c),
      text: c.text!,
      words: c.words?.map((w) => ({ word: w.text, start: c.start + w.t, end: c.start + w.e })),
    }));
}

function AutoSubtitles({ replaceTrackId }: { replaceTrackId?: string }) {
  const hasClips = useVideoEditorStore((s) => s.clips.some((c) => c.kind === 'video' || c.kind === 'audio'));
  const tracks = useVideoEditorStore((s) => s.tracks);
  const addToast = useToastStore((s) => s.addToast);
  // Kept in the task store, so generating carries on when the panel or the editor page is closed.
  const [language, setLanguage] = useTaskState<SpeechLanguage>('subs.auto.language', 'si');
  const [progress, setProgress] = useTaskState<SubtitleProgress | null>('subs.auto.progress', null);
  /** Stretches left without subtitles by the last run (its parts failed), on the track it made. */
  const [missing, setMissing] = useTaskState<{ trackId: string; ranges: MissingRange[] } | null>('subs.auto.missing', null);
  /** Only Cancel stops a run, not closing the panel or the page. */
  const [controllerNow, setController] = useTaskState<AbortController | null>('subs.auto.controller', null);

  /** Whole timeline, or (`fill`) only the missing stretches, merged into their track. */
  const run = (fill?: { trackId: string; ranges: MissingRange[] }) => trackTask('Generating subtitles', () => generate(fill), { notify: false });

  const generate = async (fill?: { trackId: string; ranges: MissingRange[] }) => {
    const s = useVideoEditorStore.getState();
    s.setPlaying(false);
    const controller = new AbortController();
    setController(controller);
    try {
      const { lines, missing: gaps, error } = await generateSubtitles(s, language, setProgress, controller.signal, fill?.ranges);
      if (controller.signal.aborted) return;
      let trackId = fill?.trackId ?? replaceTrackId;
      if (fill) {
        if (lines.length > 0) {
          const style = useVideoEditorStore.getState().clips.find((c) => c.trackId === fill.trackId)?.style;
          trackId = useVideoEditorStore.getState().setSubtitles([...trackLines(fill.trackId), ...lines], { replaceTrackId: fill.trackId, style });
        }
      } else if (lines.length > 0) {
        trackId = useVideoEditorStore.getState().setSubtitles(lines, { replaceTrackId });
      }
      setMissing(gaps.length && trackId ? { trackId, ranges: gaps } : null);

      if (gaps.length) {
        const why = error ? ` (${await aiErrorMessage(error)})` : '';
        addToast({
          type: lines.length ? 'warning' : 'error',
          message: `No subtitles yet for ${rangesLabel(gaps)}${why}. ${lines.length ? 'Everything else was added. ' : ''}Use “Caption the missing parts” to try those again.`,
          action: awayAction(),
        });
      } else if (lines.length === 0) {
        addToast({ type: 'info', message: fill ? 'No speech was found in the missing parts.' : 'No speech was found on the timeline.', action: awayAction() });
      } else {
        addToast({ type: 'success', message: fill ? `${lines.length} lines added. The subtitles are complete.` : `${lines.length} subtitle lines added.`, action: awayAction() });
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
  return (
    <div className="ve-recorder">
      <label className="ve-field">
        <span>Spoken language</span>
        <select className="ve-select" value={language} disabled={busy} onChange={(e) => setLanguage(e.target.value as SpeechLanguage)}>
          {SPEECH_LANGUAGES.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
        </select>
      </label>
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
          <button type="button" className={gaps ? 've-secondary-btn' : 've-export'} onClick={() => void run()} disabled={!hasClips}>
            <Captions size={16} aria-hidden="true" /> {replaceTrackId ? 'Generate again' : 'Generate subtitles'}
          </button>
        </>
      )}
      <p className="ve-panel-hint">
        {hasClips
          ? 'The sound is sent to our server in short parts and written by Google AI, using your API key and caption minutes.'
          : 'Add a video with sound or an audio clip first.'}
      </p>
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

/** About 2.5 words a second, at least 1.5 s on screen. */
const readingTime = (text: string) => Math.max(1.5, text.split(/\s+/).length / 2.5);

/**
 * Paste or upload subtitles. An .srt/.vtt keeps its own timings; plain text gets one line per
 * row. When there are as many lines as the track has, only the text changes (like pasting back
 * "Copy all" after correcting it elsewhere).
 */
function SubtitleImport({ trackId, lines, style, onClose }: { trackId?: string; lines: Clip[]; style?: Partial<TextStyle>; onClose: () => void }) {
  const [raw, setRaw] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [textOnly, setTextOnly] = useState(true);
  const [target, setTarget] = useState<'replace' | 'new'>(trackId ? 'replace' : 'new');
  const fileRef = useRef<HTMLInputElement>(null);
  const addToast = useToastStore((s) => s.addToast);

  const cues = raw.trim() ? parseSubtitles(raw.trim()) : null;
  const texts = cues ? cues.map((c) => c.text) : raw.split('\n').map((l) => l.trim()).filter(Boolean);
  const canUpdateText = lines.length > 0 && texts.length === lines.length;
  const updating = canUpdateText && textOnly;

  const readFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    void file.text().then((t) => {
      setRaw(t);
      setFileName(file.name);
    });
  };

  const apply = () => {
    const store = useVideoEditorStore.getState();
    store.setPlaying(false);
    if (updating) {
      store.setSubtitles(
        lines.map((c, i) => ({
          start: c.start,
          end: clipEnd(c),
          text: texts[i],
          // Word timings only still fit when the line is unchanged.
          words: texts[i].trim() === c.text?.trim() ? c.words?.map((w) => ({ word: w.text, start: c.start + w.t, end: c.start + w.e })) : undefined,
        })),
        { replaceTrackId: trackId, style },
      );
      addToast({ type: 'success', message: `Updated the text of ${lines.length} lines. Timings stay as they were.` });
    } else {
      let at = store.playhead;
      const placed = cues
        ? cues.map((c) => ({ start: c.start, end: c.end, text: c.text }))
        : texts.map((text) => {
          const line = { start: at, end: at + readingTime(text), text };
          at = line.end;
          return line;
        });
      store.setSubtitles(placed, target === 'replace' && trackId ? { replaceTrackId: trackId, style } : { name: fileName ? fileName.replace(/\.[^.]+$/, '') : undefined, style });
      addToast({ type: 'success', message: `Imported ${placed.length} subtitle lines.` });
    }
    onClose();
  };

  return (
    <div className="ve-recorder">
      <div className="ve-sub-import-head">
        <strong>Import subtitles</strong>
        <button type="button" className="ve-icon-btn" onClick={onClose} aria-label="Close import"><X size={14} aria-hidden="true" /></button>
      </div>
      <textarea
        className="ve-script"
        rows={6}
        lang="si"
        value={raw}
        aria-label="Subtitles to import"
        placeholder={'Paste an SRT / VTT, or plain text with one line per subtitle.\nTip: “Copy all”, correct the lines anywhere, then paste them back here.'}
        onChange={(e) => {
          setRaw(e.target.value);
          setFileName(null);
        }}
      />
      <div className="ve-sub-import-meta">
        <button type="button" className="ve-secondary-btn" onClick={() => fileRef.current?.click()}>
          <Upload size={14} aria-hidden="true" /> Upload .srt / .vtt / .txt
        </button>
        <input ref={fileRef} type="file" accept=".srt,.vtt,.txt,text/plain,text/vtt" hidden onChange={readFile} />
        {fileName && <span><FileText size={12} aria-hidden="true" /> {fileName}</span>}
      </div>
      {texts.length > 0 && (
        <p className="ve-panel-hint">
          {texts.length} {texts.length === 1 ? 'line' : 'lines'}{cues ? ' with timings from the file' : ', timed one after another from the playhead'}.
        </p>
      )}
      {canUpdateText && (
        <label className="ve-field is-inline">
          <input type="checkbox" checked={textOnly} onChange={(e) => setTextOnly(e.target.checked)} />
          <span><b>Update text only</b>: same number of lines ({lines.length}), so timings and styles stay.</span>
        </label>
      )}
      {!updating && trackId && texts.length > 0 && (
        <div className="ve-chips" role="group" aria-label="Where to put them">
          <button type="button" className={target === 'replace' ? 'is-on' : ''} aria-pressed={target === 'replace'} onClick={() => setTarget('replace')}>Replace these subtitles</button>
          <button type="button" className={target === 'new' ? 'is-on' : ''} aria-pressed={target === 'new'} onClick={() => setTarget('new')}>New subtitles track</button>
        </div>
      )}
      <button type="button" className="ve-export" disabled={texts.length === 0} onClick={apply}>
        <Upload size={16} aria-hidden="true" /> {updating ? 'Update text' : 'Import'}
      </button>
    </div>
  );
}

/** The subtitle lines: number, timing, the full text to edit, and delete. Follows the playing line. */
function SubtitleLines({ trackId, lines }: { trackId: string; lines: Clip[] }) {
  const { setPlayhead, updateClip, select, deleteSelected } = useVideoEditorStore.getState();
  const selectedId = useVideoEditorStore((s) => s.selectedId);
  const playing = useVideoEditorStore((s) => s.playing);
  const playingId = useVideoEditorStore((s) => s.clips.find((c) => c.trackId === trackId && s.playhead >= c.start && s.playhead < clipEnd(c))?.id ?? null);
  const listRef = useRef<HTMLOListElement>(null);

  // While playing, keep the spoken line in view (scrolling only the list, not the panel).
  useEffect(() => {
    const list = listRef.current;
    const row = playing && playingId ? list?.querySelector<HTMLElement>(`[data-id="${playingId}"]`) : null;
    if (!list || !row) return;
    if (row.offsetTop < list.scrollTop || row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = row.offsetTop - list.clientHeight / 3;
    }
  }, [playing, playingId]);

  if (lines.length === 0) return <p className="ve-panel-hint">No lines on this track.</p>;
  return (
    <ol className="ve-sub-list" ref={listRef}>
      {lines.map((c, i) => (
        <li key={c.id} data-id={c.id} className={`${c.id === playingId ? 'is-playing' : ''} ${c.id === selectedId ? 'is-selected' : ''}`}>
          <div className="ve-sub-row-head">
            <span className="ve-sub-idx">{i + 1}</span>
            <button type="button" className="ve-sub-time" onClick={() => { setPlayhead(c.start); select(c.id); }} title="Go to this line">
              {formatTime(c.start)} → {formatTime(clipEnd(c))}
            </button>
            <button
              type="button"
              className="ve-icon-btn ve-sub-delete"
              aria-label={`Delete line ${i + 1}`}
              title="Delete line"
              onClick={() => { select(c.id); deleteSelected(); }}
            >
              <Trash2 size={13} aria-hidden="true" />
            </button>
          </div>
          <textarea
            key={`${c.id}-${c.text}`}
            defaultValue={c.text}
            rows={2}
            dir="auto"
            lang="si"
            aria-label={`Subtitle ${i + 1} at ${formatTime(c.start)}`}
            onFocus={() => select(c.id)}
            onBlur={(e) => e.target.value !== c.text && updateClip(c.id, { text: e.target.value })}
          />
        </li>
      ))}
    </ol>
  );
}

export function SubtitlesPanel() {
  const tracks = useVideoEditorStore((s) => s.tracks);
  const clips = useVideoEditorStore((s) => s.clips);
  const name = useVideoEditorStore((s) => s.name);
  const { styleSubtitles, setSubtitles, toggleTrack } = useVideoEditorStore.getState();
  const { busy, run } = useTask('subs.panel');
  const [importing, setImporting] = useState(false);
  const [to, setTo] = useTaskState<TextLanguage>('subs.panel.to', 'en');
  const addToast = useToastStore((s) => s.addToast);

  const subtitleTracks = tracks.filter((t) => t.subtitles);
  const active = subtitleTracks.find((t) => !t.hidden) ?? subtitleTracks[0];
  const lines = active ? clips.filter((c) => c.trackId === active.id).sort((a, b) => a.start - b.start) : [];
  const first = lines[0]?.style;

  const show = (id: string) => subtitleTracks.forEach((t) => (t.id === id) === t.hidden && toggleTrack(t.id, 'hidden'));

  const plan = usePlan();
  const translateLocked = plan.known && !plan.features.editor_ai;
  const behindLocked = plan.known && !plan.features.premium_styles;
  /** Captions behind the person (Pro); a preset can come with it. */
  const setBehind = (on: boolean, style?: Partial<TextStyle>) => {
    if (!active) return;
    if (on && behindLocked) {
      addToast({ type: 'info', message: 'Captions behind the person are part of Pro.' });
      return;
    }
    if (on) void loadSubjectSegmenter().catch(() => addToast({ type: 'error', message: 'Could not load person detection in this browser.' }));
    styleSubtitles({ ...style, behindSubject: on }, active.id);
  };
  const translate = () => run('translate', async () => {
    const texts = await aiService.translate(lines.map((c) => c.text ?? ''), to);
    const label = TEXT_LANGUAGES.find((l) => l.value === to)!.label;
    setSubtitles(
      lines.map((c, i) => ({ start: c.start, end: clipEnd(c), text: texts[i] ?? '' })),
      { name: `Subtitles (${label})`, style: first },
    );
    addToast({ type: 'success', message: `Translated to ${label} on a new subtitles track.` });
  });

  const copyAll = async () => {
    try {
      await navigator.clipboard.writeText(toSrt(lines));
      addToast({ type: 'success', message: `Copied ${lines.length} lines (SRT). Correct them anywhere, then paste back with Import → “Update text only”.` });
    } catch {
      addToast({ type: 'error', message: 'Could not copy to the clipboard. Check the browser permission and try again.' });
    }
  };

  const singlish = () => run('singlish', async () => {
    const texts = await aiService.singlishToSinhala(lines.map((c) => c.text ?? ''));
    setSubtitles(lines.map((c, i) => ({ start: c.start, end: clipEnd(c), text: texts[i] ?? c.text ?? '' })), { replaceTrackId: active!.id, style: first });
  });

  return (
    <div className="ve-panel">
      <h2 className="ve-panel-title">Auto subtitles</h2>
      <AutoSubtitles replaceTrackId={active?.id} />
      {importing ? (
        <SubtitleImport trackId={active?.id} lines={lines} style={first} onClose={() => setImporting(false)} />
      ) : !active && (
        <button type="button" className="ve-secondary-btn" onClick={() => setImporting(true)}>
          <Upload size={14} aria-hidden="true" /> Import subtitles (.srt / .vtt / text)
        </button>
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

          <h2 className="ve-panel-title">Caption style</h2>
          <div className="ve-tile-grid">
            {CAPTION_STYLES.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className="ve-tile"
                title={preset.style.behindSubject ? 'Captions behind the person (Pro)' : undefined}
                onClick={() => (preset.style.behindSubject ? setBehind(true, preset.style) : styleSubtitles({ ...preset.style, behindSubject: false }, active.id))}
              >
                <span className="ve-tile-art is-text" aria-hidden="true">
                  <span
                    style={{
                      color: preset.style.color,
                      background: preset.style.background ?? undefined,
                      fontFamily: fontCss(preset.style.font ?? 'sans'),
                      fontWeight: preset.style.bold === false ? 500 : 800,
                      WebkitTextStroke: preset.style.outline ? '0.5px #000' : undefined,
                    }}
                  >
                    {preset.style.behindSubject ? 'BEHIND' : preset.style.captionMode === 'karaoke' ? <>Say <span style={{ color: preset.style.highlight }}>this</span></> : preset.style.captionMode === 'word' ? 'WORD' : 'Subtitle'}
                  </span>
                </span>
                <span className="ve-tile-label">{preset.label}{preset.style.behindSubject && <span className="ve-pro-badge">Pro</span>}</span>
              </button>
            ))}
          </div>
          <label className="ve-field is-inline" title={behindLocked ? 'Part of Pro' : 'Puts the captions behind the person in the video'}>
            <input type="checkbox" checked={!!first?.behindSubject} disabled={behindLocked} onChange={(e) => setBehind(e.target.checked)} />
            <span>Behind the person</span>
            {behindLocked && <span className="ve-pro-badge">Pro</span>}
          </label>
          {first && <SubtitlePosition style={first} onChange={(patch) => styleSubtitles(patch, active.id)} />}
          {first && (
            <label className="ve-field">
              <span>Size <b>{first.fontSize}</b></span>
              <input type="range" min={28} max={140} value={first.fontSize} onChange={(e) => styleSubtitles({ fontSize: Number(e.target.value) }, active.id)} />
            </label>
          )}

          <div className="ve-sub-list-head">
            <h2 className="ve-panel-title">Lines ({lines.length})</h2>
            <button type="button" className="ve-secondary-btn is-sm" onClick={() => setImporting(true)} disabled={importing} title="Import from an SRT / VTT file or pasted text">
              <Upload size={13} aria-hidden="true" /> Import
            </button>
            <button type="button" className="ve-secondary-btn is-sm" onClick={() => void copyAll()} disabled={lines.length === 0} title="Copy all lines with timings (SRT). Correct them anywhere, then paste back with Import.">
              <Copy size={13} aria-hidden="true" /> Copy all
            </button>
          </div>
          <SubtitleLines trackId={active.id} lines={lines} />

          <h2 className="ve-panel-title">Language</h2>
          <div className="ve-field-row">
            <select className="ve-select" value={to} onChange={(e) => setTo(e.target.value as TextLanguage)} aria-label="Translate to">
              {TEXT_LANGUAGES.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
            </select>
            <button type="button" className="ve-secondary-btn" disabled={busy !== null || lines.length === 0 || translateLocked} title={translateLocked ? 'Translation is part of Pro' : undefined} onClick={() => void translate()}>
              {busy === 'translate' ? <Loader2 size={14} className="ve-spin" aria-hidden="true" /> : <Languages size={14} aria-hidden="true" />} Translate
              {translateLocked && <span className="ve-pro-badge">Pro</span>}
            </button>
          </div>
          <button type="button" className="ve-secondary-btn" disabled={busy !== null || lines.length === 0} onClick={() => void singlish()} title="For subtitles written in English letters">
            {busy === 'singlish' ? <Loader2 size={14} className="ve-spin" aria-hidden="true" /> : <Wand2 size={14} aria-hidden="true" />} Singlish lines → Sinhala
          </button>
          <button
            type="button"
            className="ve-secondary-btn"
            disabled={lines.length === 0}
            onClick={() => downloadBlob(new Blob([toSrt(lines)], { type: 'application/x-subrip' }), `${fileBase(name)}.srt`)}
          >
            <Download size={14} aria-hidden="true" /> Download .srt
          </button>
        </>
      )}

      <h2 className="ve-panel-title">Singlish to Sinhala</h2>
      <SinglishConverter />

      <div className="ve-studio-card">
        <strong><Sparkles size={14} aria-hidden="true" /> Need more caption styles?</strong>
        <p className="ve-panel-hint">Finished editing? Send this video to Caption Studio for word-by-word animations, templates and per-line styling.</p>
        <button type="button" className="ve-secondary-btn" disabled={!clips.some((c) => c.kind === 'video' || c.kind === 'audio')} onClick={() => window.dispatchEvent(new Event(OPEN_CAPTION_STUDIO))}>
          Open in Caption Studio <ArrowRight size={14} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
