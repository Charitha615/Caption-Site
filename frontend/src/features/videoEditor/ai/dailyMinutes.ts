import axios from 'axios';
import { useUsageStore } from '../../../stores/usageStore';

/** The limit a free-tier Google key has on captioning each day (see UsageService on the server). */
export const DAILY_LIMIT = 'free_key_caption_minutes_per_day';

/** Where the user turns on a paid key or sees Pro. */
export const REMOVE_LIMIT_ACTION = { label: 'Remove the daily limit', href: '/profile#ai-key' };

/** "2.8 minutes", "1 minute", "less than a minute". */
export function minutesText(minutes: number): string {
  if (minutes < 0.95) return 'less than a minute';
  const rounded = Math.round(minutes * 10) / 10;
  return rounded === 1 ? '1 minute' : `${rounded} minutes`;
}

/** "1:30 PM", in the user's own time. */
const timeOf = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null;

const HOW_TO_GO_ON = 'To caption now, turn on billing for your Google API key (Account → Google AI key), or upgrade to Pro.';

/**
 * Checked before captioning starts: whether today's free caption minutes on a free-tier Google key
 * cover `neededSeconds` (null = not known; then only whether any are left). Resolves with a message
 * that explains it in plain words, or null when captioning can go ahead (or there is no such limit).
 */
export async function dailyMinutesProblem(neededSeconds: number | null): Promise<string | null> {
  try {
    await useUsageStore.getState().load(true);
  } catch {
    return null; // the server checks again; don't block on a failed refresh
  }
  const key = useUsageStore.getState().usage?.ai_key;
  const meter = key?.caption_minutes_today;
  if (!key || !meter || meter.limit == null) return null;
  const limit = meter.limit;
  const left = Math.max(0, limit - meter.used);
  const resets = timeOf(key.resets_at);
  const comeBack = resets ? `You get ${limit} more at ${resets}.` : `You get ${limit} more tomorrow.`;
  if (left < 0.1) return `You have used all ${limit} free caption minutes for today. ${comeBack} ${HOW_TO_GO_ON}`;
  const needed = neededSeconds === null ? 0 : neededSeconds / 60;
  if (needed > left + 0.05) {
    return `This video needs about ${minutesText(needed)} of captioning, but only ${minutesText(left)} of today's ${limit} free minutes are left. ${comeBack} ${HOW_TO_GO_ON}`;
  }
  return null;
}

/** Whether a failed request was refused by the free key's daily caption limit. */
export function isDailyLimitError(err: unknown): boolean {
  return axios.isAxiosError(err) && (err.response?.data as { limit?: string } | undefined)?.limit === DAILY_LIMIT;
}

/** When the daily limit stopped a run partway: what was done, and how to finish. */
export function stoppedByDailyLimit(added: number, unit: 'lines' | 'captions', finish: string): string {
  const key = useUsageStore.getState().usage?.ai_key;
  const limit = key?.caption_minutes_today.limit ?? 5;
  const resets = timeOf(key?.resets_at);
  const done = added > 0 ? `${added} ${unit} were added, but today's ${limit} free caption minutes ran out before the end.` : `Today's ${limit} free caption minutes are used up.`;
  return `${done} After ${resets ?? 'the daily reset'}, ${finish} to finish. ${HOW_TO_GO_ON}`;
}
