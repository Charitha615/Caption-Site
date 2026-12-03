import React, { useEffect, useState } from 'react';
import { AlertTriangle, Info, Megaphone, Radio } from 'lucide-react';
import { Button } from '../../components/Button/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog/ConfirmDialog';
import { useToastStore } from '../../stores/toastStore';
import { notificationService, type AdminLiveNotice, type LiveNotice, type LiveNoticeLevel } from '../../services/notificationService';
import { toAppError } from '../../services/errors';
import { formatDateTime } from '../../utils/formatters';
import './LiveNoticeAdmin.css';

const LEVELS: Array<{ value: LiveNoticeLevel; label: string; hint: string }> = [
  { value: 'info', label: 'Info (blue)', hint: 'A calm, everyday heads-up.' },
  { value: 'warning', label: 'Warning (amber)', hint: 'Something is coming — e.g. maintenance soon.' },
  { value: 'critical', label: 'Critical (red)', hint: 'Act now — e.g. server stopping. Cannot be dismissed.' },
];

const LEVEL_ICON: Record<LiveNoticeLevel, React.ComponentType<{ size?: number }>> = {
  info: Info,
  warning: AlertTriangle,
  critical: AlertTriangle,
};

/**
 * The live notice: a site-wide banner shown to every signed-in user on whatever page they are on
 * (not only the notification bell). Raise one for things like a server update, and take it down
 * when it is over. Only one shows at a time — raising a new one replaces it.
 */
export const LiveNoticeAdmin: React.FC = () => {
  const addToast = useToastStore((s) => s.addToast);
  const [current, setCurrent] = useState<LiveNotice | null>(null);
  const [history, setHistory] = useState<AdminLiveNotice[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState('');
  const [level, setLevel] = useState<LiveNoticeLevel>('warning');
  const [dismissible, setDismissible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDown, setConfirmDown] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    notificationService.liveNotices()
      .then((d) => { if (alive) { setCurrent(d.current); setHistory(d.notices); setLoaded(true); } })
      .catch(() => alive && setLoaded(true));
    return () => { alive = false; };
  }, [reload]);

  const raise = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!message.trim()) return;
    setBusy(true);
    try {
      await notificationService.raiseLiveNotice({ message: message.trim(), level, dismissible, expires_at: null });
      addToast({ type: 'success', message: 'Live notice is now showing to everyone.' });
      setMessage('');
      setReload((n) => n + 1);
    } catch (err) {
      const e2 = toAppError(err);
      addToast({ type: 'error', message: Object.values(e2.fieldErrors)[0]?.[0] ?? e2.message });
    } finally {
      setBusy(false);
    }
  };

  const takeDown = async () => {
    setBusy(true);
    try {
      const n = await notificationService.takeDownLiveNotice();
      addToast({ type: 'success', message: n > 0 ? 'Live notice taken down.' : 'Nothing was showing.' });
      setReload((c) => c + 1);
    } catch (err) {
      addToast({ type: 'error', message: toAppError(err).message });
    } finally {
      setBusy(false);
      setConfirmDown(false);
    }
  };

  const CurrentIcon = current ? LEVEL_ICON[current.level] : Info;

  return (
    <section className="admin-review live-admin" aria-labelledby="live-notice-title">
      <div className="live-admin-head">
        <Radio size={18} aria-hidden="true" />
        <div>
          <h3 id="live-notice-title" className="admin-user-h">Live notice</h3>
          <p className="admin-review-role">A banner shown to every signed-in user on whatever page they are on — right away. Use it for things like a server update.</p>
        </div>
      </div>

      {loaded && (
        current ? (
          <div className={`live-admin-current live-admin-current--${current.level}`} role="status">
            <span className="live-admin-current-icon" aria-hidden="true"><CurrentIcon size={18} /></span>
            <div className="live-admin-current-body">
              <p className="live-admin-current-msg">{current.message}</p>
              <p className="admin-review-role">Showing now · {current.dismissible ? 'users can close it' : 'users cannot close it'}</p>
            </div>
            <Button size="sm" variant="danger" isLoading={busy} onClick={() => setConfirmDown(true)}>Take down</Button>
          </div>
        ) : (
          <p className="admin-review-role live-admin-none">No live notice is showing.</p>
        )
      )}

      <form className="live-admin-form" onSubmit={(e) => void raise(e)}>
        <label className="input-label">
          Message
          <textarea
            className="input-field"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            maxLength={500}
            rows={2}
            placeholder="e.g. The server will be updated at 10:00 PM. Please save your work — editing will stop for a few minutes."
          />
        </label>

        <div className="live-admin-row">
          <label className="input-label live-admin-level">
            Level
            <select className="input-field" value={level} onChange={(e) => setLevel(e.target.value as LiveNoticeLevel)}>
              {LEVELS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
            </select>
          </label>
          <label className="live-admin-check">
            <input type="checkbox" checked={dismissible} onChange={(e) => setDismissible(e.target.checked)} />
            Let users close it
          </label>
        </div>
        <p className="admin-review-role">{LEVELS.find((l) => l.value === level)?.hint}</p>

        <Button type="submit" isLoading={busy} disabled={message.trim() === ''} startIcon={<Megaphone size={16} aria-hidden="true" />}>
          Show to everyone
        </Button>
      </form>

      {history.length > 0 && (
        <details className="live-admin-history">
          <summary>Past notices ({history.length})</summary>
          <ul>
            {history.map((n) => (
              <li key={n.id}>
                <span className={`live-admin-dot live-admin-dot--${n.level}`} aria-hidden="true" />
                <span className="live-admin-history-msg">{n.message}</span>
                <span className="admin-review-role">{n.active ? 'showing' : 'ended'}{n.created_at && ` · ${formatDateTime(n.created_at)}`}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <ConfirmDialog
        isOpen={confirmDown}
        title="Take down the live notice?"
        message="The banner will disappear for everyone."
        confirmLabel="Take down"
        tone="danger"
        isLoading={busy}
        onConfirm={takeDown}
        onCancel={() => setConfirmDown(false)}
      />
    </section>
  );
};
