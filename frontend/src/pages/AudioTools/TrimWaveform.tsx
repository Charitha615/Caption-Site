import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { clock, type Trim } from './waveform';

/** Shortest part of a song that can be kept, in seconds. */
const MIN_LENGTH = 1;

interface Props {
  peaks: number[];
  duration: number;
  trim: Trim;
  onTrim: (trim: Trim) => void;
  /** Part of the song the current preview covers. */
  clip?: { start: number; length: number } | null;
  /** Local copy of the song, to play the kept part. */
  playable?: File | null;
  disabled?: boolean;
}

/** Waveform with draggable start and end handles; the part between them is kept. */
export const TrimWaveform: React.FC<Props> = ({ peaks, duration, trim, onTrim, clip, playable, disabled }) => {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<'start' | 'end' | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const url = useMemo(() => (playable ? URL.createObjectURL(playable) : null), [playable]);
  const [playing, setPlaying] = useState(false);
  const [head, setHead] = useState<number | null>(null);

  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  const pct = (t: number) => `${(Math.max(0, Math.min(duration, t)) / duration) * 100}%`;

  const timeAt = (clientX: number) => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return 0;
    return Math.max(0, Math.min(duration, ((clientX - rect.left) / rect.width) * duration));
  };

  const move = (which: 'start' | 'end', t: number) => {
    const next = which === 'start'
      ? { start: Math.min(t, trim.end - MIN_LENGTH), end: trim.end }
      : { start: trim.start, end: Math.max(t, trim.start + MIN_LENGTH) };
    onTrim({ start: Math.max(0, round(next.start)), end: Math.min(duration, round(next.end)) });
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (disabled) return;
    const t = timeAt(e.clientX);
    drag.current = Math.abs(t - trim.start) <= Math.abs(t - trim.end) ? 'start' : 'end';
    e.currentTarget.setPointerCapture(e.pointerId);
    move(drag.current, t);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (drag.current) move(drag.current, timeAt(e.clientX));
  };
  const onPointerUp = () => { drag.current = null; };

  const onKey = (which: 'start' | 'end') => (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 5 : 1;
    const now = which === 'start' ? trim.start : trim.end;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') move(which, now - step);
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') move(which, now + step);
    else if (e.key === 'Home') move(which, 0);
    else if (e.key === 'End') move(which, duration);
    else return;
    e.preventDefault();
  };

  const togglePlay = () => {
    const el = audio.current;
    if (!el) return;
    if (!el.paused) {
      el.pause();
      return;
    }
    if (el.currentTime < trim.start || el.currentTime >= trim.end - 0.1) el.currentTime = trim.start;
    void el.play();
  };

  const onTime = (e: React.SyntheticEvent<HTMLAudioElement>) => {
    const el = e.currentTarget;
    if (el.currentTime >= trim.end) {
      el.pause();
      el.currentTime = trim.start;
    }
    setHead(el.currentTime);
  };

  const whole = trim.start <= 0 && trim.end >= duration;
  const barWidth = 100 / Math.max(1, peaks.length);

  return (
    <div className={`trim-wave ${disabled ? 'is-disabled' : ''}`}>
      <div
        ref={box}
        className="trim-wave-box"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <svg className="trim-wave-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {peaks.map((p, i) => {
            const h = Math.max(2, p * 0.92);
            const t = ((i + 0.5) / peaks.length) * duration;
            return (
              <rect
                key={i}
                x={i * barWidth + barWidth * 0.15}
                width={barWidth * 0.7}
                y={50 - h / 2}
                height={h}
                className={t >= trim.start && t <= trim.end ? 'is-kept' : ''}
              />
            );
          })}
        </svg>
        <div className="trim-wave-shade" style={{ left: 0, width: pct(trim.start) }} />
        <div className="trim-wave-shade" style={{ left: pct(trim.end), right: 0 }} />
        {clip && <div className="trim-wave-clip" style={{ left: pct(clip.start), width: pct(clip.length) }} title="Preview clip" />}
        {head !== null && <div className="trim-wave-head" style={{ left: pct(head) }} />}
        {(['start', 'end'] as const).map((which) => (
          <div
            key={which}
            className={`trim-wave-handle trim-wave-handle-${which}`}
            style={{ left: pct(trim[which]) }}
            role="slider"
            tabIndex={disabled ? -1 : 0}
            aria-label={which === 'start' ? 'Trim start' : 'Trim end'}
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(trim[which])}
            aria-valuetext={clock(trim[which])}
            onKeyDown={onKey(which)}
          />
        ))}
      </div>
      <div className="trim-wave-row">
        {url && (
          <>
            <audio ref={audio} src={url} preload="metadata" onTimeUpdate={onTime} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
            <button type="button" className="trim-wave-btn" onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play the kept part'}>
              {playing ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />} {playing ? 'Pause' : 'Play kept part'}
            </button>
          </>
        )}
        <span className="trim-wave-times">
          {whole ? 'Whole song' : 'Keep'} <b>{clock(trim.start)}</b> – <b>{clock(trim.end)}</b> · {clock(trim.end - trim.start)}
        </span>
        {!whole && (
          <button type="button" className="trim-wave-btn" onClick={() => onTrim({ start: 0, end: duration })} disabled={disabled}>
            <RotateCcw size={14} aria-hidden="true" /> Whole song
          </button>
        )}
      </div>
    </div>
  );
};

const round = (t: number) => Math.round(t * 10) / 10;
