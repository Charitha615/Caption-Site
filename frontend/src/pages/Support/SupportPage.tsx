import React, { useEffect, useState } from 'react';
import { Bug, CheckCircle2, Clock, Wrench } from 'lucide-react';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { supportService, type IssueReport, type IssueStatus } from '../../services/supportService';
import { toAppError } from '../../services/errors';
import { Button } from '../../components/Button/Button';
import { ReportIssueDialog } from '../../features/support/ReportIssueDialog';
import { formatDateTime } from '../../utils/formatters';
import '../../features/support/support.css';

const STATUS: Record<IssueStatus, { label: string; icon: React.ReactNode }> = {
  open: { label: 'Sent', icon: <Clock size={14} aria-hidden="true" /> },
  in_progress: { label: 'Being fixed', icon: <Wrench size={14} aria-hidden="true" /> },
  resolved: { label: 'Resolved', icon: <CheckCircle2 size={14} aria-hidden="true" /> },
};

/** The problems the user reported, with their status and our answer. */
export const SupportPage: React.FC = () => {
  useDocumentTitle('My reports');
  const [issues, setIssues] = useState<IssueReport[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    supportService.mine()
      .then((list) => alive && setIssues(list))
      .catch((err) => alive && setError(toAppError(err).message));
    return () => {
      alive = false;
    };
  }, [reload]);

  return (
    <div className="admin-reviews">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div>
          <h2 className="page-heading">My reports</h2>
          <p className="page-subheading">Problems you reported. When one is fixed, you’ll also get a notification.</p>
        </div>
        <Button variant="primary" startIcon={<Bug size={16} aria-hidden="true" />} onClick={() => setReporting(true)}>Report a problem</Button>
      </div>
      {error && <div className="form-alert" role="alert">{error}</div>}
      <ul className="issue-list">
        {issues?.length === 0 && <li className="admin-empty">You haven’t reported anything yet. Use the bug button in the editors, or the button above.</li>}
        {issues?.map((issue) => (
          <li key={issue.uuid} className="issue-card">
            <div className="issue-card-head">
              <strong>{STATUS[issue.status].icon} {STATUS[issue.status].label}</strong>
              <span>· sent {formatDateTime(issue.created_at)}</span>
              {issue.resolved_at && <span>· resolved {formatDateTime(issue.resolved_at)}</span>}
            </div>
            <p className="issue-desc">{issue.description}</p>
            {issue.admin_reply && <p className="issue-reply"><b>Our reply</b>{issue.admin_reply}</p>}
          </li>
        ))}
      </ul>
      <ReportIssueDialog isOpen={reporting} onClose={() => { setReporting(false); setReload((n) => n + 1); }} source="app" />
    </div>
  );
};
