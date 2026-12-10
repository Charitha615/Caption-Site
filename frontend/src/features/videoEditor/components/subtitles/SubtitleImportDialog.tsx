import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, AudioLines, Check, FileText, Loader2, Upload, X } from 'lucide-react';
import { useToastStore } from '../../../../stores/toastStore';
import { captionService, type AlignResult } from '../../../../services/captionService';
import { toAppError } from '../../../../services/errors';
import {
  assignTimingsToCues, enhanceTextForCaptions, parseSubtitles, repairSinhalaScript, splitTextIntoCues, stripCaptionPunctuation,
} from '../../../editor/utils/importCaptions';
import type { CaptionLanguage } from '../../../editor/model/types';
import { LANGUAGE_LABELS, detectLanguage } from '../../../editor/utils/unicode';
import { clipEnd, formatTime, type Clip, type TextStyle } from '../../model';
import { totalDuration, useVideoEditorStore, type SubtitleLine } from '../../store';
import { linesOf } from './shared';

type Timing = 'speech' | 'spread' | 'playhead';
type Target = 'replace' | 'append' | 'new';
type Speech = Array<{ word: string; start: number; end: number }>;

/** About 2.5 words a second, at least 1.5 s on screen. */
const readingTime = (text: string) => Math.max(1.5, text.split(/\s+/).length / 2.5);

function Choice<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: Array<{ value: T; label: string; hint?: string; disabled?: boolean }>; onChange: (v: T) => void;
}) {
  return (
    <div className="ve-chips" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} disabled={o.disabled} className={value === o.value ? 'is-on' : ''} title={o.hint} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** The speech the editor heard: word timings of the subtitles track that has the most (AI subtitles carry them). */
function speechWords(): Speech {
  const { tracks, clips } = useVideoEditorStore.getState();
  let best: Speech = [];
  for (const t of tracks.filter((x) => x.subtitles)) {
    const words = clips
      .filter((c) => c.trackId === t.id && c.words?.length)
      .flatMap((c) => c.words!.map((w) => ({ word: w.text, start: c.start + w.t, end: c.start + w.e })))
      .sort((a, b) => a.start - b.start);
    if (words.length > best.length) best = words;
  }
  return best;
}

interface Cue extends SubtitleLine {
  language: CaptionLanguage;
  /** The line exactly as provided (before punctuation removal). */
  source: string;
}

/**
 * Import captions, one to one with Caption Studio: paste or upload a script or an SRT / VTT;
 * plain text can be matched to the speech (the same server matching as the studio, using the
 * word timings of the editor's AI subtitles), spread over the video or placed from the playhead.
 * Every imported caption keeps its original line for review and restore.
 */
export function SubtitleImportDialog({ trackId, lines, style, onClose }: { trackId?: string; lines: Clip[]; style?: Partial<TextStyle>; onClose: () => void }) {
  const [raw, setRaw] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [textOnly, setTextOnly] = useState(true);
  const [target, setTarget] = useState<Target>(trackId ? 'replace' : 'new');
  const [removePunctuation, setRemovePunctuation] = useState(true);
  const [smartEnglish, setSmartEnglish] = useState(true);
  const [aiEnglish, setAiEnglish] = useState(true);
  const playhead = useVideoEditorStore((s) => s.playhead);
  const length = useVideoEditorStore((s) => totalDuration(s.clips.filter((c) => c.kind === 'video' || c.kind === 'audio' || c.kind === 'image')));
  const speech = useMemo(() => speechWords(), []);
  const canMatchSpeech = speech.length > 0;
  const [timing, setTiming] = useState<Timing>(canMatchSpeech ? 'speech' : length > 0 ? 'spread' : 'playhead');
  // A speech match is only valid for the exact inputs it was made from.
  const [match, setMatch] = useState<{ key: string; result: AlignResult } | null>(null);
  const [aligning, setAligning] = useState(false);
  const [alignError, setAlignError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const addToast = useToastStore((s) => s.addToast);

  useEffect(() => dialogRef.current?.focus(), []);

  const matchKey = `${smartEnglish}|${aiEnglish}|${raw}`;
  const aligned = timing === 'speech' && match?.key === matchKey ? match.result : null;
  const cuesFromFile = useMemo(() => (raw.trim() ? parseSubtitles(raw.trim()) : null), [raw]);
  const isSubtitleFile = cuesFromFile !== null;
  const prepared = (text: string) => (smartEnglish ? enhanceTextForCaptions(text) : repairSinhalaScript(text));

  const matchSpeech = async () => {
    if (!raw.trim() || !canMatchSpeech) return;
    setAligning(true);
    setAlignError(null);
    try {
      const result = await captionService.alignScriptToSpeech(prepared(raw), speech, { englishWords: aiEnglish, duration: length || undefined });
      setMatch({ key: matchKey, result });
    } catch (err) {
      setAlignError(toAppError(err, 'Could not match the script to the speech.').message);
    } finally {
      setAligning(false);
    }
  };

  /** What will be imported, with timings, before punctuation removal. */
  const cues: Cue[] = useMemo(() => {
    const prep = (text: string) => (smartEnglish ? enhanceTextForCaptions(text) : repairSinhalaScript(text));
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (cuesFromFile) return cuesFromFile.map((c) => ({ start: c.start, end: c.end, text: prep(c.text), source: c.text, language: c.language }));
    if (timing === 'speech') {
      return (aligned?.captions ?? []).map((c) => ({
        start: c.start_time,
        end: c.end_time,
        text: c.text,
        source: c.text,
        language: (['si', 'en', 'mixed'].includes(c.language) ? c.language : detectLanguage(c.text)) as CaptionLanguage,
        words: c.words.map((w) => ({ word: w.word, start: w.start, end: w.end })),
      }));
    }
    const texts = splitTextIntoCues(prep(trimmed));
    if (timing === 'spread' && length > 0) {
      return assignTimingsToCues(texts, { videoDuration: length, mode: 'fit-video' }).map((c) => ({ start: c.start, end: c.end, text: c.text, source: c.text, language: c.language }));
    }
    let at = playhead;
    return texts.map((text) => {
      const cue = { start: at, end: at + readingTime(text), text, source: text, language: detectLanguage(text) };
      at = cue.end;
      return cue;
    });
  }, [raw, cuesFromFile, timing, aligned, smartEnglish, length, playhead]);

  /** What is actually imported (punctuation removed if chosen). */
  const finalCues: Cue[] = useMemo(() => {
    if (!removePunctuation) return cues;
    return cues
      .map((c) => ({
        ...c,
        text: stripCaptionPunctuation(c.text),
        words: c.words?.map((w) => ({ ...w, word: stripCaptionPunctuation(w.word) })).filter((w) => w.word !== ''),
      }))
      .filter((c) => c.text !== '');
  }, [cues, removePunctuation]);

  const canUpdateText = lines.length > 0 && finalCues.length === lines.length && (isSubtitleFile || timing !== 'speech');
  const updating = canUpdateText && textOnly;
  const needsAlignment = timing === 'speech' && !isSubtitleFile && raw.trim() !== '' && !aligned && !updating;

  const readFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    void file.text().then((t) => {
      setRaw(t);
      setFileName(file.name);
      setAlignError(null);
    });
  };

  const apply = () => {
    if (finalCues.length === 0) return;
    const store = useVideoEditorStore.getState();
    store.setPlaying(false);
    if (updating) {
      store.setSubtitles(
        lines.map((c, i) => ({
          start: c.start,
          end: clipEnd(c),
          text: finalCues[i]!.text,
          style: c.style,
          language: c.language,
          original: c.original,
          keyWord: c.keyWord,
          // Word timings only still fit when the line is unchanged.
          words: finalCues[i]!.text.trim() === c.text?.trim() ? c.words?.map((w) => ({ word: w.text, start: c.start + w.t, end: c.start + w.e })) : undefined,
        })),
        { replaceTrackId: trackId, style },
      );
      addToast({ type: 'success', message: `Updated ${lines.length} captions. Timing, word timing and styles stay as they are.` });
      onClose();
      return;
    }
    const placed: SubtitleLine[] = finalCues.map((c) => ({
      start: c.start,
      end: c.end,
      text: c.text,
      language: c.language,
      words: c.words?.length ? c.words : undefined,
      original: { text: c.source, from: 'script' },
    }));
    if (target === 'append' && trackId) {
      store.setSubtitles([...linesOf(trackId), ...placed], { replaceTrackId: trackId, style });
    } else {
      store.setSubtitles(placed, target === 'replace' && trackId ? { replaceTrackId: trackId, style } : { name: fileName ? fileName.replace(/\.[^.]+$/, '') : undefined, style });
    }
    addToast({ type: 'success', message: `Imported ${placed.length} captions.` });
    onClose();
  };

  const timingOptions = [
    {
      value: 'speech' as const,
      label: 'Match speech',
      hint: canMatchSpeech ? 'Line every word up with the speech in the video (recommended)' : 'Generate subtitles first (Auto subtitles), then import your script to match them',
      disabled: !canMatchSpeech,
    },
    ...(length > 0 ? [{ value: 'spread' as const, label: `Spread over video (${formatTime(length, false)})`, hint: 'Share the whole video by line length' }] : []),
    { value: 'playhead' as const, label: `From playhead (${formatTime(playhead, false)})`, hint: 'Start at the playhead, natural reading pace' },
  ];

  return (
    <div className="ve-modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={dialogRef}
        className="ve-modal ve-sub-import"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ve-sub-import-title"
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
          // Typing here must not trigger the editor's shortcuts (space = play, Del = delete clip …).
          e.stopPropagation();
        }}
      >
        <div className="ve-modal-head">
          <h2 id="ve-sub-import-title">Import captions</h2>
          <button type="button" className="ve-icon-btn" onClick={onClose} aria-label="Close import"><X size={16} /></button>
        </div>

        {/* 1. Script */}
        <div className="ve-sub-step">
          <div className="ve-sub-step-head">
            <span className="ve-sub-step-num" aria-hidden="true">1</span>
            <strong>Your script or subtitle file</strong>
            <button type="button" className="ve-secondary-btn is-sm" onClick={() => fileRef.current?.click()}>
              <Upload size={13} aria-hidden="true" /> Upload .txt / .srt / .vtt
            </button>
            <input ref={fileRef} type="file" accept=".txt,.srt,.vtt,text/plain,text/vtt" hidden onChange={readFile} />
          </div>
          <textarea
            className="ve-script"
            rows={7}
            lang="si"
            value={raw}
            aria-label="Script or subtitles to import"
            placeholder="Paste your script here (Sinhala, English or both) — or upload an SRT / VTT file with timings."
            onChange={(e) => {
              setRaw(e.target.value);
              setFileName(null);
              setAlignError(null);
            }}
          />
          <div className="ve-sub-import-meta">
            {fileName && <span><FileText size={12} aria-hidden="true" /> {fileName}</span>}
            {isSubtitleFile && <span className="ve-pill">Subtitle file — its own timings will be used</span>}
            {raw.trim() && !isSubtitleFile && <span>{raw.trim().split(/\s+/).length} words</span>}
          </div>
        </div>

        {/* 2. Timing */}
        {!isSubtitleFile && (
          <div className="ve-sub-step">
            <div className="ve-sub-step-head">
              <span className="ve-sub-step-num" aria-hidden="true">2</span>
              <strong>Timing</strong>
            </div>
            <Choice<Timing> label="Timing" value={timing} options={timingOptions} onChange={setTiming} />
            {!canMatchSpeech && <p className="ve-panel-hint">To match speech, generate subtitles first (Auto subtitles), then import your script.</p>}
          </div>
        )}

        {/* 3. Options */}
        <div className="ve-sub-step">
          <div className="ve-sub-step-head">
            <span className="ve-sub-step-num" aria-hidden="true">{isSubtitleFile ? 2 : 3}</span>
            <strong>Options</strong>
          </div>
          <label className="ve-field is-inline">
            <input type="checkbox" checked={removePunctuation} onChange={(e) => setRemovePunctuation(e.target.checked)} />
            <span><b>Remove punctuation</b> — dots, commas, quotes and symbols are removed from the captions. The original text is kept for review.</span>
          </label>
          <label className="ve-field is-inline">
            <input type="checkbox" checked={smartEnglish} onChange={(e) => setSmartEnglish(e.target.checked)} />
            <span><b>Common English words</b> — e.g. හයිබ්‍රිඩ් → Hybrid, ට්‍රැෆික් → Traffic (instant, built-in list).</span>
          </label>
          {timing === 'speech' && !isSubtitleFile && (
            <label className="ve-field is-inline">
              <input type="checkbox" checked={aiEnglish} onChange={(e) => setAiEnglish(e.target.checked)} />
              <span><b>Detect English words</b> — any English word spelled in Sinhala letters is written in English. Uses your Google API key.</span>
            </label>
          )}
          {canUpdateText && (
            <label className="ve-field is-inline">
              <input type="checkbox" checked={textOnly} onChange={(e) => setTextOnly(e.target.checked)} />
              <span><b>Update text only</b> — same number of captions as the editor ({lines.length}), so only their text is replaced. Timing, word timing and styles stay as they are.</span>
            </label>
          )}
          {!updating && trackId && (
            <div className="ve-field">
              <span>Existing captions</span>
              <Choice<Target>
                label="Existing captions"
                value={target}
                onChange={setTarget}
                options={[
                  { value: 'replace', label: 'Replace' },
                  { value: 'append', label: 'Keep and add' },
                  { value: 'new', label: 'New subtitles track' },
                ]}
              />
            </div>
          )}
        </div>

        {/* Speech matching */}
        {timing === 'speech' && !isSubtitleFile && !updating && (
          <div className="ve-sub-step">
            <button type="button" className="ve-export" disabled={!raw.trim() || aligning} onClick={() => void matchSpeech()}>
              {aligning ? <Loader2 size={14} className="ve-spin" aria-hidden="true" /> : <AudioLines size={14} aria-hidden="true" />}
              {aligning ? 'Matching to speech…' : aligned ? 'Match again' : 'Match script to speech'}
            </button>
            {aligned && (
              <p className="ve-panel-hint" role="status">
                {aligned.stats.matched} of {aligned.stats.script_words} words matched the speech
                {aligned.stats.placed > 0 && <>; {aligned.stats.placed} placed between them (check their timing)</>}.
                {aiEnglish && !aligned.english_applied && ' English word detection was skipped (the service was busy).'}
              </p>
            )}
            {alignError && <p className="ve-modal-error" role="alert"><AlertTriangle size={14} aria-hidden="true" /> {alignError}</p>}
          </div>
        )}

        {/* Preview */}
        {finalCues.length > 0 && (
          <section className="ve-sub-preview" aria-label="Preview">
            <strong>Preview · {finalCues.length} captions · {formatTime(finalCues[0]!.start)} → {formatTime(finalCues[finalCues.length - 1]!.end)}</strong>
            <ol>
              {finalCues.slice(0, 30).map((c, i) => (
                <li key={i}>
                  <span className="ve-sub-time">{updating ? formatTime(lines[i]!.start) : formatTime(c.start)}</span>
                  <span className="ve-sub-lang-tag">{LANGUAGE_LABELS[c.language]}</span>
                  <span dir="auto">{c.text}</span>
                </li>
              ))}
            </ol>
            {finalCues.length > 30 && <p className="ve-panel-hint">+ {finalCues.length - 30} more</p>}
          </section>
        )}

        <div className="ve-modal-actions">
          <button type="button" className="ve-secondary-btn" onClick={onClose}>Cancel</button>
          <button type="button" className="ve-export" disabled={finalCues.length === 0 || needsAlignment} onClick={apply}>
            <Check size={16} aria-hidden="true" /> {updating ? `Update ${finalCues.length} captions` : `Import ${finalCues.length > 0 ? `${finalCues.length} captions` : 'captions'}`}
          </button>
        </div>
      </div>
    </div>
  );
}
