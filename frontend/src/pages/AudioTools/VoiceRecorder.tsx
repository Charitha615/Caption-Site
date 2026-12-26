import React, { useEffect, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import { Button } from '../../components/Button/Button';
import { startVoiceRecording } from '../../features/videoEditor/audio';
import { clock } from './waveform';

type Recording = Awaited<ReturnType<typeof startVoiceRecording>>;

/** Records the microphone and hands over the recording as a file. */
export const VoiceRecorder: React.FC<{ onRecorded: (file: File) => void; onError: (message: string) => void; disabled?: boolean }> = ({ onRecorded, onError, disabled }) => {
  const recording = useRef<Recording | null>(null);
  const closed = useRef(false);
  const [state, setState] = useState<'idle' | 'starting' | 'recording'>('idle');
  const [seconds, setSeconds] = useState(0);

  // Lets go of the microphone when the page or the tab closes mid-recording.
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      recording.current?.cancel();
    };
  }, []);

  useEffect(() => {
    if (state !== 'recording') return;
    const since = performance.now();
    const timer = window.setInterval(() => setSeconds((performance.now() - since) / 1000), 250);
    return () => window.clearInterval(timer);
  }, [state]);

  const start = async () => {
    setState('starting');
    setSeconds(0);
    try {
      const started = await startVoiceRecording();
      if (closed.current) {
        started.cancel();
        return;
      }
      recording.current = started;
      setState('recording');
    } catch (err) {
      setState('idle');
      onError(err instanceof Error ? err.message : 'Could not start recording.');
    }
  };

  const stop = async () => {
    const current = recording.current;
    recording.current = null;
    setState('idle');
    if (!current) return;
    if (seconds < 1) {
      current.cancel();
      onError('That was too short. Record at least a second.');
      return;
    }
    onRecorded(await current.stop());
  };

  return (
    <div className="acoustic-recorder">
      {state === 'recording' ? (
        <>
          <Button variant="danger" startIcon={<Square size={14} aria-hidden="true" />} onClick={() => void stop()}>Stop</Button>
          <span className="acoustic-recording" role="timer"><i aria-hidden="true" /> Recording {clock(seconds)}</span>
        </>
      ) : (
        <>
          <Button variant="primary" startIcon={<Mic size={16} aria-hidden="true" />} onClick={() => void start()} disabled={disabled || state === 'starting'}>
            {state === 'starting' ? 'Starting…' : 'Record your voice'}
          </Button>
          <span>Then clean it up, add music or change the voice.</span>
        </>
      )}
    </div>
  );
};
