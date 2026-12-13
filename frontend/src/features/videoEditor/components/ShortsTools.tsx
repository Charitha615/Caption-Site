import { useMemo } from 'react';
import { Crop, Download, Eraser, Film, Play, Scissors, Search, Star, X } from 'lucide-react';
import { useToastStore } from '../../../stores/toastStore';
import { usePlan } from '../../../hooks/usePlan';
import { BRAND } from '../../../config/brand';
import { aiService, type Moment } from '../ai/aiService';
import { exportVideo, pickExportFormat, type ExportQuality } from '../exporter';
import { findFillers, fillerCuts, groupFillers, linesWithoutTimings, pickedByDefault, type FillerHit, type FillerKind } from '../fillers';
import { ASPECTS, formatTime, uid, type AspectRatio, type Clip, type Track } from '../model';
import { planReframe, reframeTargets } from '../reframe';
import { downloadBlob, fileBase } from '../sources';
import { cutToRange, hookClip, mergeRanges, totalDuration, useVideoEditorStore, withPlans } from '../store';
import { useTaskState } from '../tasks';
import { Spin, useSubtitleTrackId, useTask, useTranscript } from './aiToolsShared';

const LENGTHS = [
  { id: 'short', label: '15–30 sec', min: 15, max: 30 },
  { id: 'medium', label: '30–60 sec', min: 30, max: 60 },
  { id: 'long', label: '60–90 sec', min: 60, max: 90 },
] as const;
type LengthId = (typeof LENGTHS)[number]['id'];

/** A running Short job: which moment, what it is doing and how far along it is (0 … 1). */
interface ShortJob {
  index: number;
  stage: 'reframe' | 'export';
  progress: number;
}

const SHORT_ASPECT: AspectRatio = '9:16';

const cancelled = () => new DOMException('Cancelled', 'AbortError');

/**
 * Long video to Shorts: the AI picks moments that work on their own, each with a hook line. A
 * moment can be opened as the timeline (cut, made 9:16 and reframed on the speaker, one undo step)
 * or exported straight to an MP4 without touching the timeline, one by one or all at once.
 */
export function Shorts() {
  const transcript = useTranscript();
  const clips = useVideoEditorStore((s) => s.clips);
  const plan = usePlan();
  const addToast = useToastStore((s) => s.addToast);
  const [count, setCount] = useTaskState('ai.Shorts.count', 3);
  const [length, setLength] = useTaskState<LengthId>('ai.Shorts.length', 'medium');
  const [moments, setMoments] = useTaskState<Moment[]>('ai.Shorts.moments', []);
  /** The clips the moments were found on: other clips mean the times no longer fit. */
  const [basis, setBasis] = useTaskState<Clip[] | null>('ai.Shorts.basis', null);
  const [reframe, setReframe] = useTaskState('ai.Shorts.reframe', true);
  const [withHook, setWithHook] = useTaskState('ai.Shorts.withHook', true);
  const [job, setJob] = useTaskState<ShortJob | null>('ai.Shorts.job', null);
  const [controller, setController] = useTaskState<AbortController | null>('ai.Shorts.controller', null);
  const { busy, run } = useTask('ai.Shorts');
  const stale = moments.length > 0 && basis !== clips;
  const quality = Math.min(1080, plan.features.max_export_height) as ExportQuality;

  const find = () => run('shorts', async () => {
    const range = LENGTHS.find((l) => l.id === length)!;
    const found = await aiService.highlights(transcript, count, { min: range.min, max: range.max });
    setMoments([...found].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)));
    setBasis(useVideoEditorStore.getState().clips);
  });

  const setHook = (i: number, hook: string) => setMoments(moments.map((m, j) => (j === i ? { ...m, hook } : m)));

  /** Runs `fn` with a fresh cancel signal, stopping playback first. */
  const withSignal = async (fn: (signal: AbortSignal) => Promise<void>) => {
    useVideoEditorStore.getState().setPlaying(false);
    const ctrl = new AbortController();
    setController(ctrl);
    try {
      await fn(ctrl.signal);
    } finally {
      setController(null);
      setJob(null);
    }
  };

  const open = (i: number) => run('openShort', () => withSignal(async (signal) => {
    const m = moments[i]!;
    const s = useVideoEditorStore.getState();
    const range: [number, number] = [m.start, m.end];
    const plans = reframe
      ? await planReframe(cutToRange(s.clips, range), s.media, SHORT_ASPECT, (progress) => setJob({ index: i, stage: 'reframe', progress }), signal)
      : {};
    if (signal.aborted) throw cancelled();
    if (useVideoEditorStore.getState().clips !== basis) throw new Error('The timeline changed while the Short was being made. Find Shorts again.');
    s.makeShort(range, reframe ? SHORT_ASPECT : s.aspect, plans, withHook ? m.hook : undefined);
    setMoments([]);
    setBasis(null);
    addToast({ type: 'success', message: 'Your Short is on the timeline. Export it as usual, or press Ctrl+Z to get the full video back.' });
  }));

  const exportShorts = (indexes: number[]) => run('exportShorts', () => withSignal(async (signal) => {
    const format = pickExportFormat();
    if (!format) throw new Error('This browser can’t record video. Try the latest Chrome, Edge or Firefox.');
    const s = useVideoEditorStore.getState();
    for (const i of indexes) {
      if (signal.aborted) throw cancelled();
      const m = moments[i]!;
      let shortClips = cutToRange(s.clips, [m.start, m.end]);
      let tracks: Track[] = s.tracks;
      if (reframe) {
        const plans = await planReframe(shortClips, s.media, SHORT_ASPECT, (progress) => setJob({ index: i, stage: 'reframe', progress }), signal);
        shortClips = withPlans(shortClips, plans);
      }
      if (withHook && m.hook?.trim()) {
        const hookTrack: Track = { id: uid('track'), kind: 'text', name: 'Hook', muted: false, hidden: false };
        tracks = [hookTrack, ...tracks];
        shortClips = [...shortClips, hookClip(hookTrack.id, m.hook.trim(), totalDuration(shortClips))];
      }
      setJob({ index: i, stage: 'export', progress: 0 });
      const blob = await exportVideo({
        aspect: reframe ? SHORT_ASPECT : s.aspect,
        quality,
        fps: 30,
        tracks,
        clips: shortClips,
        media: s.media,
        format,
        signal,
        watermark: plan.features.watermark ? BRAND.titleName : undefined,
        onProgress: (progress) => setJob({ index: i, stage: 'export', progress }),
      });
      downloadBlob(blob, `${fileBase(s.name)}-short-${i + 1}-${fileBase(m.title).slice(0, 40)}.${format.extension}`);
    }
    addToast({ type: 'success', message: indexes.length === 1 ? 'Your Short is downloading.' : `${indexes.length} Shorts exported. Check your downloads.` });
  }));

  const total = moments.reduce((n, m) => n + (m.end - m.start), 0);
  const working = busy !== null;

  if (transcript.length === 0) {
    return <div className="ve-recorder"><p className="ve-panel-hint">Generate subtitles first: Shorts are picked from what is said.</p></div>;
  }

  return (
    <div className="ve-recorder">
      <div className="ve-field-row">
        <select className="ve-select" value={count} disabled={working} onChange={(e) => setCount(Number(e.target.value))} aria-label="How many Shorts">
          {[1, 3, 5, 8].map((n) => <option key={n} value={n}>{n} Short{n > 1 ? 's' : ''}</option>)}
        </select>
        <select className="ve-select" value={length} disabled={working} onChange={(e) => setLength(e.target.value as LengthId)} aria-label="Length of each Short">
          {LENGTHS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </select>
      </div>
      <button type="button" className="ve-secondary-btn" disabled={working} onClick={() => void find()}>
        <Spin on={busy === 'shorts'} icon={<Search size={14} aria-hidden="true" />} /> {busy === 'shorts' ? 'Finding the best moments…' : 'Find Shorts'}
      </button>
      <label className="ve-field is-inline">
        <input type="checkbox" checked={reframe} disabled={working} onChange={(e) => setReframe(e.target.checked)} />
        <span>Make them 9:16 and follow the speaker</span>
      </label>
      <label className="ve-field is-inline">
        <input type="checkbox" checked={withHook} disabled={working} onChange={(e) => setWithHook(e.target.checked)} />
        <span>Show the hook at the top for the first 3 seconds</span>
      </label>

      {stale && (
        <p className="ve-panel-hint is-warning">
          The timeline changed since these were found, so their times may be off. Undo back to the full video or find Shorts again.
        </p>
      )}

      {moments.length > 0 && (
        <>
          <ul className="ve-shorts" aria-label="Shorts found">
            {moments.map((m, i) => {
              const mine = job?.index === i;
              return (
                <li key={`${m.start}-${m.end}`} className="ve-short">
                  <div className="ve-short-head">
                    <button type="button" className="ve-icon-btn" disabled={stale} onClick={() => { useVideoEditorStore.getState().setPlayhead(m.start); useVideoEditorStore.getState().setPlaying(true); }} aria-label={`Play ${m.title}`}>
                      <Play size={14} aria-hidden="true" />
                    </button>
                    <strong title={m.reason}>{m.title}</strong>
                    {m.score !== undefined && <span className="ve-short-score" title="How well it should do on its own"><Star size={12} aria-hidden="true" /> {m.score}/10</span>}
                  </div>
                  <span className="ve-short-meta">{formatTime(m.start, false)}–{formatTime(m.end, false)} · {Math.round(m.end - m.start)}s{m.reason ? ` · ${m.reason}` : ''}</span>
                  {withHook && (
                    <input className="ve-input" value={m.hook ?? ''} maxLength={120} disabled={working} placeholder="Hook text (optional)" aria-label={`Hook for ${m.title}`} onChange={(e) => setHook(i, e.target.value)} />
                  )}
                  {mine && job ? (
                    <div className="ve-progress" role="progressbar" aria-label={job.stage === 'reframe' ? 'Following the speaker' : 'Exporting'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(job.progress * 100)}>
                      <span style={{ width: `${job.progress * 100}%` }} />
                    </div>
                  ) : null}
                  {mine && job && <p className="ve-panel-hint">{job.stage === 'reframe' ? 'Following the speaker…' : 'Recording the Short…'} {Math.round(job.progress * 100)}%</p>}
                  <div className="ve-field-row">
                    <button type="button" className="ve-secondary-btn is-sm" disabled={working || stale} onClick={() => void open(i)}>
                      <Film size={14} aria-hidden="true" /> Open as Short
                    </button>
                    <button type="button" className="ve-secondary-btn is-sm" disabled={working || stale} onClick={() => void exportShorts([i])}>
                      <Download size={14} aria-hidden="true" /> Export
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          {working && controller ? (
            <button type="button" className="ve-secondary-btn" onClick={() => controller.abort()}><X size={14} aria-hidden="true" /> Stop</button>
          ) : (
            <button type="button" className="ve-export" disabled={working || stale} onClick={() => void exportShorts(moments.map((_, i) => i))}>
              <Download size={16} aria-hidden="true" /> Export all {moments.length} ({formatTime(total, false)} of recording)
            </button>
          )}
          <button
            type="button"
            className="ve-secondary-btn"
            disabled={working || stale}
            onClick={() => {
              const keep = mergeRanges(moments.map((m) => [m.start, m.end]));
              const cut: [number, number][] = [];
              let cursor = 0;
              for (const [a, b] of keep) {
                if (a > cursor) cut.push([cursor, a]);
                cursor = b;
              }
              const end = totalDuration(useVideoEditorStore.getState().clips);
              if (cursor < end) cut.push([cursor, end]);
              useVideoEditorStore.getState().removeRanges(cut);
              setMoments([]);
              setBasis(null);
            }}
          >
            <Scissors size={14} aria-hidden="true" /> Keep all as one highlight reel
          </button>
          <p className="ve-panel-hint">
            Exports are recorded as they play ({quality}p), so keep this tab in front. Each Short downloads as its own file.
          </p>
        </>
      )}
    </div>
  );
}

/** Auto-reframe: change the frame shape and keep the speaker in view. */
export function Reframe() {
  const aspect = useVideoEditorStore((s) => s.aspect);
  const clips = useVideoEditorStore((s) => s.clips);
  const media = useVideoEditorStore((s) => s.media);
  const selected = useVideoEditorStore((s) => s.clips.find((c) => c.id === s.selectedId && c.kind === 'video'));
  const addToast = useToastStore((s) => s.addToast);
  const [target, setTarget] = useTaskState<AspectRatio>('ai.Reframe.target', aspect === '9:16' ? '16:9' : '9:16');
  const [onlySelected, setOnlySelected] = useTaskState('ai.Reframe.onlySelected', false);
  const [progress, setProgress] = useTaskState('ai.Reframe.progress', 0);
  const [controller, setController] = useTaskState<AbortController | null>('ai.Reframe.controller', null);
  const { busy, run } = useTask('ai.Reframe');
  const count = useMemo(() => reframeTargets(onlySelected && selected ? [selected] : clips, media, target).length, [onlySelected, selected, clips, media, target]);

  const go = () => run('reframe', async () => {
    const s = useVideoEditorStore.getState();
    s.setPlaying(false);
    const ctrl = new AbortController();
    setController(ctrl);
    try {
      const before = s.clips;
      const plans = await planReframe(onlySelected && selected ? s.clips.filter((c) => c.id === selected.id) : s.clips, s.media, target, setProgress, ctrl.signal);
      if (ctrl.signal.aborted) throw cancelled();
      if (useVideoEditorStore.getState().clips !== before) throw new Error('The timeline changed while reframing. Please try again.');
      useVideoEditorStore.getState().applyReframe(target, plans);
      const n = Object.keys(plans).length;
      addToast({ type: 'success', message: `Frame is now ${target}${n ? `, with ${n} ${n === 1 ? 'clip' : 'clips'} following the speaker` : ''}. Undo with Ctrl+Z.` });
    } finally {
      setController(null);
      setProgress(0);
    }
  });

  return (
    <div className="ve-recorder">
      <div className="ve-chips" role="group" aria-label="New frame shape">
        {ASPECTS.map((a) => (
          <button key={a.value} type="button" className={target === a.value ? 'is-on' : ''} aria-pressed={target === a.value} disabled={busy !== null} onClick={() => setTarget(a.value)}>
            {a.label}
          </button>
        ))}
      </div>
      {selected && (
        <label className="ve-field is-inline">
          <input type="checkbox" checked={onlySelected} disabled={busy !== null} onChange={(e) => setOnlySelected(e.target.checked)} />
          <span>Only the selected clip</span>
        </label>
      )}
      {busy ? (
        <>
          <div className="ve-progress" role="progressbar" aria-label="Following the speaker" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
            <span style={{ width: `${progress * 100}%` }} />
          </div>
          <button type="button" className="ve-secondary-btn" onClick={() => controller?.abort()}><X size={14} aria-hidden="true" /> Stop ({Math.round(progress * 100)}%)</button>
        </>
      ) : (
        <button type="button" className="ve-export" disabled={count === 0 && target === aspect} onClick={() => void go()}>
          <Crop size={16} aria-hidden="true" /> {count > 0 ? `Reframe ${count} ${count === 1 ? 'clip' : 'clips'} to ${target}` : `Change the frame to ${target}`}
        </button>
      )}
      <p className="ve-panel-hint">
        {count > 0
          ? 'Fills the new frame and moves with the person speaking. It holds still while they stay in view, so it looks like a real camera.'
          : target === aspect ? 'Every video already fits this frame.' : 'No video needs reframing for this shape.'}
      </p>
    </div>
  );
}

const KIND_LABEL: Record<FillerKind, string> = { sound: 'Sound', word: 'Filler word', repeat: 'Repeated' };
const groupId = (g: { kind: FillerKind; key: string }) => `${g.kind}:${g.key}`;

/** Filler words: cut "um", "අ…", "ම්ම්" (and, if picked, "like" or repeats) out of the video and the subtitles. */
export function Fillers() {
  const trackId = useSubtitleTrackId();
  const clips = useVideoEditorStore((s) => s.clips);
  const lines = useMemo(() => clips.filter((c) => c.trackId === trackId).sort((a, b) => a.start - b.start), [clips, trackId]);
  const addToast = useToastStore((s) => s.addToast);
  const [hits, setHits] = useTaskState<FillerHit[] | null>('ai.Fillers.hits', null);
  const [basis, setBasis] = useTaskState<Clip[] | null>('ai.Fillers.basis', null);
  const [picked, setPicked] = useTaskState<string[]>('ai.Fillers.picked', []);
  const groups = useMemo(() => groupFillers(hits ?? []), [hits]);
  const untimed = useMemo(() => linesWithoutTimings(lines), [lines]);
  const stale = hits !== null && basis !== clips;
  const chosen = (hits ?? []).filter((h) => picked.includes(groupId(h)));
  const seconds = chosen.reduce((n, h) => n + (h.end - h.start), 0);

  const find = () => {
    const found = findFillers(lines);
    setHits(found);
    setBasis(clips);
    setPicked(groupFillers(found).filter((g) => pickedByDefault(g.kind)).map(groupId));
  };

  const cut = () => {
    const { words, ranges } = fillerCuts(chosen, lines);
    useVideoEditorStore.getState().setPlaying(false);
    useVideoEditorStore.getState().removeWords(words, ranges);
    addToast({ type: 'success', message: `Removed ${chosen.length} filler ${chosen.length === 1 ? 'word' : 'words'} (${seconds.toFixed(1)}s). Undo with Ctrl+Z.` });
    setHits(null);
    setBasis(null);
  };

  if (!trackId || lines.length === 0) {
    return <div className="ve-recorder"><p className="ve-panel-hint">Generate subtitles first: fillers are found with the timing of each spoken word.</p></div>;
  }

  return (
    <div className="ve-recorder">
      <button type="button" className="ve-secondary-btn" onClick={find}>
        <Search size={14} aria-hidden="true" /> {hits ? 'Look again' : 'Find filler words'}
      </button>
      {stale && <p className="ve-panel-hint is-warning">The timeline changed since the search. Look again before cutting.</p>}
      {hits && !stale && (groups.length === 0 ? (
        <p className="ve-panel-hint">No filler words found. AI subtitles sometimes leave out “um” and “අ”, so a few may still be in the sound.</p>
      ) : (
        <>
          <ul className="ve-filler-list" aria-label="Filler words found">
            {groups.map((g) => {
              const id = groupId(g);
              const first = hits.find((h) => groupId(h) === id)!;
              return (
                <li key={id}>
                  <label className="ve-field is-inline">
                    <input type="checkbox" checked={picked.includes(id)} onChange={(e) => setPicked(e.target.checked ? [...picked, id] : picked.filter((p) => p !== id))} />
                    <span><b>{first.text.replace(/[.,!?…]+$/, '')}</b> ×{g.count} <small>{KIND_LABEL[g.kind]} · {g.seconds.toFixed(1)}s</small></span>
                  </label>
                  <button type="button" className="ve-icon-btn" onClick={() => useVideoEditorStore.getState().setPlayhead(Math.max(0, first.start - 1))} aria-label={`Go to the first “${g.key}”`}>
                    <Play size={12} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
          {groups.some((g) => g.kind === 'repeat') && (
            <p className="ve-panel-hint">Repeated words are not picked by default: Sinhala often repeats words on purpose (හෙමින් හෙමින්).</p>
          )}
          <button type="button" className="ve-export" disabled={chosen.length === 0} onClick={cut}>
            <Eraser size={16} aria-hidden="true" /> Cut {chosen.length} {chosen.length === 1 ? 'filler' : 'fillers'} ({seconds.toFixed(1)}s)
          </button>
        </>
      ))}
      {untimed > 0 && <p className="ve-panel-hint">{untimed} {untimed === 1 ? 'line has' : 'lines have'} no word timings (typed or edited), so {untimed === 1 ? 'it is' : 'they are'} skipped.</p>}
      <p className="ve-panel-hint">Cuts each word from every track at once, so the picture, sound and subtitles stay in sync.</p>
    </div>
  );
}
