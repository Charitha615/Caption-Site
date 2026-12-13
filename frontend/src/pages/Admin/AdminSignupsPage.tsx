import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ShieldAlert } from 'lucide-react';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useAuthStore } from '../../stores/authStore';
import { adminSignupService, type SignupPerson, type SignupPeriod, type SignupReport, type SignupSourceRow } from '../../services/adminSignupService';
import { formatDate, formatTimeAgo } from '../../utils/formatters';
import { toAppError } from '../../services/errors';
import { CampaignLinks } from './CampaignLinks';
import './AdminReviewsPage.css';

const PERIODS: Array<{ days: SignupPeriod; label: string }> = [
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: 0, label: 'All time' },
];

const percent = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—');
const money = (currency: string, amount: number) => (amount > 0 ? `${currency} ${amount.toLocaleString()}` : '—');
const rowKey = (r: Pick<SignupSourceRow, 'source' | 'medium' | 'campaign'>) => `${r.source ?? ''}|${r.medium ?? ''}|${r.campaign ?? ''}`;

/** Friendly names for the usual sources. */
const SOURCE_NAMES: Record<string, string> = {
  facebook: 'Facebook', tiktok: 'TikTok', youtube: 'YouTube', instagram: 'Instagram', whatsapp: 'WhatsApp', google: 'Google search', 'google.com': 'Google search',
};
const sourceLabel = (source: string | null) => (source ? SOURCE_NAMES[source] ?? source : 'Direct / unknown');

/** Sign-ups per day as small bars, with the busiest day marked. */
function DailyChart({ daily, allTime }: { daily: SignupReport['daily']; allTime: boolean }) {
  if (daily.length === 0) return null;
  const peak = Math.max(1, ...daily.map((d) => d.signups));
  const best = daily.reduce((a, b) => (b.signups > a.signups ? b : a), daily[0]!);
  return (
    <div className="admin-review admin-daily">
      <p className="admin-review-role">
        Sign-ups per day{allTime ? ' (last 90 days)' : ''} · busiest: <strong>{best.signups}</strong> on {formatDate(best.date)}
      </p>
      <div className="admin-spark admin-daily-bars" role="img" aria-label={`${daily.reduce((n, d) => n + d.signups, 0)} sign-ups, at most ${peak} a day`}>
        {daily.map((d) => <span key={d.date} className={d.signups ? 'is-on' : ''} style={{ height: `${Math.max(4, (d.signups / peak) * 100)}%` }} title={`${d.date}: ${d.signups}`} />)}
      </div>
    </div>
  );
}

/** Admin: which platforms, posts and creators bring sign-ups, and how many of them go Pro. */
export const AdminSignupsPage: React.FC = () => {
  useDocumentTitle('Sign-ups');
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin');
  const [days, setDays] = useState<SignupPeriod>(30);
  const [data, setData] = useState<SignupReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [people, setPeople] = useState<Record<string, SignupPerson[] | undefined>>({});

  const toggle = async (row: SignupSourceRow) => {
    const key = `${days}:${rowKey(row)}`;
    if (openRow === key) {
      setOpenRow(null);
      return;
    }
    setOpenRow(key);
    if (!people[key]) {
      const list = await adminSignupService.people(days, row).catch(() => [] as SignupPerson[]);
      setPeople((all) => ({ ...all, [key]: list }));
    }
  };

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    adminSignupService.report(days)
      .then((report) => {
        if (!active) return;
        setData(report);
        setError(null);
      })
      .catch((err) => active && setError(toAppError(err, 'Could not load sign-ups.').message));
    return () => { active = false; };
  }, [isAdmin, days, reload]);

  if (!isAdmin) {
    return (
      <div className="admin-reviews">
        <p className="admin-empty"><ShieldAlert size={18} aria-hidden="true" /> Only admins can see sign-up sources.</p>
      </div>
    );
  }

  return (
    <div className="admin-reviews">
      <div>
        <h2 className="page-heading">Sign-ups</h2>
        <p className="page-subheading">
          Where new users came from. Make a campaign link below for each post or ad (like <code>sinsub.cc/?utm_source=facebook&amp;utm_medium=post&amp;utm_campaign=text-captions</code>),
          or give a creator <code>sinsub.cc/?ref=theirname</code>.
        </p>
      </div>

      <CampaignLinks onChanged={() => setReload((n) => n + 1)} />

      <h3 className="admin-user-h">All sources</h3>
      <p className="admin-review-role admin-sources-intro">
        Every place people came from, best first. “Used it” means they made captions, exported or used an AI tool at least once. Open a row to see who they are.
      </p>
      <div className="admin-tabs" role="tablist" aria-label="Period">
        {PERIODS.map((p) => (
          <button
            key={p.days}
            type="button"
            role="tab"
            aria-selected={days === p.days}
            className={`admin-tab ${days === p.days ? 'is-on' : ''}`}
            onClick={() => setDays(p.days)}
          >
            {p.label}
          </button>
        ))}
      </div>

      {error && <div className="form-alert" role="alert">{error}</div>}

      {data && (
        <>
          <div className="admin-stats">
            <div className="admin-stat"><span className="admin-stat-value">{data.totals.signups}</span><span className="admin-stat-label">Sign-ups</span></div>
            <div className="admin-stat"><span className="admin-stat-value">{data.totals.active}</span><span className="admin-stat-label">Used the app ({percent(data.totals.active, data.totals.signups)})</span></div>
            <div className="admin-stat"><span className="admin-stat-value">{data.totals.paid}</span><span className="admin-stat-label">Went Pro ({percent(data.totals.paid, data.totals.signups)})</span></div>
            <div className="admin-stat"><span className="admin-stat-value">{money(data.currency, data.totals.revenue)}</span><span className="admin-stat-label">Paid by them</span></div>
            <div className="admin-stat"><span className="admin-stat-value">{percent(data.totals.tracked, data.totals.signups)}</span><span className="admin-stat-label">With a known source</span></div>
          </div>

          <DailyChart daily={data.daily} allTime={days === 0} />

          {data.sources.length === 0
            ? <p className="admin-empty">No sign-ups in this period.</p>
            : (
              <ul className="admin-sources" role="tabpanel" aria-label="Sources">
                {data.sources.map((row) => {
                  // Lists are kept per period, so switching periods shows the right people.
                  const key = `${days}:${rowKey(row)}`;
                  const isOpen = openRow === key;
                  return (
                    <li key={key} className={`admin-source ${isOpen ? 'is-open' : ''}`}>
                      <button type="button" className="admin-source-head" aria-expanded={isOpen} onClick={() => void toggle(row)}>
                        <span className="admin-source-name">
                          <strong>{row.link_name ?? sourceLabel(row.source)}</strong>
                          <span className="admin-muted">{row.link_name ? sourceLabel(row.source) : ''}{[row.medium, row.campaign].filter(Boolean).map((t) => ` · ${t}`).join('')}</span>
                        </span>
                        <span className="admin-source-nums">
                          <span><b>{row.signups}</b> sign-ups</span>
                          <span><b>{row.active}</b> used it <span className="admin-muted">({percent(row.active, row.signups)})</span></span>
                          <span><b>{row.paid}</b> Pro <span className="admin-muted">({percent(row.paid, row.signups)})</span></span>
                          <span><b>{money(data.currency, row.revenue)}</b></span>
                          {row.last_signup_at && <span className="admin-muted">last {formatTimeAgo(row.last_signup_at)}</span>}
                        </span>
                        <ChevronDown size={16} aria-hidden="true" className="admin-source-chevron" />
                      </button>
                      {isOpen && (
                        <div className="admin-source-people">
                          {!people[key] ? <p className="admin-review-role">Loading…</p> : people[key]!.length === 0 ? <p className="admin-review-role">Nobody.</p> : (
                            <ul className="admin-profile-list">
                              {people[key]!.map((u) => (
                                <li key={u.uuid}>
                                  <span><Link to={`/admin/users?user=${u.uuid}`}>{u.name}</Link> <span className="admin-muted">{u.email}</span></span>
                                  <span className="admin-muted">
                                    {u.plan_label} · {u.projects} projects · {u.actions} actions{u.paid ? ` · paid ${money(data.currency, u.paid)}` : ''}{u.created_at ? ` · joined ${formatDate(u.created_at)}` : ''}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
        </>
      )}
    </div>
  );
};
