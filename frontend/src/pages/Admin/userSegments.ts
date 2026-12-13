import type { UserSegment } from '../../services/adminUserService';

/**
 * Groups of users by how they use the site (worked out on the server, see User::SEGMENTS), with
 * what each means and what the admin might do about it.
 */
export const SEGMENTS: Array<{ id: UserSegment; label: string; hint: string; tone: 'good' | 'brand' | 'warn' | 'bad' | 'muted' }> = [
  { id: 'new', label: 'New this week', hint: 'Joined in the last 7 days. Say hello.', tone: 'brand' },
  { id: 'active', label: 'Active this week', hint: 'Opened the app in the last 7 days.', tone: 'good' },
  { id: 'power', label: 'Power users', hint: 'The most active: 15+ actions in 30 days. Ask for a review.', tone: 'good' },
  { id: 'free_heavy', label: 'Free, but busy', hint: 'On Free with 5+ actions in 30 days. The best people for a Pro offer.', tone: 'warn' },
  { id: 'never_used', label: 'Signed up only', hint: 'Made an account but never made anything. Send a tip to get them started.', tone: 'muted' },
  { id: 'dormant', label: 'Gone quiet', hint: 'Used it before, nothing for 30+ days. Bring them back.', tone: 'muted' },
  { id: 'pro_ending', label: 'Pro ends soon', hint: 'A paid plan ending in the next 14 days. Remind them to renew.', tone: 'warn' },
  { id: 'lapsed', label: 'Pro ended', hint: 'Their paid plan has ended. A win-back offer may help.', tone: 'bad' },
];

export const segmentLabel = (id: string) => SEGMENTS.find((s) => s.id === id)?.label ?? id;

/** How the activity of one user reads at a glance. */
export function activityLabel(user: { actions_30d?: number; projects_count: number; video_projects_count?: number; last_active_at: string | null }): { label: string; tone: 'good' | 'brand' | 'muted' | 'warn' } {
  const actions = user.actions_30d ?? 0;
  const made = user.projects_count + (user.video_projects_count ?? 0);
  if (actions >= 15) return { label: 'Power user', tone: 'good' };
  if (actions >= 5) return { label: 'Regular', tone: 'brand' };
  if (actions > 0) return { label: 'Light use', tone: 'warn' };
  if (made === 0) return { label: 'Not started', tone: 'muted' };
  return { label: 'Quiet', tone: 'muted' };
}

const minutes = (seconds: number) => `${Math.round(seconds / 60)} min`;

/** Readable names of usage actions, and how to show their total amount. */
export const ACTION_LABELS: Record<string, { label: string; amount?: (total: number) => string }> = {
  caption_generation: { label: 'AI captions', amount: minutes },
  ai_request: { label: 'AI requests' },
  server_voice: { label: 'AI voice', amount: (n) => `${Math.round(n).toLocaleString()} chars` },
  export: { label: 'Subtitle exports' },
  video_render: { label: 'Video renders', amount: minutes },
  upload: { label: 'Uploads', amount: (bytes) => `${(bytes / 1048576).toFixed(0)} MB` },
};
