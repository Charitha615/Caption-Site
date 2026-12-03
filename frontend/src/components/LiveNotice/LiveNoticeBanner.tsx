import React, { useEffect, useState } from 'react';
import { AlertTriangle, Info, X } from 'lucide-react';
import { useNotificationStore } from '../../stores/notificationStore';
import type { LiveNoticeLevel } from '../../services/notificationService';
import { safeStorage } from '../../utils/storage';
import './LiveNoticeBanner.css';

const ICON: Record<LiveNoticeLevel, React.ComponentType<{ size?: number }>> = {
  info: Info,
  warning: AlertTriangle,
  critical: AlertTriangle,
};

/** Remembers the id a user closed, so a dismissed banner stays gone until a new notice is raised. */
const DISMISS_KEY = 'live-notice-dismissed';

/**
 * The live notice: a site-wide banner the admin raises for every signed-in user. It rides the
 * notification bell's poll (so it appears within a minute on any page) and sits at the top of the
 * app, above the page itself — e.g. "Server updating soon, please save your work."
 */
export const LiveNoticeBanner: React.FC = () => {
  const notice = useNotificationStore((s) => s.liveNotice);
  const refreshUnread = useNotificationStore((s) => s.refreshUnread);
  const [dismissedId, setDismissedId] = useState<number | null>(() => {
    const raw = safeStorage.get(DISMISS_KEY);
    return raw ? Number(raw) : null;
  });

  // Fetch once on mount so the banner appears right away, not only on the bell's next tick.
  useEffect(() => {
    void refreshUnread().catch(() => undefined);
  }, [refreshUnread]);

  if (!notice || (notice.dismissible && dismissedId === notice.id)) return null;

  const Icon = ICON[notice.level] ?? Info;
  const dismiss = () => {
    safeStorage.set(DISMISS_KEY, String(notice.id));
    setDismissedId(notice.id);
  };

  return (
    <div className={`live-notice live-notice--${notice.level}`} role={notice.level === 'critical' ? 'alert' : 'status'} aria-live="polite">
      <span className="live-notice-icon" aria-hidden="true"><Icon size={18} /></span>
      <p className="live-notice-text">{notice.message}</p>
      {notice.dismissible && (
        <button type="button" className="live-notice-close" onClick={dismiss} aria-label="Dismiss notice">
          <X size={16} aria-hidden="true" />
        </button>
      )}
    </div>
  );
};
