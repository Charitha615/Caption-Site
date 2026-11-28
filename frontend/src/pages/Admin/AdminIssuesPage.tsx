import React, { useEffect, useState } from 'react';
import { CheckCircle2, Image as ImageIcon, PlayCircle, RotateCcw, ShieldAlert, Wrench } from 'lucide-react';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useAuthStore } from '../../stores/authStore';
import { useToastStore } from '../../stores/toastStore';
import { supportService, type AdminIssueList, type IssueReport, type IssueStatus } from '../../services/supportService';
import { toAppError } from '../../services/errors';
import { Button } from '../../components/Button/Button';
import { Modal } from '../../components/Modal/Modal';
import { formatDateTime } from '../../utils/formatters';
import './AdminReviewsPage.css';
import '../../features/support/support.css';

const TABS: Array<{ status: IssueStatus; label: string }> = [
  { status: 'open', label: 'New' },
  { status: 'in_progress', label: 'Working on it' },
  { status: 'resolved', label: 'Resolved' },
];

const SOURCE_LABELS: Record<string, string> = { 'caption-studio': 'Caption Studio', 'video-editor': 'Video editor', app: 'App' };

/** Admin: problems users reported from the editors. Resolving one tells the user, with the reply. */
export const AdminIssuesPage: React.FC = () => {
  useDocumentTitle('Problem reports');
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin');
  const addToast = useToastStore((s) => s.addToast);
  const [status, setStatus] = useState<IssueStatus>('open');
  const [data, setData] = useState<AdminIssueList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [media, setMedia] = useState<{ issue: IssueReport; url: string; video: boolean } | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!isAdmin) return;
    let alive = true;
    supportService.adminList(status)
      .then((d) => {
        if (!alive) return;
        setData(d);
        setError(null);
      })
      .catch((err) => alive && setError(toAppError(err).message));
    return () => {
      alive = false;
    };
  }, [isAdmin, status, reload]);

  useEffect(() => () => { if (media) URL.revokeObjectURL(media.url); }, [media]);

  const openMedia = async (issue: IssueReport) => {
    try {
      const blob = await supportService.attachment(issue.uuid);
      setMedia({ issue, url: URL.createObjectURL(blob), video: blob.type.startsWith('video/') });
    } catch (err) {
      addToast({ type: 'error', message: toAppError(err, 'Could not open the attachment.').message });
    }
  };

  const move = async (issue: IssueReport, next: IssueStatus) => {
    setBusy(issue.uuid);
    try {
      const reply = replies[issue.uuid];
      await supportService.adminUpdate(issue.uuid, next, next === 'resolved' ? reply ?? issue.admin_reply ?? '' : undefined);
      addToast({ type: 'success', message: next === 'resolved' ? 'Resolved. The user was told in their notifications.' : next === 'in_progress' ? 'Marked as being worked on.' : 'Opened again.' });
      setReload((n) => n + 1);
    } catch (err) {
      addToast({ type: 'error', message: toAppError(err).message });
    } finally {
      setBusy(null);
    }
  };

  if (!isAdmin) {
    return (
      <div className="admin-reviews">
        <p className="admin-empty"><ShieldAlert size={18} aria-hidden="true" /> Only admins can see problem reports.</p>
      </div>
    );
  }

  return (
    <div className="admin-reviews">
      <div>
        <h2 className="page-heading">Problem reports</h2>
        <p className="page-subheading">Problems users reported from the editors, with their screenshots and recordings. Resolve one with a short reply and the user is told in their notifications.</p>
      </div>

      <div className="admin-tabs" role="tablist" aria-label="Report status">
        {TABS.map((t) => (
          <button key={t.status} type="button" role="tab" aria-selected={status === t.status} className={`admin-tab ${status === t.status ? 'is-on' : ''}`} onClick={() => setStatus(t.status)}>
            {t.label} <span className="admin-tab-count">{data?.counts?.[t.status] ?? 0}</span>
          </button>
        ))}
      </div>

      {error && <div className="form-alert" role="alert">{error}</div>}

      <ul className="issue-list" role="tabpanel">
        {data?.issues.length === 0 && <li className="admin-empty">Nothing here.</li>}
        {data?.issues.map((issue) => (
          <li key={issue.uuid} className="issue-card">
            <div className="issue-card-head">
              <strong>{issue.user?.name ?? 'Deleted user'}</strong>
              <span>{issue.user?.email}</span>
              <span>· {issue.user?.plan === 'free' ? 'Free' : 'Pro'}</span>
              <span>· {SOURCE_LABELS[issue.source] ?? issue.source}</span>
              <span>· {formatDateTime(issue.created_at)}</span>
            </div>
            <p className="issue-desc">{issue.description}</p>
            <div className="issue-context">
              {issue.page_url && <span title={issue.page_url}>{issue.page_url}</span>}
              {Object.entries(issue.context ?? {}).map(([k, v]) => <span key={k} title={`${k}: ${v}`}>{k}: {v}</span>)}
            </div>
            {issue.status === 'resolved' && issue.admin_reply && <p className="issue-reply"><b>Your reply</b>{issue.admin_reply}</p>}
            <div className="issue-actions">
              {issue.attachment && (
                <Button size="sm" variant="outline" startIcon={issue.attachment.mime.startsWith('video/') ? <PlayCircle size={15} aria-hidden="true" /> : <ImageIcon size={15} aria-hidden="true" />} onClick={() => void openMedia(issue)}>
                  {issue.attachment.mime.startsWith('video/') ? 'Watch recording' : 'View screenshot'}
                </Button>
              )}
              {issue.status === 'open' && (
                <Button size="sm" variant="secondary" startIcon={<Wrench size={15} aria-hidden="true" />} isLoading={busy === issue.uuid} onClick={() => void move(issue, 'in_progress')}>Working on it</Button>
              )}
              {issue.status !== 'resolved' ? (
                <>
                  <textarea
                    aria-label="Reply to the user"
                    placeholder="Reply to the user (shown in their notification), e.g. Fixed in today’s update. Thanks!"
                    maxLength={2000}
                    value={replies[issue.uuid] ?? ''}
                    onChange={(e) => setReplies((r) => ({ ...r, [issue.uuid]: e.target.value }))}
                  />
                  <Button size="sm" variant="primary" startIcon={<CheckCircle2 size={15} aria-hidden="true" />} isLoading={busy === issue.uuid} onClick={() => void move(issue, 'resolved')}>Resolve &amp; tell the user</Button>
                </>
              ) : (
                <Button size="sm" variant="ghost" startIcon={<RotateCcw size={15} aria-hidden="true" />} isLoading={busy === issue.uuid} onClick={() => void move(issue, 'open')}>Open again</Button>
              )}
            </div>
          </li>
        ))}
      </ul>

      <Modal isOpen={media !== null} onClose={() => setMedia(null)} title={media ? `${media.video ? 'Recording' : 'Screenshot'} · ${media.issue.user?.name ?? ''}` : ''} size="lg">
        {media && <div className="issue-media">{media.video ? <video src={media.url} controls autoPlay playsInline /> : <img src={media.url} alt="Screenshot from the report" />}</div>}
      </Modal>
    </div>
  );
};
