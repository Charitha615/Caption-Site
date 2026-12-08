import { useEffect, useRef, useState } from 'react';
import { AudioWaveform, Link2, Loader2, Mic2, MessagesSquare, Plus, Scissors, Sparkles, Star, Trash2, Type, Wand2, X } from 'lucide-react';
import { useToastStore } from '../../../stores/toastStore';
import {
  BUILT_IN_VOICES, aiErrorMessage, aiService, type DialogueSpeaker, type Moment, type TextLanguage, type VoiceOption,
} from '../ai/aiService';
import { MAX_CAST, makeDialogue, parseScript, splitDialogue } from '../ai/dialogue';
import { cleanClipAudio } from '../ai/cleanAudio';
import { makeVoiceOver, splitSpeechText, type VoiceOverProgress } from '../ai/voiceOver';
import { DEFAULT_SILENCE, SPEECH_RATE, findSilences, mixTimeline } from '../ai/timelineAudio';
import { clipEnd, formatTime } from '../model';
import { mergeRanges, totalDuration, useVideoEditorStore } from '../store';
import { useImportFiles } from '../useImportFiles';
import { Link } from 'react-router-dom';
import { usePlan } from '../../../hooks/usePlan';
import { ExpressionPicker, StylePicker, VoiceSelect } from './VoicePicker';
import { KeepAlive } from './KeepAlive';
import { awayAction, trackTask, useTaskState } from '../tasks';

const LANGUAGES: { value: TextLanguage; label: string }[] = [
  { value: 'si', label: 'Sinhala' },
  { value: 'en', label: 'English' },
  { value: 'ta', label: 'Tamil' },
];

/** What each job is called while it runs (the app shows it outside the editor too). */
const TASK_LABELS: Record<string, string> = {
  dialogue: 'Making a conversation voice-over',
  voice: 'Making a voice-over',
  find: 'Finding pauses',
  clean: 'Removing noise',
  script: 'Writing a script',
  titles: 'Suggesting titles',
  highlights: 'Finding highlights',
};

/**
 * Runs one job at a time and shows its error as a toast. The job and its "busy" state live in the
 * task store under `scope`, so it carries on when the panel or the editor page is closed.
 */
function useTask(scope: string) {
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

const Spin = ({ on, icon }: { on: boolean; icon: React.ReactNode }) => (on ? <Loader2 size={14} className="ve-spin" aria-hidden="true" /> : <>{icon}</>);

/** Everything said in the visible subtitles, for titles and highlights. */
function useTranscript() {
  const tracks = useVideoEditorStore((s) => s.tracks);
  const clips = useVideoEditorStore((s) => s.clips);
  const track = tracks.find((t) => t.subtitles && !t.hidden) ?? tracks.find((t) => t.subtitles);
  return track
    ? clips.filter((c) => c.trackId === track.id && c.text?.trim()).sort((a, b) => a.start - b.start).map((c) => ({ start: c.start, end: clipEnd(c), text: c.text!.trim() }))
    : [];
}

/** The voice list from the server (AI Studio's catalogue), loaded once. */
let voiceList: Promise<VoiceOption[]> | null = null;
function useVoices(): VoiceOption[] {
  const [voices, setVoices] = useState<VoiceOption[]>(BUILT_IN_VOICES);
  useEffect(() => {
    let alive = true;
    voiceList ??= aiService.voices().catch(() => {
      voiceList = null;
      return BUILT_IN_VOICES;
    });
    void voiceList.then((v) => alive && setVoices(v));
    return () => {
      alive = false;
    };
  }, []);
  return voices;
}

/** Inserts `insert` at the textarea's cursor and puts the cursor after it. */
function insertAtCursor(el: HTMLTextAreaElement | null, text: string, setText: (t: string) => void, insert: string) {
  const at = el?.selectionStart ?? text.length;
  const end = el?.selectionEnd ?? at;
  setText(`${text.slice(0, at)}${insert}${text.slice(end)}`);
  requestAnimationFrame(() => {
    el?.focus();
    el?.setSelectionRange(at + insert.length, at + insert.length);
  });
}

/** Voices given to new characters, so each one sounds different by default. */
const CAST_VOICES = ['Puck', 'Kore', 'Charon', 'Leda', 'Fenrir', 'Aoede'];

function newCharacter(cast: DialogueSpeaker[]): DialogueSpeaker {
  const used = new Set(cast.map((c) => c.voice));
  let n = cast.length + 1;
  while (cast.some((c) => c.name === `Character ${n}`)) n++;
  return { name: `Character ${n}`, voice: CAST_VOICES.find((v) => !used.has(v)) ?? 'Kore', style: '' };
}

/** A conversation voice-over: a cast with their own voices, and a "Name: line" script. */
function Conversation({ voices }: { voices: VoiceOption[] }) {
  const [cast, setCast] = useTaskState<DialogueSpeaker[]>('ai.Conversation.cast', [
    { name: 'Host', voice: 'Puck', style: '' },
    { name: 'Guest', voice: 'Kore', style: '' },
  ]);
  const [script, setScript] = useTaskState('ai.Conversation.script', '');
  const { busy, run } = useTask('ai.Conversation');
  const { importFiles } = useImportFiles();
  const scriptRef = useRef<HTMLTextAreaElement>(null);
  const [progress, setProgress] = useTaskState<VoiceOverProgress | null>('ai.Conversation.progress', null);

  const parsed = parseScript(script, cast);
  const parts = splitDialogue(parsed.turns).length;
  const names = cast.map((c) => c.name.trim());
  const nameProblem = names.some((n) => !n)
    ? 'Give every character a name.'
    : new Set(names.map((n) => n.toLocaleLowerCase())).size < names.length ? 'Each character needs a different name.' : null;

  const update = (i: number, patch: Partial<DialogueSpeaker>) => setCast(cast.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  /** Starts a new line for this character at the cursor. */
  const addLineFor = (name: string) => {
    const at = scriptRef.current?.selectionStart ?? script.length;
    const before = script.slice(0, at);
    insertAtCursor(scriptRef.current, script, setScript, `${before && !before.endsWith('\n') ? '\n' : ''}${name}: `);
  };

  const generate = () => run('dialogue', async () => {
    let blob: Blob;
    try {
      blob = await makeDialogue(cast.map((c) => ({ ...c, name: c.name.trim() })), parsed.turns, setProgress);
    } finally {
      setProgress(null);
    }
    const at = useVideoEditorStore.getState().playhead;
    const who = [...new Set(parsed.turns.map((t) => t.speaker))].slice(0, 3).join(' & ');
    const [id] = await importFiles([new File([blob], `AI conversation ${who} ${new Date().toTimeString().slice(0, 5)}.wav`, { type: 'audio/wav' })]);
    if (id) useVideoEditorStore.getState().addMediaClip(id, { start: at, freeTrack: true });
  });

  return (
    <>
      <div className="ve-cast" role="list" aria-label="Characters">
        {cast.map((c, i) => (
          <div className="ve-cast-row" role="listitem" key={i}>
            <div className="ve-cast-head">
              <input
                className="ve-input"
                value={c.name}
                maxLength={40}
                onChange={(e) => update(i, { name: e.target.value.replace(/[:：\n]/g, '') })}
                aria-label={`Character ${i + 1} name`}
                placeholder="Name"
              />
              <StylePicker value={c.style ?? ''} onChange={(style) => update(i, { style })} />
              <button type="button" className="ve-icon-btn" disabled={cast.length <= 1} onClick={() => setCast(cast.filter((_, j) => j !== i))} aria-label={`Remove ${c.name || 'character'}`}>
                <Trash2 size={14} aria-hidden="true" />
              </button>
            </div>
            <VoiceSelect voices={voices} value={c.voice} onChange={(voice) => update(i, { voice })} />
          </div>
        ))}
        {cast.length < MAX_CAST && (
          <button type="button" className="ve-secondary-btn" onClick={() => setCast([...cast, newCharacter(cast)])}>
            <Plus size={14} aria-hidden="true" /> Add character
          </button>
        )}
      </div>
      {nameProblem && <p className="ve-panel-hint is-warning">{nameProblem}</p>}
      <label className="ve-field">
        <span>Script: one line per turn, as <code>Name: what they say</code></span>
        <textarea
          ref={scriptRef}
          rows={7}
          value={script}
          onChange={(e) => setScript(e.target.value)}
          placeholder={`${cast[0]?.name || 'Host'}: ආයුබෝවන්! අද අපි කතා කරමු…\n${cast[1]?.name || 'Guest'}: Hi! Thanks for having me.`}
        />
      </label>
      <div className="ve-voice-bar">
        <div className="ve-chips" aria-label="Start a line for">
          {cast.filter((c) => c.name.trim()).map((c, i) => (
            <button type="button" key={i} onClick={() => addLineFor(c.name.trim())}>+ {c.name.trim()}</button>
          ))}
        </div>
        <ExpressionPicker onInsert={(tag) => insertAtCursor(scriptRef.current, script, setScript, `${tag} `)} />
      </div>
      {parsed.orphanText && <p className="ve-panel-hint is-warning">The first lines have no speaker, so they are skipped. Start them with a name, like <code>{cast[0]?.name || 'Host'}:</code></p>}
      {parsed.unknownNames.length > 0 && (
        <p className="ve-panel-hint is-warning">
          Not in the cast: {parsed.unknownNames.map((n) => `“${n}”`).join(', ')}. Those lines are read as part of the line above. Add the character, or check the spelling.
        </p>
      )}
      <button type="button" className="ve-secondary-btn" disabled={parsed.turns.length === 0 || nameProblem !== null || busy !== null} onClick={() => void generate()}>
        <Spin on={busy === 'dialogue'} icon={<MessagesSquare size={14} aria-hidden="true" />} /> {busy === 'dialogue' && progress && progress.total > 1
          ? `Making the conversation… part ${Math.min(progress.done + 1, progress.total)} of ${progress.total}`
          : busy ? 'Making the conversation…' : 'Make conversation at the playhead'}
      </button>
      {!busy && parsed.turns.length > 0 && (
        <p className="ve-panel-hint">
          {parsed.turns.length} {parsed.turns.length === 1 ? 'line' : 'lines'}
          {parts > 1 ? `, spoken in ${parts} parts (two voices at a time) and joined into one clip.` : '.'}
        </p>
      )}
    </>
  );
}

function VoiceOver({ text, setText }: { text: string; setText: (t: string) => void }) {
  const [mode, setMode] = useTaskState<'single' | 'conversation'>('ai.VoiceOver.mode', 'single');
  const voices = useVoices();
  return (
    <div className="ve-recorder">
      <div className="ve-chips" role="group" aria-label="Voice-over type">
        <button type="button" className={mode === 'single' ? 'is-on' : ''} aria-pressed={mode === 'single'} onClick={() => setMode('single')}>Single voice</button>
        <button type="button" className={mode === 'conversation' ? 'is-on' : ''} aria-pressed={mode === 'conversation'} onClick={() => setMode('conversation')}>Conversation</button>
      </div>
      {mode === 'single' ? <SingleVoice voices={voices} text={text} setText={setText} /> : <Conversation voices={voices} />}
    </div>
  );
}

function SingleVoice({ voices, text, setText }: { voices: VoiceOption[]; text: string; setText: (t: string) => void }) {
  const [voice, setVoice] = useTaskState('ai.SingleVoice.voice', 'Kore');
  const [style, setStyle] = useTaskState('ai.SingleVoice.style', '');
  const { busy, run } = useTask('ai.SingleVoice');
  const { importFiles } = useImportFiles();
  const textRef = useRef<HTMLTextAreaElement>(null);
  const current = voices.find((v) => v.id === voice);
  const [progress, setProgress] = useTaskState<VoiceOverProgress | null>('ai.SingleVoice.progress', null);
  const parts = splitSpeechText(text).length;

  const generate = () => run('voice', async () => {
    let blob: Blob;
    try {
      blob = await makeVoiceOver(text, voice, style.trim(), setProgress);
    } finally {
      setProgress(null);
    }
    const at = useVideoEditorStore.getState().playhead;
    const [id] = await importFiles([new File([blob], `AI voice ${current?.name ?? voice} ${new Date().toTimeString().slice(0, 5)}.wav`, { type: 'audio/wav' })]);
    if (id) useVideoEditorStore.getState().addMediaClip(id, { start: at, freeTrack: true });
  });

  /** Puts a sound tag where the cursor is. */
  const insertTag = (tag: string) => insertAtCursor(textRef.current, text, setText, `${tag} `);

  return (
    <>
      <label className="ve-field">
        <span>What should the voice say?</span>
        <textarea ref={textRef} rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="ආයුබෝවන්! අද අපි බලමු…" />
      </label>
      <div className="ve-voice-bar">
        <StylePicker value={style} onChange={setStyle} />
        <ExpressionPicker onInsert={insertTag} />
      </div>
      <VoiceSelect voices={voices} value={voice} onChange={setVoice} />
      <button type="button" className="ve-secondary-btn" disabled={!text.trim() || busy !== null} onClick={() => void generate()}>
        <Spin on={busy === 'voice'} icon={<Mic2 size={14} aria-hidden="true" />} /> {busy === 'voice' && progress && progress.total > 1
          ? `Making the voice… part ${Math.min(progress.done + 1, progress.total)} of ${progress.total}`
          : busy ? 'Making the voice…' : 'Make voice-over at the playhead'}
      </button>
      {parts > 1 && !busy && <p className="ve-panel-hint">Long text: it is spoken in {parts} parts and joined into one voice-over.</p>}
      <p className="ve-panel-hint">Speaks Sinhala, English, Tamil and 100+ more languages, including mixed Sinhala and English. Emoji are skipped.</p>
    </>
  );
}

function SilenceRemoval() {
  const [threshold, setThreshold] = useTaskState('ai.SilenceRemoval.threshold', DEFAULT_SILENCE.thresholdDb);
  const [minSilence, setMinSilence] = useTaskState('ai.SilenceRemoval.minSilence', DEFAULT_SILENCE.minSilence);
  const [found, setFound] = useTaskState<[number, number][] | null>('ai.SilenceRemoval.found', null);
  const { busy, run } = useTask('ai.SilenceRemoval');
  const addToast = useToastStore((s) => s.addToast);
  const find = () => run('find', async () => {
    const s = useVideoEditorStore.getState();
    s.setPlaying(false);
    const samples = await mixTimeline(s.clips, s.tracks, s.media);
    setFound(findSilences(samples, SPEECH_RATE, { ...DEFAULT_SILENCE, thresholdDb: threshold, minSilence }));
  });
  const seconds = found ? found.reduce((n, [a, b]) => n + b - a, 0) : 0;
  return (
    <div className="ve-recorder">
      <label className="ve-field">
        <span>Quieter than <b>{threshold} dB</b></span>
        <input type="range" min={-60} max={-20} value={threshold} onChange={(e) => { setThreshold(Number(e.target.value)); setFound(null); }} />
      </label>
      <label className="ve-field">
        <span>Pauses longer than <b>{minSilence.toFixed(1)}s</b></span>
        <input type="range" min={0.3} max={3} step={0.1} value={minSilence} onChange={(e) => { setMinSilence(Number(e.target.value)); setFound(null); }} />
      </label>
      <button type="button" className="ve-secondary-btn" disabled={busy !== null} onClick={() => void find()}>
        <Spin on={busy === 'find'} icon={<AudioWaveform size={14} aria-hidden="true" />} /> Find pauses
      </button>
      {found && (found.length === 0 ? (
        <p className="ve-panel-hint">No pauses that long. Try a higher dB value or shorter pauses.</p>
      ) : (
        <button
          type="button"
          className="ve-export"
          onClick={() => {
            useVideoEditorStore.getState().removeRanges(found);
            addToast({ type: 'success', message: `Removed ${found.length} pauses (${seconds.toFixed(1)}s). Undo with Ctrl+Z.` });
            setFound(null);
          }}
        >
          <Scissors size={16} aria-hidden="true" /> Cut {found.length} pauses ({seconds.toFixed(1)}s)
        </button>
      ))}
      <p className="ve-panel-hint">Cuts the quiet parts from every track at once, so pictures, sound and subtitles stay in sync.</p>
    </div>
  );
}

function NoiseRemoval() {
  const clip = useVideoEditorStore((s) => s.clips.find((c) => c.id === s.selectedId));
  const [strength, setStrength] = useTaskState('ai.NoiseRemoval.strength', 0.7);
  const [progress, setProgress] = useTaskState('ai.NoiseRemoval.progress', 0);
  const { busy, run } = useTask('ai.NoiseRemoval');
  const { importFiles } = useImportFiles();
  const addToast = useToastStore((s) => s.addToast);
  const usable = clip && (clip.kind === 'video' || clip.kind === 'audio');

  const clean = () => run('clean', async () => {
    let s = useVideoEditorStore.getState();
    s.setPlaying(false);
    let target = s.clips.find((c) => c.id === s.selectedId)!;
    // A video's sound is cleaned on its own track.
    if (target.kind === 'video') {
      s.detachAudio(target.id);
      s = useVideoEditorStore.getState();
      target = s.clips.find((c) => c.id === s.selectedId)!;
    }
    const item = s.media.find((m) => m.id === target.mediaId);
    if (!item) throw new Error('The media for this clip is missing.');
    setProgress(0);
    const file = await cleanClipAudio(target, item, strength, setProgress);
    const [id] = await importFiles([file]);
    if (!id) return;
    // The cleaned file starts where the clip did.
    useVideoEditorStore.getState().replaceClipMedia(target.id, id, 0);
    addToast({ type: 'success', message: 'Noise removed. The original stays in your media.' });
  });

  return (
    <div className="ve-recorder">
      <label className="ve-field">
        <span>Strength <b>{Math.round(strength * 100)}%</b></span>
        <input type="range" min={0.2} max={1} step={0.05} value={strength} onChange={(e) => setStrength(Number(e.target.value))} />
      </label>
      <button type="button" className="ve-secondary-btn" disabled={!usable || busy !== null} onClick={() => void clean()}>
        <Spin on={busy === 'clean'} icon={<Wand2 size={14} aria-hidden="true" />} /> {busy ? `Cleaning… ${Math.round(progress * 100)}%` : 'Remove background noise'}
      </button>
      <p className="ve-panel-hint">
        {usable ? 'Learns the steady background (fans, hiss, hum, traffic rumble) from the quiet moments and removes it.' : 'Select a video or audio clip with speech first.'}
      </p>
    </div>
  );
}

function ScriptWriter({ onUseAsVoice }: { onUseAsVoice: (text: string) => void }) {
  const [topic, setTopic] = useTaskState('ai.ScriptWriter.topic', '');
  const [language, setLanguage] = useTaskState<TextLanguage>('ai.ScriptWriter.language', 'si');
  const [seconds, setSeconds] = useTaskState('ai.ScriptWriter.seconds', 60);
  const [tone, setTone] = useTaskState('ai.ScriptWriter.tone', 'friendly');
  const [lines, setLines] = useTaskState<string[]>('ai.ScriptWriter.lines', []);
  const { busy, run } = useTask('ai.ScriptWriter');

  const addAsText = () => {
    let at = useVideoEditorStore.getState().playhead;
    const items = lines.filter((l) => l.trim()).map((text) => {
      // About 2.5 words a second, at least 1.5 s on screen.
      const duration = Math.max(1.5, text.split(/\s+/).length / 2.5);
      const item = { text: text.trim(), start: at, duration };
      at += duration;
      return item;
    });
    useVideoEditorStore.getState().addTextSequence(items, { y: 0.84, animation: 'fade', background: 'rgba(0, 0, 0, 0.6)', fontSize: 52 });
  };

  return (
    <div className="ve-recorder">
      <label className="ve-field">
        <span>What is the video about?</span>
        <textarea rows={2} maxLength={2000} value={topic} placeholder="A quick guide to the best kottu in Colombo" onChange={(e) => setTopic(e.target.value)} />
      </label>
      <div className="ve-field-row">
        <select className="ve-select" value={language} onChange={(e) => setLanguage(e.target.value as TextLanguage)} aria-label="Script language">
          {LANGUAGES.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
        </select>
        <select className="ve-select" value={seconds} onChange={(e) => setSeconds(Number(e.target.value))} aria-label="Length">
          {[30, 60, 90, 180, 300].map((n) => <option key={n} value={n}>{n < 120 ? `${n} sec` : `${n / 60} min`}</option>)}
        </select>
        <select className="ve-select" value={tone} onChange={(e) => setTone(e.target.value)} aria-label="Tone">
          {['friendly', 'exciting', 'professional', 'funny', 'calm', 'storytelling'].map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      </div>
      <button type="button" className="ve-secondary-btn" disabled={!topic.trim() || busy !== null} onClick={() => void run('script', async () => setLines(await aiService.script(topic.trim(), language, seconds, tone)))}>
        <Spin on={busy === 'script'} icon={<Sparkles size={14} aria-hidden="true" />} /> Write script
      </button>
      {lines.length > 0 && (
        <>
          <textarea className="ve-script" rows={Math.min(10, lines.length + 1)} value={lines.join('\n')} onChange={(e) => setLines(e.target.value.split('\n'))} aria-label="Script" />
          <div className="ve-field-row">
            <button type="button" className="ve-secondary-btn" onClick={addAsText}><Type size={14} aria-hidden="true" /> Add as text</button>
            <button type="button" className="ve-secondary-btn" onClick={() => onUseAsVoice(lines.join(' '))}><Mic2 size={14} aria-hidden="true" /> Use for voice-over</button>
          </div>
        </>
      )}
    </div>
  );
}

function TitleIdeas() {
  const transcript = useTranscript();
  const setName = useVideoEditorStore((s) => s.setName);
  const [about, setAbout] = useTaskState('ai.TitleIdeas.about', '');
  const [language, setLanguage] = useTaskState<TextLanguage>('ai.TitleIdeas.language', 'si');
  const [titles, setTitles] = useTaskState<string[]>('ai.TitleIdeas.titles', []);
  const { busy, run } = useTask('ai.TitleIdeas');
  const context = transcript.length ? transcript.map((l) => l.text).join(' ').slice(0, 20000) : about.trim();
  return (
    <div className="ve-recorder">
      {transcript.length === 0 && (
        <label className="ve-field">
          <span>Describe the video (or generate subtitles first)</span>
          <textarea rows={2} value={about} onChange={(e) => setAbout(e.target.value)} />
        </label>
      )}
      <div className="ve-field-row">
        <select className="ve-select" value={language} onChange={(e) => setLanguage(e.target.value as TextLanguage)} aria-label="Title language">
          {LANGUAGES.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
        </select>
        <button type="button" className="ve-secondary-btn" disabled={!context || busy !== null} onClick={() => void run('titles', async () => setTitles(await aiService.titles(context, language)))}>
          <Spin on={busy === 'titles'} icon={<Sparkles size={14} aria-hidden="true" />} /> Suggest titles
        </button>
      </div>
      {titles.length > 0 && (
        <ul className="ve-pick-list">
          {titles.map((t) => <li key={t}><button type="button" onClick={() => setName(t)} title="Use as the video name">{t}</button></li>)}
        </ul>
      )}
    </div>
  );
}

function Highlights() {
  const transcript = useTranscript();
  const [count, setCount] = useTaskState('ai.Highlights.count', 3);
  const [moments, setMoments] = useTaskState<Moment[]>('ai.Highlights.moments', []);
  const { busy, run } = useTask('ai.Highlights');
  const { setPlayhead, removeRanges } = useVideoEditorStore.getState();
  const keepOnly = () => {
    const total = totalDuration(useVideoEditorStore.getState().clips);
    const keep = mergeRanges(moments.map((m) => [m.start, m.end]));
    const cut: [number, number][] = [];
    let cursor = 0;
    for (const [a, b] of keep) {
      if (a > cursor) cut.push([cursor, a]);
      cursor = b;
    }
    if (cursor < total) cut.push([cursor, total]);
    removeRanges(cut);
    setMoments([]);
  };
  return (
    <div className="ve-recorder">
      {transcript.length === 0 ? (
        <p className="ve-panel-hint">Generate subtitles first: highlights are picked from what is said.</p>
      ) : (
        <>
          <div className="ve-field-row">
            <select className="ve-select" value={count} onChange={(e) => setCount(Number(e.target.value))} aria-label="How many highlights">
              {[1, 3, 5, 8].map((n) => <option key={n} value={n}>{n} moment{n > 1 ? 's' : ''}</option>)}
            </select>
            <button type="button" className="ve-secondary-btn" disabled={busy !== null} onClick={() => void run('highlights', async () => setMoments(await aiService.highlights(transcript, count)))}>
              <Spin on={busy === 'highlights'} icon={<Star size={14} aria-hidden="true" />} /> Find highlights
            </button>
          </div>
          {moments.length > 0 && (
            <>
              <ul className="ve-pick-list">
                {moments.map((m) => (
                  <li key={`${m.start}-${m.end}`}>
                    <button type="button" onClick={() => setPlayhead(m.start)} title={m.reason}>
                      <strong>{formatTime(m.start, false)}–{formatTime(m.end, false)}</strong> {m.title}
                      {m.reason && <span>{m.reason}</span>}
                    </button>
                  </li>
                ))}
              </ul>
              <button type="button" className="ve-export" onClick={keepOnly}><Scissors size={16} aria-hidden="true" /> Keep only these moments</button>
            </>
          )}
        </>
      )}
    </div>
  );
}

const sizeText = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`);

/** At most this many links per batch (the server allows 60 imports an hour). */
const MAX_LINKS = 20;

/** Every distinct http(s) link in the text (one per line, or separated by spaces), plus how many words were not links. */
function parseLinks(text: string): { urls: string[]; invalid: number } {
  const urls: string[] = [];
  let invalid = 0;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    try {
      const u = new URL(word);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('not web');
      if (!urls.includes(u.href)) urls.push(u.href);
    } catch {
      invalid++;
    }
  }
  return { urls, invalid };
}

const isTikTokLink = (url: string) => {
  try {
    return /(^|\.)tiktok\.com$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
};

type LinkJob = {
  url: string;
  status: 'waiting' | 'downloading' | 'done' | 'failed' | 'cancelled';
  loaded: number;
  total: number | null;
  name?: string;
  error?: string;
};

const JOB_LABEL: Record<LinkJob['status'], string> = {
  waiting: 'Waiting',
  downloading: 'Downloading',
  done: 'In media',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

/** Paste one or many TikTok (or direct media) links: the server downloads each in turn and they land in Media. */
function ImportFromLink() {
  const [text, setText] = useTaskState('ai.ImportFromLink.text', '');
  const [allowed, setAllowed] = useTaskState('ai.ImportFromLink.allowed', false);
  const [jobs, setJobs] = useTaskState<LinkJob[]>('ai.ImportFromLink.jobs', []);
  const [running, setRunning] = useTaskState('ai.ImportFromLink.running', false);
  /** The running batch's controller: only Cancel stops it, not closing the panel or the page. */
  const [controllerNow, setController] = useTaskState<AbortController | null>('ai.ImportFromLink.controller', null);
  const addToast = useToastStore((s) => s.addToast);
  const { importFiles } = useImportFiles();

  const { urls, invalid } = parseLinks(text);
  const tooMany = urls.length > MAX_LINKS;
  const allTikTok = urls.length > 0 && urls.every(isTikTokLink);

  const patch = (i: number, p: Partial<LinkJob>) => setJobs((all) => all.map((j, k) => (k === i ? { ...j, ...p } : j)));

  const download = (list: string[]) => trackTask(list.length > 1 ? `Downloading ${list.length} videos` : 'Downloading a video', () => downloadAll(list), { notify: false });

  const downloadAll = async (list: string[]) => {
    const controller = new AbortController();
    setController(controller);
    setRunning(true);
    setJobs(list.map((url) => ({ url, status: 'waiting', loaded: 0, total: null })));
    let done = 0;
    let failed = 0;
    for (let i = 0; i < list.length; i++) {
      if (controller.signal.aborted) {
        setJobs((all) => all.map((j) => (j.status === 'waiting' ? { ...j, status: 'cancelled' } : j)));
        break;
      }
      patch(i, { status: 'downloading' });
      try {
        const file = await aiService.importLink(list[i], (loaded, total) => patch(i, { loaded, total }), controller.signal);
        const [id] = await importFiles([file]);
        if (!id) throw new Error('This file type cannot be added to the editor.');
        patch(i, { status: 'done', name: file.name });
        done++;
      } catch (err) {
        if (controller.signal.aborted) {
          patch(i, { status: 'cancelled' });
        } else {
          patch(i, { status: 'failed', error: await aiErrorMessage(err) });
          failed++;
        }
      }
    }
    setController(null);
    setRunning(false);
    if (done > 0) {
      setText('');
      addToast({ type: failed ? 'warning' : 'success', message: `${done} of ${list.length} ${list.length === 1 ? 'video is' : 'videos are'} in your media.${failed ? ` ${failed} failed.` : ''}`, action: awayAction() });
    } else if (failed > 0) {
      addToast({ type: 'error', message: list.length === 1 ? 'The download failed. See the reason below.' : 'None of the links could be downloaded. See the reasons below.', action: awayAction() });
    }
  };

  const failedUrls = jobs.filter((j) => j.status === 'failed' || j.status === 'cancelled').map((j) => j.url);
  const canStart = urls.length > 0 && !tooMany && allowed && !running;

  return (
    <div className="ve-recorder">
      <label className="ve-field">
        <span>Video links <small>(one per line, up to {MAX_LINKS})</small></span>
        <textarea
          className="ve-script"
          rows={urls.length > 1 ? Math.min(8, urls.length + 1) : 3}
          value={text}
          disabled={running}
          spellCheck={false}
          placeholder={'https://www.tiktok.com/@name/video/…\nhttps://www.tiktok.com/@name/video/…'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && canStart && void download(urls)}
        />
      </label>
      {text.trim() && !running && (
        <p className={`ve-panel-hint${tooMany || invalid ? ' is-warning' : ''}`}>
          {urls.length} {urls.length === 1 ? 'link' : 'links'}
          {invalid > 0 && `, ${invalid} ${invalid === 1 ? 'is' : 'are'} not a link and will be skipped`}
          {tooMany && `. Up to ${MAX_LINKS} at a time: remove ${urls.length - MAX_LINKS}`}
          .
        </p>
      )}
      <label className="ve-field is-inline">
        <input type="checkbox" checked={allowed} disabled={running} onChange={(e) => setAllowed(e.target.checked)} />
        <span>I own {urls.length > 1 ? 'these videos' : 'this video'} or have permission to use {urls.length > 1 ? 'them' : 'it'}</span>
      </label>
      {running ? (
        <button type="button" className="ve-secondary-btn" onClick={() => controllerNow?.abort()}><X size={14} aria-hidden="true" /> Cancel {jobs.length > 1 ? 'all' : ''}</button>
      ) : (
        <button type="button" className="ve-export" disabled={!canStart} onClick={() => void download(urls)}>
          <Link2 size={16} aria-hidden="true" /> {urls.length > 1
            ? `Download ${Math.min(urls.length, MAX_LINKS)} ${allTikTok ? 'TikToks' : 'links'}`
            : allTikTok ? 'Download TikTok (no watermark)' : 'Download and import'}
        </button>
      )}
      {jobs.length > 0 && (
        <ul className="ve-link-jobs" aria-live="polite">
          {jobs.map((j, i) => (
            <li key={`${i}-${j.url}`} className={`is-${j.status}`}>
              <div className="ve-link-job-head">
                <span className="ve-link-job-url" title={j.url}>{j.name ?? j.url.replace(/^https?:\/\/(www\.)?/, '')}</span>
                <span className="ve-link-job-status">
                  {j.status === 'downloading' && j.loaded > 0 ? sizeText(j.loaded) + (j.total ? ` / ${sizeText(j.total)}` : '') : JOB_LABEL[j.status]}
                </span>
              </div>
              {j.status === 'downloading' && (
                <div className="ve-progress" role="progressbar" aria-label={`Download ${i + 1}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={j.total ? Math.round((j.loaded / j.total) * 100) : undefined}>
                  <span style={{ width: j.total ? `${(j.loaded / j.total) * 100}%` : '6%' }} />
                </div>
              )}
              {j.error && <p className="ve-panel-hint is-warning">{j.error}</p>}
            </li>
          ))}
        </ul>
      )}
      {!running && failedUrls.length > 0 && (
        <div className="ve-field-row">
          <button type="button" className="ve-secondary-btn" disabled={!allowed} onClick={() => void download(failedUrls)}>Try the {failedUrls.length} again</button>
          <button type="button" className="ve-secondary-btn" onClick={() => setJobs([])}>Clear list</button>
        </div>
      )}
      <p className="ve-panel-hint">TikTok videos come without the TikTok watermark. Direct links to video, audio or image files work too. Links download one after another and go into Media.</p>
    </div>
  );
}

type AiTool = 'link' | 'voice' | 'silence' | 'noise' | 'script' | 'titles' | 'highlights';

/** `pro`: uses the AI service, which is part of Pro (the server checks it too). */
const AI_TOOLS: { id: AiTool; label: string; title: string; Icon: typeof Link2; pro?: boolean }[] = [
  { id: 'link', label: 'Video link', title: 'Import from a link', Icon: Link2 },
  { id: 'voice', label: 'Voice-over', title: 'AI voice-over', Icon: Mic2, pro: true },
  { id: 'silence', label: 'Silences', title: 'Remove silences', Icon: Scissors },
  { id: 'noise', label: 'Noise', title: 'Remove noise', Icon: Wand2 },
  { id: 'script', label: 'Script', title: 'Script writer', Icon: Type, pro: true },
  { id: 'titles', label: 'Titles', title: 'Title ideas', Icon: Sparkles, pro: true },
  { id: 'highlights', label: 'Highlights', title: 'Highlights', Icon: Star, pro: true },
];

/** Shown instead of a Pro tool on the Free plan. */
function ProToolNotice({ title }: { title: string }) {
  return (
    <div className="ve-pro-tool">
      <p><strong>{title}</strong> is part of Pro, with voice-over, translation, the script writer, title ideas and highlights.</p>
      <Link to="/billing" className="ve-export">Upgrade to Pro</Link>
    </div>
  );
}

export function AiToolsPanel() {
  const [tool, setTool] = useTaskState<AiTool>('ai.AiToolsPanel.tool', 'link');
  const [voiceText, setVoiceText] = useTaskState('ai.AiToolsPanel.voiceText', '');
  const current = AI_TOOLS.find((t) => t.id === tool)!;
  const plan = usePlan();
  const locked = (t: { pro?: boolean }) => Boolean(t.pro) && plan.known && !plan.features.editor_ai;
  return (
    <div className="ve-panel">
      <div className="ve-tool-grid" role="group" aria-label="AI tools">
        {AI_TOOLS.map((t) => (
          <button key={t.id} type="button" className={tool === t.id ? 'is-on' : ''} aria-pressed={tool === t.id} onClick={() => setTool(t.id)}>
            <t.Icon size={18} aria-hidden="true" />
            <span>{t.label}{locked(t) && <span className="ve-pro-badge">Pro</span>}</span>
          </button>
        ))}
      </div>
      <h2 className="ve-panel-title">{current.title}</h2>
      {locked(current) && <ProToolNotice title={current.title} />}
      {/* Every opened tool stays mounted, so a running job keeps going while another tool is shown. */}
      <KeepAlive active={tool === 'link' && !locked(current)}><ImportFromLink /></KeepAlive>
      <KeepAlive active={tool === 'voice' && !locked(current)}><VoiceOver text={voiceText} setText={setVoiceText} /></KeepAlive>
      <KeepAlive active={tool === 'silence' && !locked(current)}><SilenceRemoval /></KeepAlive>
      <KeepAlive active={tool === 'noise' && !locked(current)}><NoiseRemoval /></KeepAlive>
      <KeepAlive active={tool === 'script' && !locked(current)}>
        <ScriptWriter
          onUseAsVoice={(text) => {
            setVoiceText(text);
            setTool('voice');
          }}
        />
      </KeepAlive>
      <KeepAlive active={tool === 'titles' && !locked(current)}><TitleIdeas /></KeepAlive>
      <KeepAlive active={tool === 'highlights' && !locked(current)}><Highlights /></KeepAlive>
    </div>
  );
}
