import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Crown, Download, Guitar, Link2, Mic, Music2, Sparkles, Upload, Wrench } from 'lucide-react';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useAuthStore } from '../../stores/authStore';
import { Button } from '../../components/Button/Button';
import { Badge } from '../../components/Badge/Badge';
import { aiErrorMessage } from '../../features/videoEditor/ai/aiService';
import { ACOUSTIC_PRESETS, audioToolService, type AcousticPreset } from '../../services/audioToolService';
import './AcousticCoverPage.css';

const ACCEPT = 'audio/*,video/mp4,video/quicktime,video/webm,video/x-matroska,.mp3,.wav,.m4a,.flac,.ogg,.mp4,.mov,.webm,.mkv';
const MAX_MB = 200;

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
        <li><Sparkles size={16} aria-hidden="true" /> Soft acoustic, Slowed + reverb and Clean voice presets</li>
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

const AcousticCoverTool: React.FC<{ inDevelopment: boolean }> = ({ inDevelopment }) => {
  const [mode, setMode] = useState<'file' | 'link'>('file');
  const [file, setFile] = useState<File | null>(null);
  const [link, setLink] = useState('');
  const [dragging, setDragging] = useState(false);
  const [preset, setPreset] = useState<AcousticPreset>('soft_acoustic');
  const [speed, setSpeed] = useState(ACOUSTIC_PRESETS.soft_acoustic.speed);
  const [reverb, setReverb] = useState(ACOUSTIC_PRESETS.soft_acoustic.reverb);
  const [noise, setNoise] = useState(ACOUSTIC_PRESETS.soft_acoustic.noise);
  const [polish, setPolish] = useState(ACOUSTIC_PRESETS.soft_acoustic.polish);
  const [rights, setRights] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploaded, setUploaded] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ file: File; url: string } | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => {
    abort.current?.abort();
    if (result) URL.revokeObjectURL(result.url);
  }, [result]);

  const choosePreset = (key: AcousticPreset) => {
    setPreset(key);
    setSpeed(ACOUSTIC_PRESETS[key].speed);
    setReverb(ACOUSTIC_PRESETS[key].reverb);
    setNoise(ACOUSTIC_PRESETS[key].noise);
    setPolish(ACOUSTIC_PRESETS[key].polish);
  };

  const chooseFile = (chosen: File | undefined) => {
    setError(null);
    if (!chosen) return;
    if (chosen.size > MAX_MB * 1024 * 1024) {
      setError(`Files up to ${MAX_MB} MB can be used.`);
      return;
    }
    setFile(chosen);
  };

  const create = async () => {
    const source = mode === 'file' ? file : link.trim();
    if (!source) return;
    setBusy(true);
    setError(null);
    setUploaded(0);
    abort.current = new AbortController();
    try {
      const mp3 = await audioToolService.acousticCover(source, { preset, speed, reverb, noise, polish }, setUploaded, abort.current.signal);
      setResult({ file: mp3, url: URL.createObjectURL(mp3) });
    } catch (err) {
      setError(await aiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="acoustic-page">
      <div>
        <h2 className="page-heading">Audio Editor</h2>
        <p className="page-subheading">Drop a song or voice recording (audio or video), or paste a YouTube, TikTok or direct link. Get a soft acoustic, slowed + reverb or clean voice version as an MP3.</p>
      </div>
      {inDevelopment && (
        <div className="acoustic-dev-banner" role="note">
          <Wrench size={16} aria-hidden="true" /> In development: only admins can see this. Everyone else sees “Coming soon”.
        </div>
      )}

      <div className="acoustic-source-tabs" role="tablist" aria-label="Song source">
        <button type="button" role="tab" aria-selected={mode === 'file'} className={mode === 'file' ? 'is-active' : ''} onClick={() => { setMode('file'); setError(null); }} disabled={busy}>
          <Upload size={15} aria-hidden="true" /> Upload or drag
        </button>
        <button type="button" role="tab" aria-selected={mode === 'link'} className={mode === 'link' ? 'is-active' : ''} onClick={() => { setMode('link'); setError(null); }} disabled={busy}>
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
          <input type="file" accept={ACCEPT} hidden onChange={(e) => chooseFile(e.target.files?.[0])} disabled={busy} />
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
            onChange={(e) => { setLink(e.target.value); setError(null); }}
            disabled={busy}
            aria-label="Song link"
          />
        </div>
      )}

      <div className="acoustic-presets" role="radiogroup" aria-label="Style">
        {(Object.keys(ACOUSTIC_PRESETS) as AcousticPreset[]).map((key) => (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={preset === key}
            className={`acoustic-preset ${preset === key ? 'acoustic-preset-active' : ''}`}
            onClick={() => choosePreset(key)}
            disabled={busy}
          >
            <strong>{ACOUSTIC_PRESETS[key].label}</strong>
            <span>{ACOUSTIC_PRESETS[key].description}</span>
          </button>
        ))}
      </div>

      <div className="acoustic-sliders">
        <label>
          <span>Speed <b>{Math.round(speed * 100)}%</b></span>
          <input type="range" min={0.7} max={1} step={0.01} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} disabled={busy} />
        </label>
        <label>
          <span>Reverb <b>{reverb}</b></span>
          <input type="range" min={0} max={100} step={1} value={reverb} onChange={(e) => setReverb(Number(e.target.value))} disabled={busy} />
        </label>
        <label>
          <span>Remove background noise <b>{noise === 0 ? 'Off' : noise}</b></span>
          <input type="range" min={0} max={100} step={1} value={noise} onChange={(e) => setNoise(Number(e.target.value))} disabled={busy} />
        </label>
      </div>

      <label className="acoustic-toggle">
        <input type="checkbox" checked={polish} onChange={(e) => setPolish(e.target.checked)} disabled={busy} />
        <span><b>Polish voice</b> · clearer and warmer, softer harsh “s” sounds, even volume</span>
      </label>
      {noise > 70 && <p className="acoustic-hint">Very strong noise removal can make voices sound thin or watery. 40–70 works for most recordings.</p>}

      <label className="acoustic-rights">
        <input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} disabled={busy} />
        <span>I own this song or have permission to use it. Covers of other people’s songs can get copyright claims when posted online.</span>
      </label>

      {error && <div className="form-alert" role="alert">{error}</div>}

      <div className="acoustic-actions">
        <Button variant="primary" startIcon={<Guitar size={16} aria-hidden="true" />} onClick={create} disabled={(mode === 'file' ? !file : !/^https?:\/\/\S+$/i.test(link.trim())) || !rights || busy}>
          {busy ? (mode === 'file' && uploaded < 100 ? `Uploading… ${uploaded}%` : mode === 'link' ? 'Getting the song and creating your version…' : 'Creating your version…') : 'Create version'}
        </Button>
        {busy && <Button variant="ghost" onClick={() => abort.current?.abort()}>Cancel</Button>}
      </div>

      {result && (
        <div className="acoustic-result">
          <strong>{result.file.name}</strong>
          <audio controls src={result.url} />
          <a href={result.url} download={result.file.name}>
            <Button variant="secondary" startIcon={<Download size={16} aria-hidden="true" />}>Download MP3</Button>
          </a>
        </div>
      )}
    </div>
  );
};
