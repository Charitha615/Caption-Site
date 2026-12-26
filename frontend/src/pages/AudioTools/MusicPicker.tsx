import React, { useRef, useState } from 'react';
import { Loader2, Music2, Upload } from 'lucide-react';
import { MUSIC_STYLES, generateMusic, type MusicStyleId } from '../../features/videoEditor/ai/music';
import type { BackgroundMusic } from '../../services/audioToolService';

interface Props {
  music: BackgroundMusic | null;
  onChange: (music: BackgroundMusic | null) => void;
  /** Length of the sound it plays under, in seconds (0 if unknown). */
  seconds: number;
  maxMb: number;
  onError: (message: string) => void;
  disabled?: boolean;
}

/** Background music: a style made in the browser (free to use) or the user's own file. */
export const MusicPicker: React.FC<Props> = ({ music, onChange, seconds, maxMb, onError, disabled }) => {
  const [making, setMaking] = useState<MusicStyleId | null>(null);
  const [style, setStyle] = useState<MusicStyleId | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const levels = { volume: music?.volume ?? 35, duck: music?.duck ?? true };

  const make = async (id: MusicStyleId) => {
    setMaking(id);
    try {
      // Long enough to rarely repeat; the server loops it if it has to.
      const file = await generateMusic(id, seconds > 0 ? Math.min(600, Math.max(30, Math.ceil(seconds) + 4)) : 180);
      setStyle(id);
      onChange({ file, ...levels });
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not make the music.');
    } finally {
      setMaking(null);
    }
  };

  const pick = (file: File | undefined) => {
    if (!file) return;
    if (file.size > maxMb * 1024 * 1024) {
      onError(`Files up to ${maxMb} MB can be used.`);
      return;
    }
    setStyle(null);
    onChange({ file, ...levels });
  };

  const off = disabled || making !== null;
  return (
    <>
      <div className="acoustic-chips" role="group" aria-label="Background music">
        <button type="button" aria-pressed={!music} className={!music ? 'is-active' : ''} onClick={() => { setStyle(null); onChange(null); }} disabled={off}>None</button>
        {MUSIC_STYLES.map((m) => (
          <button key={m.id} type="button" title={m.mood} aria-pressed={!!music && style === m.id} className={music && style === m.id ? 'is-active' : ''} onClick={() => void make(m.id)} disabled={off}>
            {making === m.id ? <Loader2 size={14} className="acoustic-spin" aria-hidden="true" /> : <Music2 size={14} aria-hidden="true" />} {m.label}
          </button>
        ))}
        <button type="button" aria-pressed={!!music && !style} className={music && !style ? 'is-active' : ''} onClick={() => input.current?.click()} disabled={off}>
          <Upload size={14} aria-hidden="true" /> <span className="acoustic-chip-name">{music && !style ? music.file.name : 'Your music'}</span>
        </button>
        <input ref={input} type="file" accept="audio/*,.mp3,.wav,.m4a,.flac,.ogg" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      {music && (
        <div className="acoustic-sliders">
          <label>
            <span>Music volume <b>{music.volume}%</b></span>
            <input type="range" min={0} max={100} step={1} value={music.volume} onChange={(e) => onChange({ ...music, volume: Number(e.target.value) })} disabled={off} />
          </label>
          <label className="acoustic-toggle">
            <input type="checkbox" checked={music.duck} onChange={(e) => onChange({ ...music, duck: e.target.checked })} disabled={off} />
            <span><b>Lower it while speaking</b> · comes back up in the pauses</span>
          </label>
        </div>
      )}
      <p className="acoustic-hint">The ready-made styles are free to use anywhere. Preview to hear the mix.</p>
    </>
  );
};
