import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Camera, CheckCircle2, Paperclip, Square, Trash2, Video } from 'lucide-react';
import { Modal } from '../../components/Modal/Modal';
import { Button } from '../../components/Button/Button';
import { supportService, type IssueSource } from '../../services/supportService';
import { toAppError } from '../../services/errors';
import { MAX_RECORDING_SECONDS, canCaptureScreen, canRecordScreen, reportContext, startRecording, takeScreenshot, type ScreenRecording } from './capture';
import './support.css';

/** Keep in step with the server's support.attachment_max_kb. */
const MAX_BYTES = 40 * 1024 * 1024;
const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime,.mov';

const sizeLabel = (bytes: number) => (bytes > 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`);
const isCancelled = (err: unknown) => err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'AbortError');

interface Props {
  isOpen: boolean;
  onClose: () => void;
  source: IssueSource;
  /** The project being edited, if any (helps to reproduce the problem). */
  projectUuid?: string | null;
  /** Extra class for the dialog box (e.g. `ed-dialog` in Caption Studio). */
  className?: string;
}

/**
 * "Report a problem": what went wrong, plus a screenshot, a short screen recording or a file.
 * The dialog steps aside while the screenshot or recording is taken, so it shows the problem.
 */
export function ReportIssueDialog({ isOpen, onClose, source, projectUuid, className }: Props) {
  const [description, setDescription] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [capturing, setCapturing] = useState<null | 'screenshot' | 'recording'>(null);
  const [seconds, setSeconds] = useState(0);
  const [sending, setSending] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const recordingRef = useRef<ScreenRecording | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  useEffect(() => () => recordingRef.current?.stop(), []);

  const reset = () => {
    setDescription('');
    setFile(null);
    setError(null);
    setSent(false);
    setSending(null);
  };
  const close = () => {
    if (sending !== null) return;
    if (sent) reset();
    onClose();
  };

  const attach = (picked: File) => {
    if (picked.size > MAX_BYTES) {
      setError(`That file is ${sizeLabel(picked.size)}. Attach one under ${sizeLabel(MAX_BYTES)} (keep recordings short).`);
      return;
    }
    setError(null);
    setFile(picked);
  };

  const screenshot = async () => {
    setError(null);
    setCapturing('screenshot');
    try {
      attach(await takeScreenshot());
    } catch (err) {
      if (!isCancelled(err)) setError(err instanceof Error ? err.message : 'Could not take the screenshot.');
    } finally {
      setCapturing(null);
    }
  };

  const record = async () => {
    setError(null);
    setCapturing('recording');
    try {
      const recording = await startRecording(setSeconds);
      recordingRef.current = recording;
      attach(await recording.done);
    } catch (err) {
      if (!isCancelled(err)) setError(err instanceof Error ? err.message : 'Could not record the screen.');
    } finally {
      recordingRef.current = null;
      setCapturing(null);
    }
  };

  const send = async () => {
    if (description.trim().length < 5) {
      setError('Tell us a little about what went wrong.');
      return;
    }
    setError(null);
    setSending(0);
    try {
      await supportService.report(
        {
          source,
          description: description.trim(),
          pageUrl: window.location.pathname + window.location.search,
          context: reportContext({ project: projectUuid }),
          attachment: file,
        },
        setSending,
      );
      setSent(true);
    } catch (err) {
      const e = toAppError(err, 'Could not send the report. Please try again.');
      setError(Object.values(e.fieldErrors)[0]?.[0] ?? e.message);
    } finally {
      setSending(null);
    }
  };

  const busy = sending !== null;
  const video = file?.type.startsWith('video/');

  return (
    <>
      <Modal isOpen={isOpen && capturing === null} onClose={close} title="Report a problem" size="md" className={className} dismissible={!busy}>
        {sent ? (
          <div className="report-sent" role="status">
            <CheckCircle2 size={34} aria-hidden="true" />
            <strong>Thanks, your report was sent.</strong>
            <p>We’ll look into it and tell you in your notifications when it’s fixed. You can follow it in <Link to="/support" onClick={close}>My reports</Link>.</p>
            <Button variant="primary" onClick={close}>Done</Button>
          </div>
        ) : (
          <div className="report-form">
            <label className="report-field">
              <span>What went wrong?</span>
              <textarea
                rows={4}
                maxLength={3000}
                value={description}
                disabled={busy}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="E.g. When I export with the Bold style, the old caption shows together with the new one."
                autoFocus
              />
            </label>

            <div className="report-field">
              <span>Show us (optional)</span>
              {file && preview ? (
                <div className="report-attachment">
                  {video ? <video src={preview} controls muted playsInline /> : <img src={preview} alt="Screenshot to send" />}
                  <div className="report-attachment-meta">
                    <span>{file.name} · {sizeLabel(file.size)}</span>
                    <button type="button" onClick={() => setFile(null)} disabled={busy} aria-label="Remove the attachment"><Trash2 size={15} aria-hidden="true" /> Remove</button>
                  </div>
                </div>
              ) : (
                <div className="report-capture">
                  {canCaptureScreen() && (
                    <button type="button" onClick={() => void screenshot()} disabled={busy}>
                      <Camera size={18} aria-hidden="true" /> <strong>Take a screenshot</strong>
                      <small>Pick this tab when asked</small>
                    </button>
                  )}
                  {canRecordScreen() && (
                    <button type="button" onClick={() => void record()} disabled={busy}>
                      <Video size={18} aria-hidden="true" /> <strong>Record the screen</strong>
                      <small>Up to {MAX_RECORDING_SECONDS} seconds</small>
                    </button>
                  )}
                  <button type="button" onClick={() => fileInput.current?.click()} disabled={busy}>
                    <Paperclip size={18} aria-hidden="true" /> <strong>Attach a file</strong>
                    <small>Picture or short video</small>
                  </button>
                  <input
                    ref={fileInput}
                    type="file"
                    accept={ACCEPT}
                    className="sr-only"
                    tabIndex={-1}
                    aria-label="Attach a picture or video"
                    onChange={(e) => {
                      const picked = e.target.files?.[0];
                      e.target.value = '';
                      if (picked) attach(picked);
                    }}
                  />
                </div>
              )}
            </div>

            {error && <p className="report-error" role="alert">{error}</p>}
            {busy && (
              <div className="report-progress" role="progressbar" aria-label="Sending the report" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((sending ?? 0) * 100)}>
                <span style={{ width: `${Math.max(4, (sending ?? 0) * 100)}%` }} />
              </div>
            )}
            <p className="report-hint">Your browser name and screen size are sent with the report to help us fix it.</p>
            <div className="report-actions">
              <Button variant="secondary" onClick={close} disabled={busy}>Cancel</Button>
              <Button variant="primary" onClick={() => void send()} isLoading={busy}>{busy ? 'Sending…' : 'Send report'}</Button>
            </div>
          </div>
        )}
      </Modal>
      {capturing === 'recording' && createPortal(
        <div className="report-recording" role="status">
          <span className="report-recording-dot" aria-hidden="true" />
          Recording {`0:${String(seconds).padStart(2, '0')}`} / 0:{MAX_RECORDING_SECONDS}
          <button type="button" onClick={() => recordingRef.current?.stop()}><Square size={12} aria-hidden="true" /> Stop</button>
        </div>,
        document.body,
      )}
    </>
  );
}
