import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowLeftToLine, ArrowRightToLine, ChevronDown, ChevronUp, Combine, Copy, Plus, RotateCcw, Scissors, Search, Sparkles, Trash2, Upload, X } from 'lucide-react';
import { useToastStore } from '../../../../stores/toastStore';
import { LANGUAGE_LABELS, countGraphemes, detectLanguage, tokenizeWords } from '../../../editor/utils/unicode';
import { hasKeyWord, keyWordChoices, keyWordOf } from '../../../editor/utils/keyword';
import type { CaptionLanguage } from '../../../editor/model/types';
import { toSrt } from '../../ai/subtitles';
import { clipEnd, formatTime, type Clip } from '../../model';
import { useVideoEditorStore } from '../../store';
import { lookFor } from '../../subtitleLook';
import { MAX_CPS, parseTime } from './shared';

/** A time you can type ("1:23.4"); applied on Enter or when leaving the field. */
export function TimeField({ label, value, onCommit }: { label: string; value: number; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const v = parseTime(draft);
    setDraft(null);
    if (v !== null && Math.abs(v - value) > 1e-3) onCommit(v);
  };
  return (
    <input
      className="ve-input ve-time-input"
      value={draft ?? formatTime(value)}
      aria-label={label}
      inputMode="decimal"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') setDraft(null);
      }}
    />
  );
}

const LANGUAGES: CaptionLanguage[] = ['si', 'en', 'mixed'];
/** Nudge step, as Caption Studio's default. */
const STEP = 0.1;

/** Characters, lines and reading speed, as in Caption Studio. */
function CaptionStats({ clip }: { clip: Clip }) {
  const text = clip.text ?? '';
  const chars = countGraphemes(text.replace(/\s+/g, ' ').trim());
  const lineCount = text.split('\n').length;
  const cps = clip.duration > 0 ? chars / clip.duration : 0;
  const tooFast = cps > MAX_CPS;
  return (
    <div className="ve-sub-stats">
      <span>{chars} chars</span>
      <span>{lineCount} {lineCount === 1 ? 'line' : 'lines'}</span>
      <span className={tooFast ? 'is-warn' : ''} title={tooFast ? `Reading speed above ${MAX_CPS} chars/sec — consider a longer duration or shorter text` : 'Reading speed'}>
        {cps.toFixed(1)} cps
      </span>
    </div>
  );
}

/** The text as imported or transcribed, with a one-click restore (Caption Studio's "AI original"). */
function Original({ clip }: { clip: Clip }) {
  const original = clip.original;
  if (!original) return null;
  const differs = original.text.normalize('NFC') !== (clip.text ?? '').normalize('NFC');
  const imported = original.from === 'script';
  return (
    <div className="ve-sub-original" role="note">
      <p className="ve-panel-hint"><Sparkles size={12} aria-hidden="true" /> {imported ? 'Imported script' : 'Original transcription'} — please check the words and timing.</p>
      {differs && (
        <>
          <span className="ve-sub-original-label">{imported ? 'Original script' : 'Originally transcribed'}</span>
          <p lang={clip.language === 'en' ? 'en' : 'si'} dir="auto">{original.text}</p>
          <button type="button" className="ve-secondary-btn is-sm" onClick={() => useVideoEditorStore.getState().updateClip(clip.id, { text: original.text })}>
            <RotateCcw size={13} aria-hidden="true" /> Restore original
          </button>
        </>
      )}
    </div>
  );
}

/** Which word is the key word (styles with a bigger key word), as in Caption Studio. "Auto" = the longest word. */
function KeyWord({ clip }: { clip: Clip }) {
  const look = clip.style ? lookFor(clip.style) : null;
  const words = useMemo(() => tokenizeWords(clip.text ?? ''), [clip.text]);
  if (!look || !hasKeyWord(look)) return null;
  const { options, current, auto, none } = keyWordChoices(words, look, clip.keyWord);
  if (options.length === 0) return null;
  const set = (keyWord: Clip['keyWord']) => useVideoEditorStore.getState().updateClip(clip.id, { keyWord });
  return (
    <div className="ve-sub-keyword">
      <span>Key word <small>{none ? 'none' : auto ? 'auto: the longest word' : 'picked by you'}</small></span>
      <span className="ve-chips is-tight is-wrap" role="radiogroup" aria-label="Key word">
        <button type="button" role="radio" aria-checked={auto && !none} className={auto && !none ? 'is-on' : ''} title="Sinsub picks the longest word" onClick={() => set(undefined)}>Auto</button>
        {options.map((w) => {
          const on = !auto && !none && current === keyWordOf(w);
          return (
            <button key={keyWordOf(w)} type="button" role="radio" aria-checked={on} dir="auto" className={`${on ? 'is-on' : ''} ${auto && current === keyWordOf(w) ? 'is-auto' : ''}`} onClick={() => set(w)}>
              {w}
            </button>
          );
        })}
        <button type="button" role="radio" aria-checked={none} className={none ? 'is-on' : ''} title="No bigger word in this caption" onClick={() => set(false)}>None</button>
      </span>
    </div>
  );
}

/** Caption Studio's caption properties: stats, original, start / end / duration / shift, language, actions. */
function CaptionDetails({ clip, index, lines }: { clip: Clip; index: number; lines: Clip[] }) {
  const store = useVideoEditorStore.getState;
  const end = clipEnd(clip);
  const playhead = () => store().playhead;
  const language = clip.language ?? detectLanguage(clip.text ?? '');
  const go = (i: number) => {
    const c = lines[i];
    if (!c) return;
    store().select(c.id);
    store().setPlayhead(c.start);
  };
  return (
    <div className="ve-sub-details">
      <CaptionStats clip={clip} />
      <Original clip={clip} />
      <div className="ve-sub-timing">
        <div className="ve-sub-timing-row">
          <span>Start</span>
          <TimeField label="Start time" value={clip.start} onCommit={(v) => store().setSubtitleTiming(clip.id, v, Math.max(end, v + 0.2))} />
          <button type="button" className="ve-icon-btn" title="Start at playhead" aria-label="Start at playhead" onClick={() => store().setSubtitleTiming(clip.id, playhead(), Math.max(end, playhead() + 0.2))}>
            <ArrowLeftToLine size={13} aria-hidden="true" />
          </button>
        </div>
        <div className="ve-sub-timing-row">
          <span>End</span>
          <TimeField label="End time" value={end} onCommit={(v) => store().setSubtitleTiming(clip.id, Math.min(clip.start, v - 0.2), v)} />
          <button type="button" className="ve-icon-btn" title="End at playhead" aria-label="End at playhead" onClick={() => store().setSubtitleTiming(clip.id, Math.min(clip.start, playhead() - 0.2), playhead())}>
            <ArrowRightToLine size={13} aria-hidden="true" />
          </button>
        </div>
        <div className="ve-sub-timing-row">
          <span>Duration</span>
          <TimeField label="Duration" value={clip.duration} onCommit={(v) => store().setSubtitleTiming(clip.id, clip.start, clip.start + Math.max(0.2, v))} />
          <span />
        </div>
        <div className="ve-sub-timing-row">
          <span>Shift</span>
          <span className="ve-chips is-tight" role="group" aria-label="Shift">
            <button type="button" title="Move earlier" onClick={() => store().nudgeSubtitleLine(clip.id, -STEP)}>−{STEP}s</button>
            <button type="button" title="Move later" onClick={() => store().nudgeSubtitleLine(clip.id, STEP)}>+{STEP}s</button>
          </span>
          <span />
        </div>
      </div>
      <div className="ve-sub-lang">
        <span>Language</span>
        <span className="ve-chips is-tight" role="group" aria-label="Caption language">
          {LANGUAGES.map((l) => (
            <button key={l} type="button" className={language === l ? 'is-on' : ''} aria-pressed={language === l} onClick={() => store().updateClip(clip.id, { language: l })}>
              {LANGUAGE_LABELS[l]}
            </button>
          ))}
        </span>
        <button type="button" className="ve-link-btn" onClick={() => store().updateClip(clip.id, { language: detectLanguage(clip.text ?? '') })}>
          <Sparkles size={12} aria-hidden="true" /> Detect
        </button>
      </div>
      <KeyWord clip={clip} />
      <div className="ve-sub-nav">
        <button type="button" className="ve-secondary-btn is-sm" disabled={index <= 0} onClick={() => go(index - 1)} aria-label="Previous caption"><ChevronUp size={13} aria-hidden="true" /> Previous</button>
        <span>Caption {index + 1} of {lines.length}</span>
        <button type="button" className="ve-secondary-btn is-sm" disabled={index >= lines.length - 1} onClick={() => go(index + 1)} aria-label="Next caption">Next <ChevronDown size={13} aria-hidden="true" /></button>
      </div>
    </div>
  );
}

/**
 * The lines of a subtitles track, like Caption Studio's caption list: search, add at the playhead,
 * split, merge, duplicate, delete, exact timing, reading speed. Follows the playing line.
 */
export function SubtitleLines({ trackId, lines, onImport }: { trackId: string; lines: Clip[]; onImport: () => void }) {
  const store = useVideoEditorStore.getState;
  const selectedId = useVideoEditorStore((s) => s.selectedId);
  const playing = useVideoEditorStore((s) => s.playing);
  const playhead = useVideoEditorStore((s) => s.playhead);
  const playingId = useVideoEditorStore((s) => s.clips.find((c) => c.trackId === trackId && s.playhead >= c.start && s.playhead < clipEnd(c))?.id ?? null);
  const addToast = useToastStore((s) => s.addToast);
  const [query, setQuery] = useState('');
  const listRef = useRef<HTMLOListElement>(null);

  const rows = useMemo(() => {
    const q = query.trim().normalize('NFC').toLowerCase();
    const all = lines.map((clip, index) => ({ clip, index }));
    return q ? all.filter(({ clip }) => clip.text?.toLowerCase().includes(q)) : all;
  }, [lines, query]);

  // Keep the spoken line (or the selected one) in view, scrolling only the list.
  const followId = playing ? playingId : selectedId;
  useEffect(() => {
    const list = listRef.current;
    const row = followId ? list?.querySelector<HTMLElement>(`[data-id="${followId}"]`) : null;
    if (!list || !row) return;
    if (row.offsetTop < list.scrollTop || row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = row.offsetTop - list.clientHeight / 3;
    }
  }, [followId]);

  const add = () => {
    const at = store().playhead;
    const id = store().addSubtitleLine(trackId, at);
    if (!id) {
      addToast({ type: 'info', message: 'There is a line at the playhead already. Move the playhead to a gap between lines, then add.' });
      return;
    }
    // Type the new line's words straight away.
    requestAnimationFrame(() => listRef.current?.querySelector<HTMLTextAreaElement>(`[data-id="${id}"] textarea`)?.select());
  };

  const copyAll = async () => {
    try {
      await navigator.clipboard.writeText(toSrt(lines));
      addToast({ type: 'success', message: `Copied ${lines.length} lines (SRT). Correct them anywhere, then paste back with Import → “Update text only”.` });
    } catch {
      addToast({ type: 'error', message: 'Could not copy to the clipboard. Check the browser permission and try again.' });
    }
  };

  return (
    <>
      <div className="ve-sub-list-head">
        <h2 className="ve-panel-title">Lines ({lines.length})</h2>
        <button type="button" className="ve-secondary-btn is-sm" onClick={add} title="Add a line at the playhead">
          <Plus size={13} aria-hidden="true" /> Add
        </button>
        <button type="button" className="ve-secondary-btn is-sm" onClick={onImport} title="Import from an SRT / VTT file or pasted text">
          <Upload size={13} aria-hidden="true" /> Import
        </button>
        <button type="button" className="ve-secondary-btn is-sm" onClick={() => void copyAll()} disabled={lines.length === 0} title="Copy all lines with timings (SRT). Correct them anywhere, then paste back with Import.">
          <Copy size={13} aria-hidden="true" /> Copy all
        </button>
      </div>
      {lines.length > 0 && (
        <div className="ve-sub-search">
          <Search size={13} aria-hidden="true" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search captions…" aria-label="Search captions" />
          {query && <button type="button" className="ve-icon-btn" onClick={() => setQuery('')} aria-label="Clear search"><X size={12} /></button>}
        </div>
      )}
      {lines.length > 0 && <p className="ve-sub-meta">{query ? `${rows.length} of ${lines.length} captions` : `${lines.length} captions`}</p>}
      {lines.length === 0 ? (
        <div className="ve-sub-empty">
          <p className="ve-panel-hint">No captions yet. Add a caption at the playhead or import from text.</p>
          <div className="ve-field-row is-wrap">
            <button type="button" className="ve-secondary-btn is-sm" onClick={add}><Plus size={13} aria-hidden="true" /> Add caption</button>
            <button type="button" className="ve-secondary-btn is-sm" onClick={onImport}><Upload size={13} aria-hidden="true" /> Import text</button>
          </div>
        </div>
      ) : rows.length === 0 ? (
        <p className="ve-panel-hint">No captions match your search.</p>
      ) : (
        <ol className="ve-sub-list" ref={listRef}>
          {rows.map(({ clip: c, index: i }) => {
            const end = clipEnd(c);
            const cps = countGraphemes((c.text ?? '').trim()) / Math.max(0.1, c.duration);
            const selected = c.id === selectedId;
            const canSplit = playhead > c.start + 0.1 && playhead < end - 0.1;
            const isLast = i === lines.length - 1;
            return (
              <li key={c.id} data-id={c.id} className={`${c.id === playingId ? 'is-playing' : ''} ${selected ? 'is-selected' : ''}`}>
                <div className="ve-sub-row-head">
                  <span className="ve-sub-idx">{i + 1}</span>
                  <button type="button" className="ve-sub-time" onClick={() => { store().setPlayhead(c.start); store().select(c.id); }} title="Go to this line">
                    {formatTime(c.start)} → {formatTime(end)}
                  </button>
                  <span className="ve-sub-lang-tag">{LANGUAGE_LABELS[c.language ?? detectLanguage(c.text ?? '')]}</span>
                  {cps > MAX_CPS && (
                    <span className="ve-sub-warn" title={`Fast to read: ${cps.toFixed(1)} characters a second. Make the line longer or the text shorter.`}>
                      <AlertCircle size={12} aria-label="Fast to read" />
                    </span>
                  )}
                  <span className="ve-sub-actions">
                    <button type="button" className="ve-icon-btn" disabled={!canSplit} aria-label={`Split line ${i + 1} at the playhead`} title={canSplit ? 'Split at the playhead' : 'Put the playhead inside this line to split it'} onClick={() => store().splitSubtitleLine(c.id, store().playhead)}>
                      <Scissors size={13} aria-hidden="true" />
                    </button>
                    <button type="button" className="ve-icon-btn" disabled={isLast} aria-label={`Merge line ${i + 1} with the next`} title="Merge with the next line" onClick={() => store().mergeSubtitleWithNext(c.id)}>
                      <Combine size={13} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="ve-icon-btn"
                      aria-label={`Duplicate line ${i + 1}`}
                      title="Duplicate (after this line)"
                      onClick={() => !store().duplicateSubtitleLine(c.id) && addToast({ type: 'info', message: 'No room after this line. Make a gap before the next line first.' })}
                    >
                      <Copy size={13} aria-hidden="true" />
                    </button>
                    <button type="button" className="ve-icon-btn ve-sub-delete" aria-label={`Delete line ${i + 1}`} title="Delete line" onClick={() => { store().select(c.id); store().deleteSelected(); }}>
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  </span>
                </div>
                <textarea
                  key={`${c.id}-${c.text}`}
                  defaultValue={c.text}
                  rows={2}
                  dir="auto"
                  lang={c.language === 'en' ? 'en' : 'si'}
                  placeholder="Empty caption — type Sinhala or English"
                  aria-label={`Subtitle ${i + 1} at ${formatTime(c.start)}`}
                  onFocus={() => store().select(c.id)}
                  onBlur={(e) => e.target.value !== c.text && store().updateClip(c.id, { text: e.target.value })}
                />
                {selected && <CaptionDetails clip={c} index={i} lines={lines} />}
              </li>
            );
          })}
        </ol>
      )}
    </>
  );
}
