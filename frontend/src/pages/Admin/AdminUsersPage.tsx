import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { KeyRound, LogOut, Mail, MessageCircle, Monitor, RotateCcw, Search, Send, ShieldAlert, Smartphone, Tablet, Trash2, UserCog, X } from 'lucide-react';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useAuthStore } from '../../stores/authStore';
import { useToastStore } from '../../stores/toastStore';
import { adminUserService, type AdminUser, type AdminUserList, type UserInsights, type UserSegment, type UserSort } from '../../services/adminUserService';
import { ACTION_LABELS, SEGMENTS, activityLabel, segmentLabel } from './userSegments';
import { toAppError } from '../../services/errors';
import { Button } from '../../components/Button/Button';
import { Badge } from '../../components/Badge/Badge';
import { Modal } from '../../components/Modal/Modal';
import { ConfirmDialog } from '../../components/ConfirmDialog/ConfirmDialog';
import { formatDate, formatDateTime, formatTimeAgo } from '../../utils/formatters';
import './AdminReviewsPage.css';
import { BlockedDomains } from '../../features/admin/BlockedDomains';
import type { SignedInDevice } from '../../types/auth';

const PLAN_BADGE: Record<string, 'gray' | 'orange' | 'purple'> = { free: 'gray', pro: 'orange', unlimited: 'purple' };

const DEVICE_ICON = { desktop: Monitor, mobile: Smartphone, tablet: Tablet } as const;

const DEVICE_METHOD_LABEL: Record<NonNullable<SignedInDevice['sign_in_method']>, string> = {
  password: 'Email and password',
  google: 'Google',
  register: 'New account',
  master: 'Admin override',
};

type Confirm = 'usage' | 'signout' | 'projects';

const CONFIRM_TEXT: Record<Confirm, { title: string; message: string; label: string; danger: boolean }> = {
  usage: {
    title: 'Give a fresh month?',
    message: "Caption minutes, renders, exports and today's AI requests go back to 0. Past usage is kept in the records.",
    label: 'Reset usage',
    danger: false,
  },
  signout: { title: 'Sign out every device?', message: 'The user will need to sign in again everywhere. Their password stays the same.', label: 'Sign out', danger: false },
  projects: {
    title: 'Delete all their projects?',
    message: 'Every video, caption and export this user has will be deleted for good. The account stays. This cannot be undone.',
    label: 'Delete all projects',
    danger: true,
  },
};

/** "2026-12-28" for a date input, from an ISO date. */
const toDateInput = (iso: string | null) => (iso ? iso.slice(0, 10) : '');

/** Admin: everyone who has registered, their plan (incl. Unlimited, which is only given here), and account resets. */
export const AdminUsersPage: React.FC = () => {
  useDocumentTitle('Users');
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin');
  const addToast = useToastStore((s) => s.addToast);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [planFilter, setPlanFilter] = useState('');
  const [segment, setSegment] = useState<UserSegment | ''>('');
  const [sort, setSort] = useState<UserSort>('newest');
  const [insights, setInsights] = useState<UserInsights | null>(null);
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AdminUserList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  const [selected, setSelected] = useState<AdminUser | null>(null);
  const [plan, setPlan] = useState('free');
  const [expiresAt, setExpiresAt] = useState('');
  const [password, setPassword] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [devices, setDevices] = useState<SignedInDevice[] | null>(null);
  const [deviceBusy, setDeviceBusy] = useState<number | null>(null);

  // Search after the admin stops typing.
  useEffect(() => {
    const t = window.setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(t);
  }, [search]);

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    adminUserService.list({ search: query || undefined, plan: planFilter || undefined, segment: segment || undefined, sort, page })
      .then((list) => {
        if (!active) return;
        setData(list);
        setError(null);
      })
      .catch((err) => active && setError(toAppError(err, 'Could not load users.').message));
    return () => { active = false; };
  }, [isAdmin, query, planFilter, segment, sort, page, reload]);

  useEffect(() => {
    if (!isAdmin) return;
    adminUserService.insights().then(setInsights).catch(() => setInsights(null));
  }, [isAdmin, reload]);

  // A link like /admin/users?user=… (from a "New user" notification) opens that user.
  const linkedUuid = params.get('user');
  useEffect(() => {
    if (!isAdmin || !linkedUuid) return;
    adminUserService.get(linkedUuid).then((u) => void open(u)).catch(() => undefined);
    // `open` only sets state; re-running it on every render is not wanted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, linkedUuid]);

  const closeManage = () => {
    setSelected(null);
    if (params.has('user')) {
      params.delete('user');
      setParams(params, { replace: true });
    }
  };

  const pickSegment = (id: UserSegment | '') => {
    setSegment(id);
    setPage(1);
  };

  const open = async (user: AdminUser) => {
    setSelected(user);
    setPlan(user.plan);
    setExpiresAt(toDateInput(user.plan_expires_at));
    setPassword('');
    setFormError(null);
    setDevices(null);
    try {
      setSelected(await adminUserService.get(user.uuid));
    } catch {
      /* toast shown by the API client */
    }
    adminUserService.getSessions(user.uuid).then(setDevices).catch(() => setDevices([]));
  };

  const signOutOneDevice = async (device: SignedInDevice) => {
    if (!selected) return;
    setDeviceBusy(device.id);
    try {
      await adminUserService.signOutSession(selected.uuid, device.id);
      setDevices((list) => list?.filter((d) => d.id !== device.id) ?? null);
      addToast({ type: 'success', message: `${device.known ? `${device.browser} on ${device.os}` : 'That device'} was signed out.` });
    } catch (err) {
      addToast({ type: 'error', message: toAppError(err).message });
    } finally {
      setDeviceBusy(null);
    }
  };

  const updated = (user: AdminUser, message: string) => {
    setSelected(user);
    setPlan(user.plan);
    setExpiresAt(toDateInput(user.plan_expires_at));
    setReload((n) => n + 1);
    addToast({ type: 'success', message });
  };

  const run = async (key: string, task: () => Promise<void>) => {
    setBusy(key);
    setFormError(null);
    try {
      await task();
    } catch (err) {
      const e = toAppError(err);
      setFormError(Object.values(e.fieldErrors)[0]?.[0] ?? e.message);
    } finally {
      setBusy(null);
    }
  };

  const savePlan = () => run('plan', async () => {
    if (!selected) return;
    const user = await adminUserService.setPlan(selected.uuid, plan, plan === 'free' ? null : expiresAt || null);
    updated(user, `${user.name} is now on ${user.plan_label}${user.plan_expires_at ? ` until ${formatDate(user.plan_expires_at)}` : ''}.`);
  });

  const savePassword = () => run('password', async () => {
    if (!selected) return;
    await adminUserService.resetPassword(selected.uuid, password);
    setPassword('');
    addToast({ type: 'success', message: `New password set for ${selected.name}. Send it to them; they were signed out everywhere.` });
  });

  const runConfirm = () => {
    const action = confirm;
    if (!selected || !action) return;
    void run(action, async () => {
      if (action === 'usage') {
        updated(await adminUserService.resetUsage(selected.uuid), `${selected.name} has a fresh month.`);
      } else if (action === 'signout') {
        const n = await adminUserService.signOut(selected.uuid);
        setDevices([]);
        addToast({ type: 'success', message: `Signed out of ${n} ${n === 1 ? 'device' : 'devices'}.` });
      } else {
        const n = await adminUserService.deleteProjects(selected.uuid);
        updated(await adminUserService.get(selected.uuid), `Deleted ${n} ${n === 1 ? 'project' : 'projects'}.`);
      }
    }).finally(() => setConfirm(null));
  };

  if (!isAdmin) {
    return (
      <div className="admin-reviews">
        <p className="admin-empty"><ShieldAlert size={18} aria-hidden="true" /> Only admins can manage users.</p>
      </div>
    );
  }

  const usage = selected?.usage;
  const meter = (m?: { used: number; limit: number | null }) => (m ? `${m.used} / ${m.limit ?? '∞'}` : '—');

  return (
    <div className="admin-reviews">
      <div>
        <h2 className="page-heading">Users</h2>
        <p className="page-subheading">
          Everyone who has registered. Change a plan, or give <strong>Unlimited</strong> to special users. It is never sold on the pricing page.
        </p>
      </div>

      {insights && (
        <section className="admin-insights" aria-labelledby="insights-title">
          <h3 id="insights-title" className="admin-user-h">How people use {insights.total} accounts</h3>
          <div className="admin-segments">
            {SEGMENTS.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`admin-segment is-${s.tone} ${segment === s.id ? 'is-on' : ''}`}
                aria-pressed={segment === s.id}
                onClick={() => pickSegment(segment === s.id ? '' : s.id)}
                title={s.hint}
              >
                <span className="admin-segment-value">{insights.segments[s.id] ?? 0}</span>
                <span className="admin-segment-label">{s.label}</span>
              </button>
            ))}
          </div>
          {insights.top.length > 0 && (
            <div className="admin-top">
              <span className="admin-review-role">Most active (30 days):</span>
              {insights.top.map((u) => (
                <button key={u.uuid} type="button" className="admin-top-chip" onClick={() => void open(u)}>
                  {u.name} <span className="admin-muted">{u.actions_30d}</span>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {segment && (
        <div className="admin-segment-bar" role="status">
          <span>
            <strong>{segmentLabel(segment)}</strong>: {SEGMENTS.find((s) => s.id === segment)?.hint}
          </span>
          <span className="admin-segment-bar-actions">
            <Link className="btn btn-sm btn-primary" to={`/admin/notifications?audience=seg:${segment}${segment === 'free_heavy' || segment === 'lapsed' ? '&category=offer' : ''}`}>
              <Send size={14} aria-hidden="true" /> Message this group
            </Link>
            <button type="button" className="btn btn-sm btn-outline" onClick={() => pickSegment('')}><X size={14} aria-hidden="true" /> Clear</button>
          </span>
        </div>
      )}

      <div className="admin-user-filters">
        <label className="admin-user-search">
          <Search size={16} aria-hidden="true" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, email, source or campaign" aria-label="Search users" />
        </label>
        <select className="input-field admin-user-select" value={planFilter} onChange={(e) => { setPlanFilter(e.target.value); setPage(1); }} aria-label="Filter by plan">
          <option value="">All plans</option>
          {data?.plans.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
        </select>
        <select className="input-field admin-user-select" value={sort} onChange={(e) => { setSort(e.target.value as UserSort); setPage(1); }} aria-label="Sort users">
          <option value="newest">Newest first</option>
          <option value="active">Last active</option>
          <option value="usage">Most use (30 days)</option>
        </select>
        {data && <span className="admin-user-total">{data.meta.total} {data.meta.total === 1 ? 'user' : 'users'}</span>}
      </div>

      {error && <div className="form-alert" role="alert">{error}</div>}

      <ul className="admin-review-list">
        {data?.users.length === 0 && <li className="admin-empty">No users found.</li>}
        {data?.users.map((u) => (
          <li key={u.uuid} className="admin-review admin-user-row">
            <span className="admin-avatar" aria-hidden="true">{u.name.charAt(0).toUpperCase()}</span>
            <div className="admin-user-main">
              <p className="admin-review-name">
                {u.name} {u.role === 'admin' && <Badge variant="blue" size="sm">Admin</Badge>}
              </p>
              <p className="admin-review-role">{u.email}</p>
              <p className="admin-review-role">
                {u.projects_count} caption {u.projects_count === 1 ? 'project' : 'projects'}
                {u.video_projects_count ? <> · {u.video_projects_count} video edits</> : null}
                {u.created_at && <> · joined {formatDate(u.created_at)}</>}
                {u.last_active_at ? <> · active {formatTimeAgo(u.last_active_at)}</> : <> · never signed in since</>}
              </p>
              <p className="admin-review-role">
                <span className={`admin-activity is-${activityLabel(u).tone}`}>{activityLabel(u).label}</span> {u.actions_30d ?? 0} actions in 30 days
              </p>
              {u.signup?.source && (
                <p className="admin-review-role">Came from <strong>{[u.signup.source, u.signup.medium, u.signup.campaign].filter(Boolean).join(' · ')}</strong></p>
              )}
            </div>
            <div className="admin-user-plan">
              <Badge variant={PLAN_BADGE[u.plan] ?? 'gray'} size="sm">{u.plan_label}{u.on_trial ? ' · trial' : ''}</Badge>
              <span className="admin-review-role">
                {u.plan === 'free' ? (u.stored_plan && u.stored_plan !== 'free' ? `${u.stored_plan} ended` : '') : u.plan_expires_at ? `until ${formatDate(u.plan_expires_at)}` : 'no end date'}
              </span>
            </div>
            <Button size="sm" variant="outline" startIcon={<UserCog size={15} aria-hidden="true" />} onClick={() => void open(u)}>Manage</Button>
          </li>
        ))}
      </ul>

      {data && data.meta.last_page > 1 && (
        <div className="admin-review-actions">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
          <span className="admin-user-total">Page {data.meta.current_page} of {data.meta.last_page}</span>
          <Button size="sm" variant="outline" disabled={page >= data.meta.last_page} onClick={() => setPage((p) => p + 1)}>Next</Button>
        </div>
      )}

      <Modal isOpen={selected !== null} onClose={closeManage} title={selected ? selected.name : ''} description={selected?.email} size="md" dismissible={busy === null}>
        {selected && (
          <div className="admin-user-manage">
            <UserProfile user={selected} />

            <section aria-labelledby="plan-title">
              <h3 id="plan-title" className="admin-user-h">Plan</h3>
              <div className="admin-user-form">
                <label className="input-label">
                  Plan
                  <select className="input-field" value={plan} onChange={(e) => setPlan(e.target.value)}>
                    {data?.plans.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
                  </select>
                </label>
                {plan !== 'free' && (
                  <label className="input-label">
                    Ends on
                    <input type="date" className="input-field" value={expiresAt} min={new Date(Date.now() + 86400000).toISOString().slice(0, 10)} onChange={(e) => setExpiresAt(e.target.value)} />
                  </label>
                )}
                <Button size="sm" isLoading={busy === 'plan'} disabled={busy !== null} onClick={() => void savePlan()}>Save plan</Button>
              </div>
              <p className="ed-help admin-review-role">
                {plan === 'unlimited'
                  ? 'Unlimited: no limits and every Pro feature. Leave the end date empty to keep it for good.'
                  : plan === 'free'
                    ? 'Free has no end date.'
                    : 'Leave the end date empty to keep the plan with no end date.'}
              </p>
            </section>

            <section aria-labelledby="usage-title">
              <h3 id="usage-title" className="admin-user-h">This 30-day cycle{usage?.period && <> · resets {formatDate(usage.period.resets_at ?? usage.period.end)}</>}</h3>
              <dl className="admin-user-usage">
                <div><dt>Caption minutes</dt><dd>{meter(usage?.caption_minutes)}</dd></div>
                <div><dt>Video renders</dt><dd>{meter(usage?.renders)}</dd></div>
                <div><dt>Subtitle exports</dt><dd>{meter(usage?.exports)}</dd></div>
                <div><dt>AI requests today</dt><dd>{meter(usage?.ai_requests_today)}</dd></div>
                <div><dt>Storage (MB)</dt><dd>{meter(usage?.storage_mb)}</dd></div>
              </dl>
              {selected.usage_reset_at && <p className="admin-review-role">Usage last reset {formatDate(selected.usage_reset_at)}.</p>}
            </section>

            <section aria-labelledby="pw-title">
              <h3 id="pw-title" className="admin-user-h">Reset password</h3>
              <div className="admin-user-form">
                <label className="input-label">
                  New password
                  <input type="text" className="input-field" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 letters and numbers" autoComplete="new-password" />
                </label>
                <Button size="sm" variant="outline" startIcon={<KeyRound size={15} aria-hidden="true" />} isLoading={busy === 'password'} disabled={busy !== null || password.length < 8} onClick={() => void savePassword()}>
                  Set password
                </Button>
              </div>
              <p className="admin-review-role">Send the new password to the user. They are signed out of every device.</p>
            </section>

            <section aria-labelledby="devices-title">
              <h3 id="devices-title" className="admin-user-h">
                Signed-in devices{devices && <> ({devices.length})</>}
              </h3>
              {devices === null ? (
                <p className="admin-review-role">Loading devices…</p>
              ) : devices.length === 0 ? (
                <p className="admin-review-role">Not signed in on any device.</p>
              ) : (
                <ul className="admin-user-devices">
                  {devices.map((device) => {
                    const Icon = DEVICE_ICON[device.device];
                    const name = device.known ? `${device.browser} on ${device.os}` : 'Unknown device';
                    return (
                      <li key={device.id} className="admin-user-device">
                        <span className="admin-user-device-icon" aria-hidden="true"><Icon size={18} /></span>
                        <div className="admin-user-device-info">
                          <p className="admin-user-device-name">
                            {name}
                            {device.sign_in_method === 'master' && <span className="admin-user-device-tag">Admin override</span>}
                          </p>
                          <p className="admin-review-role">
                            Last active {formatTimeAgo(device.last_active_at)}
                            {device.ip_address && <> · IP {device.ip_address}</>}
                          </p>
                          <p className="admin-review-role">
                            Signed in <time dateTime={device.signed_in_at}>{formatDateTime(device.signed_in_at)}</time>
                            {device.sign_in_method && <> · {DEVICE_METHOD_LABEL[device.sign_in_method]}</>}
                          </p>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          startIcon={<LogOut size={14} aria-hidden="true" />}
                          isLoading={deviceBusy === device.id}
                          disabled={deviceBusy !== null}
                          onClick={() => void signOutOneDevice(device)}
                          aria-label={`Sign out ${name}`}
                        >
                          Sign out
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {formError && <div className="form-alert" role="alert">{formError}</div>}

            <section aria-labelledby="reset-title">
              <h3 id="reset-title" className="admin-user-h">Reset account</h3>
              <div className="admin-review-actions">
                <Button size="sm" variant="outline" startIcon={<RotateCcw size={15} aria-hidden="true" />} disabled={busy !== null} onClick={() => setConfirm('usage')}>Reset this month&apos;s usage</Button>
                <Button size="sm" variant="outline" startIcon={<LogOut size={15} aria-hidden="true" />} disabled={busy !== null} onClick={() => setConfirm('signout')}>Sign out all devices</Button>
                <Button size="sm" variant="danger" startIcon={<Trash2 size={15} aria-hidden="true" />} disabled={busy !== null || selected.projects_count === 0} onClick={() => setConfirm('projects')}>
                  Delete all projects ({selected.projects_count})
                </Button>
              </div>
            </section>
          </div>
        )}
      </Modal>

      <BlockedDomains />

      <ConfirmDialog
        isOpen={confirm !== null}
        title={confirm ? CONFIRM_TEXT[confirm].title : ''}
        message={confirm ? `${selected?.name}: ${CONFIRM_TEXT[confirm].message}` : ''}
        confirmLabel={confirm ? CONFIRM_TEXT[confirm].label : 'Confirm'}
        tone={confirm && CONFIRM_TEXT[confirm].danger ? 'danger' : 'default'}
        isLoading={busy !== null}
        onConfirm={runConfirm}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
};

/** Everything about one user: contact, how they signed up, how much they use the site, payments and projects. */
function UserProfile({ user }: { user: AdminUser }) {
  const d = user.details;
  const activity = activityLabel(user);
  const peak = Math.max(1, ...(d?.activity.map((a) => a.actions) ?? [1]));
  const wa = d?.whatsapp_number?.replace(/[^0-9]/g, '');
  return (
    <section className="admin-profile" aria-labelledby="profile-title">
      <h3 id="profile-title" className="sr-only">Profile</h3>
      <div className="admin-profile-contact">
        <a className="btn btn-sm btn-outline" href={`mailto:${user.email}`}><Mail size={14} aria-hidden="true" /> {user.email}</a>
        {wa && <a className="btn btn-sm btn-outline" href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer"><MessageCircle size={14} aria-hidden="true" /> {d?.whatsapp_number}</a>}
        <Link className="btn btn-sm btn-primary" to={`/admin/notifications?audience=user&email=${encodeURIComponent(user.email)}`}><Send size={14} aria-hidden="true" /> Message</Link>
      </div>
      <dl className="admin-profile-facts">
        <div><dt>Joined</dt><dd>{user.created_at ? formatDateTime(user.created_at) : '—'}</dd></div>
        <div><dt>Signed up with</dt><dd>{d ? (d.google ? 'Google' : 'Email and password') : '—'}{d && !d.email_verified && !d.google ? ' · email not verified' : ''}</dd></div>
        <div><dt>Came from</dt><dd>{user.signup?.source ? [user.signup.source, user.signup.medium, user.signup.campaign].filter(Boolean).join(' · ') : 'Direct / unknown'}</dd></div>
        <div><dt>Last active</dt><dd>{user.last_active_at ? formatTimeAgo(user.last_active_at) : '—'}</dd></div>
        <div><dt>Activity</dt><dd><span className={`admin-activity is-${activity.tone}`}>{activity.label}</span> · {user.actions_30d ?? 0} in 30 days{d ? `, ${d.actions_total} in all` : ''}</dd></div>
        <div><dt>Made</dt><dd>{user.projects_count} caption {user.projects_count === 1 ? 'project' : 'projects'} · {user.video_projects_count ?? 0} video {(user.video_projects_count ?? 0) === 1 ? 'edit' : 'edits'}</dd></div>
        <div><dt>Paid</dt><dd>{d ? (d.paid_total > 0 ? `LKR ${d.paid_total.toLocaleString()} (${d.payments_count} ${d.payments_count === 1 ? 'payment' : 'payments'})` : 'Nothing yet') : '—'}</dd></div>
        <div><dt>Contact</dt><dd>{d ? [d.whatsapp_opt_in ? 'WhatsApp OK' : 'No WhatsApp', d.email_updates ? 'update emails on' : 'update emails off'].join(' · ') : '—'}</dd></div>
        <div><dt>Own AI key</dt><dd>{d?.ai_key.configured ? `${d.ai_key.status ?? 'added'}${d.ai_key.tier ? ` · ${d.ai_key.tier} tier` : ''}` : 'None'}</dd></div>
        <div><dt>Feedback</dt><dd>{d?.review ? `${'★'.repeat(d.review.rating)} review` : 'No review'}{d?.issues_count ? ` · ${d.issues_count} problem reports` : ''}</dd></div>
      </dl>

      {d && (
        <>
          <div>
            <p className="admin-review-role">Actions per day, last 30 days</p>
            <div className="admin-spark" role="img" aria-label={`${d.activity.reduce((n, a) => n + a.actions, 0)} actions in the last 30 days`}>
              {d.activity.map((a) => (
                <span key={a.date} style={{ height: `${Math.max(4, (a.actions / peak) * 100)}%` }} className={a.actions ? 'is-on' : ''} title={`${a.date}: ${a.actions}`} />
              ))}
            </div>
          </div>
          {Object.keys(d.totals).length > 0 && (
            <dl className="admin-user-usage">
              {Object.entries(d.totals).map(([action, t]) => {
                const meta = ACTION_LABELS[action] ?? { label: action };
                return <div key={action}><dt>{meta.label}</dt><dd>{t.times}×{meta.amount ? <span className="admin-muted"> · {meta.amount(t.amount)}</span> : null}</dd></div>;
              })}
            </dl>
          )}
          {(d.recent_projects.length > 0 || d.recent_video_projects.length > 0) && (
            <div>
              <p className="admin-review-role">Latest work</p>
              <ul className="admin-profile-list">
                {d.recent_projects.map((p, i) => <li key={`p${i}`}><span>{p.name}</span><span className="admin-muted">Captions · {p.status}{p.created_at ? ` · ${formatDate(p.created_at)}` : ''}</span></li>)}
                {d.recent_video_projects.map((p, i) => <li key={`v${i}`}><span>{p.name}</span><span className="admin-muted">Video editor{p.updated_at ? ` · ${formatDate(p.updated_at)}` : ''}</span></li>)}
              </ul>
            </div>
          )}
          {d.payments.length > 0 && (
            <div>
              <p className="admin-review-role">Payments</p>
              <ul className="admin-profile-list">
                {d.payments.map((p) => (
                  <li key={p.reference}>
                    <span>{p.currency} {p.amount.toLocaleString()} · {p.period}</span>
                    <span className="admin-muted">{p.status}{p.created_at ? ` · ${formatDate(p.created_at)}` : ''} · {p.reference}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
