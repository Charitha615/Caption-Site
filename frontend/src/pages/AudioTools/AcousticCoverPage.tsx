import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AudioWaveform, Crown, Download, Film, Guitar, Headphones, Link2, Mic, Music2, Pause, Play, Scissors, Sparkles, Upload, Wrench } from 'lucide-react';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useAuthStore } from '../../stores/authStore';
import { Button } from '../../components/Button/Button';
import { Badge } from '../../components/Badge/Badge';
import { aiErrorMessage } from '../../features/videoEditor/ai/aiService';
import {
  ACOUSTIC_PRESET_GROUPS, ACOUSTIC_PRESETS, audioToolService,
  type AcousticPreset, type AcousticPreview, type AcousticSettings,
} from '../../services/audioToolService';
import { TrimWaveform } from './TrimWaveform';
import { clock, decodePeaks, type Trim } from './waveform';
import './AcousticCoverPage.css';

const ACCEPT = 'audio/*,video/mp4,video/quicktime,video/webm,video/x-matroska,.mp3,.wav,.m4a,.flac,.ogg,.mp4,.mov,.webm,.mkv';
const MAX_MB = 200;
/** Larger files aren't decoded in the browser (memory); their waveform comes with the first preview. */
const DECODE_MAX_MB = 120;

/** Soft acoustic / slowed + reverb versions of a song. Admins only until released, then Pro and Unlimited. */
export const AcousticCoverPage: React.FC = () => {
  useDocumentTitle('Audio Editor');
  const user = useAuthStore((s) => s.user);
  const tools = user?.audio_tools;

  if (!tools?.available) {
    return <AcousticCoverLocked released={Boolean(tools?.released)} />;
  }
  return <AcousticCoverTool inDevelopment={!tools.released} />;
};

const AcousticCoverLocked: React.FC<{ released: boolean }> = ({ released }) => (
  <div className="acoustic-page">
    <div className="acoustic-locked">
      <div className="acoustic-locked-icon"><Guitar size={32} aria-hidden="true" /></div>
      <Badge variant={released ? 'amber' : 'purple'} size="md">{released ? 'Pro feature' : 'Coming soon'}</Badge>
      <h2 className="page-heading">Audio Editor</h2>
      <p className="page-subheading">
        Turn any song into a soft acoustic or slowed + reverb version, or clean up a voice recording, in one click.
      </p>
      <ul className="acoustic-locked-list">
        <li><Sparkles size={16} aria-hidden="true" /> Slowed + reverb, Sped up, Lo-fi, 8D, Bass boost and voice presets</li>
        <li><Headphones size={16} aria-hidden="true" /> Hear a 30-second before / after preview first</li>
        <li><Scissors size={16} aria-hidden="true" /> Trim to the part you want on a waveform</li>
        <li><Film size={16} aria-hidden="true" /> Keep the video: get an MP4 with the new sound</li>
        <li><Mic size={16} aria-hidden="true" /> Remove background noise and polish voices</li>
        <li><Music2 size={16} aria-hidden="true" /> Drop a song file or paste a YouTube or TikTok link</li>
        <li><Crown size={16} aria-hidden="true" /> For Pro and Unlimited plans</li>
      </ul>
      {released ? (
        <Link to="/billing"><Button variant="primary" startIcon={<Crown size={16} aria-hidden="true" />}>Upgrade to Pro</Button></Link>
      ) : (
        <p className="acoustic-soon-note">We’re still tuning the sound. You’ll get a notification when it’s ready.</p>
      )}
    </div>
  </div>
);

const settingsOf = (key: AcousticPreset): AcousticSettings => {
  const { label: _label, description: _description, ...settings } = ACOUSTIC_PRESETS[key];
  return settings;
};

const AcousticCoverTool: React.FC<{ inDevelopment: boolean }> = ({ inDevelopment }) => {
  const [mode, setMode] = useState<'file' | 'link'>('file');
  const [file, setFile] = useState<File | null>(null);
  const [link, setLink] = useState('');
  const [dragging, setDragging] = useState(false);
  const [preset, setPreset] = useState<AcousticPreset>('soft_acoustic');
  const [settings, setSettings] = useState<AcousticSettings>(() => settingsOf('soft_acoustic'));
  const [rights, setRights] = useState(false);
  const [busy, setBusy] = useState<'preview' | 'full' | null>(null);
  const [uploaded, setUploaded] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ file: File; url: string } | null>(null);
  const [preview, setPreview] = useState<{ clip: AcousticPreview; speed: number; key: string; id: number } | null>(null);
  const [previewStart, setPreviewStart] = useState<number | null>(null);
  const [wave, setWave] = useState<{ peaks: number[]; duration: number } | null>(null);
  const [decoding, setDecoding] = useState(false);
  const [trim, setTrim] = useState<Trim | null>(null);
  const [keepVideo, setKeepVideo] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const decodeToken = useRef(0);

  useEffect(() => () => {
    abort.current?.abort();
    if (result) URL.revokeObjectURL(result.url);
  }, [result]);

  const set = <K extends keyof AcousticSettings>(key: K, value: AcousticSettings[K]) => setSettings((s) => ({ ...s, [key]: value }));

  const choosePreset = (key: AcousticPreset) => {
    setPreset(key);
    setSettings(settingsOf(key));
  };

  const resetSource = () => {
    setPreview(null);
    setPreviewStart(null);
    setWave(null);
    setTrim(null);
    setDecoding(false);
    decodeToken.current++;
  };

  const showWave = (peaks: number[], duration: number) => {
    if (peaks.length === 0 || duration <= 0) return;
    setWave({ peaks, duration });
    setTrim({ start: 0, end: Math.round(duration * 10) / 10 });
  };

  const changeTrim = (next: Trim) => {
    setTrim(next);
    setPreviewStart(null);
  };

  const chooseFile = (chosen: File | undefined) => {
    setError(null);
    if (!chosen) return;
    if (chosen.size > MAX_MB * 1024 * 1024) {
      setError(`Files up to ${MAX_MB} MB can be used.`);
      return;
    }
    setFile(chosen);
    resetSource();
    if (chosen.size > DECODE_MAX_MB * 1024 * 1024) return;
    // Draw the waveform in the browser straight away; if it can't decode the file, the first preview brings one.
    const token = ++decodeToken.current;
    setDecoding(true);
    void decodePeaks(chosen).then((decoded) => {
      if (token !== decodeToken.current) return;
      setDecoding(false);
      if (decoded) showWave(decoded.peaks, decoded.duration);
    });
  };

  const source = mode === 'file' ? file : link.trim();
  const sourceReady = mode === 'file' ? Boolean(file) : /^https?:\/\/\S+$/i.test(link.trim());
  const trimmed = trim && wave && (trim.start > 0 || trim.end < wave.duration - 0.05) ? trim : null;
  const videoCapable = mode === 'file' ? Boolean(file?.type.startsWith('video/')) : sourceReady && !/youtu\.?be/i.test(link);
  const withVideo = keepVideo && videoCapable;
  const extras = { trim: trimmed, keepVideo: withVideo };
  const currentKey = JSON.stringify([mode, mode === 'file' ? file?.name : link.trim(), preset, settings, previewStart, trimmed]);
  const previewStale = preview !== null && preview.key !== currentKey;

  const run = async (kind: 'preview' | 'full') => {
    if (!source) return;
    setBusy(kind);
    setError(null);
    setUploaded(0);
    abort.current = new AbortController();
    const options = { preset, ...settings };
    try {
      if (kind === 'preview') {
        const clip = await audioToolService.preview(source, options, extras, previewStart, !wave, setUploaded, abort.current.signal);
        setPreview((p) => ({ clip, speed: settings.speed, key: currentKey, id: (p?.id ?? 0) + 1 }));
        if (!wave && clip.peaks) showWave(clip.peaks, clip.duration);
      } else {
        const out = await audioToolService.acousticCover(source, options, extras, setUploaded, abort.current.signal);
        setResult({ file: out, url: URL.createObjectURL(out) });
      }
    } catch (err) {
      setError(await aiErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const busyLabel = (kind: 'preview' | 'full') => {
    if (mode === 'file' && uploaded < 100) return `Uploading… ${uploaded}%`;
    if (mode === 'link') return 'Getting the song…';
    return kind === 'preview' ? 'Making the preview…' : withVideo ? 'Creating your video… (can take a few minutes)' : 'Creating your version…';
  };

  const disabled = Boolean(busy);
  const songLength = wave?.duration ?? preview?.clip.duration ?? 0;
  const minStart = trimmed?.start ?? 0;
  const maxStart = Math.max(minStart, (trimmed?.end ?? songLength) - 30);

  return (
    <div className="acoustic-page">
      <div>
        <h2 className="page-heading">Audio Editor</h2>
        <p className="page-subheading">Drop a song or voice recording (audio or video), or paste a YouTube, TikTok or direct link. Pick a style, hear a 30-second before / after preview, then download the full version as an MP3.</p>
      </div>
      {inDevelopment && (
        <div className="acoustic-dev-banner" role="note">
          <Wrench size={16} aria-hidden="true" /> In development: only admins can see this. Everyone else sees “Coming soon”.
        </div>
      )}

      <div className="acoustic-source-tabs" role="tablist" aria-label="Song source">
        <button type="button" role="tab" aria-selected={mode === 'file'} className={mode === 'file' ? 'is-active' : ''} onClick={() => { setMode('file'); setError(null); resetSource(); }} disabled={disabled}>
          <Upload size={15} aria-hidden="true" /> Upload or drag
        </button>
        <button type="button" role="tab" aria-selected={mode === 'link'} className={mode === 'link' ? 'is-active' : ''} onClick={() => { setMode('link'); setError(null); resetSource(); }} disabled={disabled}>
          <Link2 size={15} aria-hidden="true" /> Paste a link
        </button>
      </div>

      {mode === 'file' ? (
        <label
          className={`acoustic-drop ${file ? 'acoustic-drop-filled' : ''} ${dragging ? 'acoustic-drop-over' : ''}`}
          onDragEnter={(e) => { e.preventDefault(); setDragging(true); }}
          onDragOver={(e) => e.preventDefault()}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); if (!busy) chooseFile(e.dataTransfer.files[0]); }}
        >
          <input type="file" accept={ACCEPT} hidden onChange={(e) => chooseFile(e.target.files?.[0])} disabled={disabled} />
          <Upload size={22} aria-hidden="true" />
          {dragging
            ? <span><b>Drop to use this song</b></span>
            : file
              ? <span><b>{file.name}</b> · {(file.size / 1048576).toFixed(1)} MB · click or drop to change</span>
              : <span>Drag a song here or <b>choose a file</b> (MP3, WAV, M4A, MP4… up to {MAX_MB} MB)</span>}
        </label>
      ) : (
        <div className="acoustic-link">
          <Link2 size={18} aria-hidden="true" />
          <input
            type="url"
            inputMode="url"
            placeholder="https://www.youtube.com/watch?v=…  or a TikTok / direct audio link"
            value={link}
            onChange={(e) => { setLink(e.target.value); setError(null); resetSource(); }}
            disabled={disabled}
            aria-label="Song link"
          />
        </div>
      )}

      {sourceReady && (
        <section className="acoustic-trim" aria-label="Trim">
          <h3 className="acoustic-group-label"><Scissors size={13} aria-hidden="true" /> Trim</h3>
          {wave && trim ? (
            <>
              <TrimWaveform
                peaks={wave.peaks}
                duration={wave.duration}
                trim={trim}
                onTrim={changeTrim}
                clip={preview && !previewStale ? preview.clip : null}
                playable={mode === 'file' ? file : null}
                disabled={disabled}
              />
              {trimmed && trimmed.end - trimmed.start > 900 && <p className="acoustic-hint">Up to 15 minutes are processed, from the start of your selection.</p>}
            </>
          ) : (
            <p className="acoustic-wave-empty">
              <AudioWaveform size={18} aria-hidden="true" />
              {decoding ? 'Reading the song…' : 'Make a preview to load the waveform, then drag its ends to keep only the part you want.'}
            </p>
          )}
        </section>
      )}

      {ACOUSTIC_PRESET_GROUPS.map((group) => (
        <div key={group.label} className="acoustic-preset-group">
          <h3 className="acoustic-group-label">{group.label}</h3>
          <div className="acoustic-presets" role="radiogroup" aria-label={`${group.label} styles`}>
            {group.presets.map((key) => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={preset === key}
                className={`acoustic-preset ${preset === key ? 'acoustic-preset-active' : ''}`}
                onClick={() => choosePreset(key)}
                disabled={disabled}
              >
                <strong>{ACOUSTIC_PRESETS[key].label}</strong>
                <span>{ACOUSTIC_PRESETS[key].description}</span>
              </button>
            ))}
          </div>
        </div>
      ))}

      <div className="acoustic-sliders">
        <label>
          <span>Speed <b>{Math.round(settings.speed * 100)}%</b></span>
          <input type="range" min={0.7} max={1.3} step={0.01} value={settings.speed} onChange={(e) => set('speed', Number(e.target.value))} disabled={disabled} />
        </label>
        <label>
          <span>Pitch <b>{settings.pitch === 0 ? 'Original' : `${settings.pitch > 0 ? '+' : ''}${settings.pitch} semitone${Math.abs(settings.pitch) === 1 ? '' : 's'}`}</b></span>
          <input type="range" min={-6} max={6} step={1} value={settings.pitch} onChange={(e) => set('pitch', Number(e.target.value))} disabled={disabled} />
        </label>
        <label>
          <span>Reverb <b>{settings.reverb}</b></span>
          <input type="range" min={0} max={100} step={1} value={settings.reverb} onChange={(e) => set('reverb', Number(e.target.value))} disabled={disabled} />
        </label>
        <label>
          <span>Remove background noise <b>{settings.noise === 0 ? 'Off' : settings.noise}</b></span>
          <input type="range" min={0} max={100} step={1} value={settings.noise} onChange={(e) => set('noise', Number(e.target.value))} disabled={disabled} />
        </label>
      </div>

      <div className="acoustic-toggles">
        <label className="acoustic-toggle">
          <input type="checkbox" checked={settings.keepPitch} onChange={(e) => set('keepPitch', e.target.checked)} disabled={disabled} />
          <span><b>Keep original pitch</b> · change speed without the voice getting deeper or higher</span>
        </label>
        <label className="acoustic-toggle">
          <input type="checkbox" checked={settings.polish} onChange={(e) => set('polish', e.target.checked)} disabled={disabled} />
          <span><b>Polish voice</b> · clearer and warmer, softer harsh “s” sounds, even volume</span>
        </label>
        <label className="acoustic-toggle">
          <input type="checkbox" checked={settings.pan8d} onChange={(e) => set('pan8d', e.target.checked)} disabled={disabled} />
          <span><b>8D</b> · sound circles around your head (headphones)</span>
        </label>
        <label className="acoustic-toggle">
          <input type="checkbox" checked={settings.trimSilence && !withVideo} onChange={(e) => set('trimSilence', e.target.checked)} disabled={disabled || withVideo} />
          <span><b>Shorten long pauses</b> · for speech; not for music{withVideo ? ' (off with Keep video: it would break lip sync)' : ''}</span>
        </label>
        {videoCapable && (
          <label className="acoustic-toggle">
            <input type="checkbox" checked={keepVideo} onChange={(e) => setKeepVideo(e.target.checked)} disabled={disabled} />
            <span><b>Keep video</b> · get an MP4 with the new sound{Math.abs(settings.speed - 1) > 0.001 ? '; the picture changes speed with it' : ''}</span>
          </label>
        )}
      </div>
      {settings.noise > 70 && <p className="acoustic-hint">Very strong noise removal can make voices sound thin or watery. 40–70 works for most recordings.</p>}
      {settings.keepPitch && Math.abs(settings.speed - 1) > 0.2 && <p className="acoustic-hint">Big speed changes with the pitch kept can sound a little phasey. Within ±20% sounds most natural.</p>}

      <label className="acoustic-rights">
        <input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} disabled={disabled} />
        <span>I own this song or have permission to use it. Covers of other people’s songs can get copyright claims when posted online.</span>
      </label>

      {error && <div className="form-alert" role="alert">{error}</div>}

      <div className="acoustic-actions">
        <Button variant="secondary" startIcon={<Headphones size={16} aria-hidden="true" />} onClick={() => run('preview')} disabled={!sourceReady || !rights || disabled}>
          {busy === 'preview' ? busyLabel('preview') : preview && !previewStale ? 'Preview again' : 'Preview 30 seconds'}
        </Button>
        <Button variant="primary" startIcon={<Guitar size={16} aria-hidden="true" />} onClick={() => run('full')} disabled={!sourceReady || !rights || disabled}>
          {busy === 'full' ? busyLabel('full') : `Create ${trimmed ? 'trimmed' : 'full'} ${withVideo ? 'video' : 'version'}`}
        </Button>
        {busy && <Button variant="ghost" onClick={() => abort.current?.abort()}>Cancel</Button>}
      </div>

      {preview && (
        <div className="acoustic-preview">
          <ABPlayer key={preview.id} clip={preview.clip} speed={preview.speed} />
          {previewStale && <p className="acoustic-hint acoustic-stale">Settings changed. Press <b>Preview 30 seconds</b> to hear them.</p>}
          {maxStart - minStart >= 1 && (
            <label className="acoustic-preview-from">
              <span>Preview from <b>{clock(previewStart ?? preview.clip.start)}</b> of {clock(songLength)}</span>
              <input type="range" min={Math.ceil(minStart)} max={Math.floor(maxStart)} step={1} value={Math.round(previewStart ?? preview.clip.start)} onChange={(e) => setPreviewStart(Number(e.target.value))} disabled={disabled} />
            </label>
          )}
        </div>
      )}

      {result && (
        <div className="acoustic-result">
          <strong>{result.file.name}</strong>
          {result.file.type.startsWith('video/')
            ? <video controls src={result.url} className="acoustic-result-video" />
            : <audio controls src={result.url} />}
          <a href={result.url} download={result.file.name}>
            <Button variant="secondary" startIcon={<Download size={16} aria-hidden="true" />}>Download {result.file.type.startsWith('video/') ? 'MP4' : 'MP3'}</Button>
          </a>
        </div>
      )}
    </div>
  );
};

/**
 * Before / after player (remounted for each new preview): two clips, one playing at a time. Switching keeps the place in the song;
 * the edited clip runs at `speed`, so one second of it is `speed` seconds of the original.
 */
const ABPlayer: React.FC<{ clip: AcousticPreview; speed: number }> = ({ clip, speed }) => {
  const original = useRef<HTMLAudioElement>(null);
  const edited = useRef<HTMLAudioElement>(null);
  const [side, setSide] = useState<'original' | 'edited'>('edited');
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(0);

  const active = () => (side === 'edited' ? edited.current : original.current);

  const toggle = () => {
    const el = active();
    if (!el) return;
    if (el.paused) void el.play(); else el.pause();
  };

  const switchTo = (next: 'original' | 'edited') => {
    if (next === side) return;
    const from = active();
    const to = next === 'edited' ? edited.current : original.current;
    if (!from || !to) return;
    const songTime = side === 'edited' ? from.currentTime * speed : from.currentTime;
    to.currentTime = Math.min(next === 'edited' ? songTime / speed : songTime, Math.max(0, (to.duration || Infinity) - 0.05));
    const wasPlaying = !from.paused;
    from.pause();
    setSide(next);
    setTime(to.currentTime);
    setLength(to.duration || 0);
    if (wasPlaying) void to.play();
  };

  const events = (which: 'original' | 'edited') => ({
    onPlay: () => which === side && setPlaying(true),
    onPause: () => which === side && setPlaying(false),
    onEnded: () => which === side && setPlaying(false),
    onTimeUpdate: (e: React.SyntheticEvent<HTMLAudioElement>) => which === side && setTime(e.currentTarget.currentTime),
    onLoadedMetadata: (e: React.SyntheticEvent<HTMLAudioElement>) => which === side && setLength(e.currentTarget.duration),
    onDurationChange: (e: React.SyntheticEvent<HTMLAudioElement>) => which === side && setLength(e.currentTarget.duration),
  });

  return (
    <div className="acoustic-ab">
      <audio ref={original} src={clip.original} preload="auto" {...events('original')} />
      <audio ref={edited} src={clip.edited} preload="auto" {...events('edited')} />
      <div className="acoustic-ab-row">
        <button type="button" className="acoustic-ab-play" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? <Pause size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}
        </button>
        <div className="acoustic-source-tabs acoustic-ab-switch" role="tablist" aria-label="Before or after">
          <button type="button" role="tab" aria-selected={side === 'original'} className={side === 'original' ? 'is-active' : ''} onClick={() => switchTo('original')}>Before</button>
          <button type="button" role="tab" aria-selected={side === 'edited'} className={side === 'edited' ? 'is-active' : ''} onClick={() => switchTo('edited')}>After</button>
        </div>
        <span className="acoustic-ab-time">{clock(time)} / {clock(length)}</span>
      </div>
      <input
        type="range"
        className="acoustic-ab-seek"
        min={0}
        max={length || 1}
        step={0.1}
        value={Math.min(time, length || 1)}
        onChange={(e) => { const el = active(); if (el) { el.currentTime = Number(e.target.value); setTime(el.currentTime); } }}
        aria-label="Position in preview"
      />
      <p className="acoustic-hint">Clip {clock(clip.start)}–{clock(clip.start + clip.length)} of the song. Switch while it plays to compare. Both are at the same volume.</p>
    </div>
  );
};
