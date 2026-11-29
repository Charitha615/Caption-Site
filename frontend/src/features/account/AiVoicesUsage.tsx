import React from 'react';
import { AudioLines } from 'lucide-react';
import type { AiVoicesUsage as AiVoicesUsageData } from '../../types/project';
import { Progress } from '../../components/Progress/Progress';
import { meterPercent } from '../../stores/usageStore';

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const number = new Intl.NumberFormat();

/** The daily allowance resets at midnight UTC, shown in the viewer's own time ("5:30 AM" in Sri Lanka). */
const resetTime = timeFormat.format(new Date(Date.UTC(2000, 0, 1)));
const dayTimeFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });

/** "3:41 PM", or "Mon 3:41 PM" when it's not today. */
function whenAvailable(iso: string, now: Date): string {
  const at = new Date(iso);
  return (at.toDateString() === now.toDateString() ? timeFormat : dayTimeFormat).format(at);
}

/**
 * Plan & usage: AI voice-overs made today with the user's own Gemini key, Google's free-tier
 * allowance, and a warning while Google is refusing voices because the key's limit was reached.
 */
export const AiVoicesUsage: React.FC<{ voices: AiVoicesUsageData; now?: Date }> = ({ voices, now = new Date() }) => {
  const limited = voices.limited_until && new Date(voices.limited_until) > now ? voices.limited_until : null;
  const count = `${voices.used_today} AI ${voices.used_today === 1 ? 'voice' : 'voices'} made today`;

  if (voices.included) {
    const used = voices.characters_today ?? 0;
    const cap = voices.characters_limit ?? null;
    const pct = meterPercent(used, cap);
    return (
      <div className="profile-ai-voices">
        <h4 id="ai-voices-heading" className="profile-ai-voices-title">
          <AudioLines size={16} aria-hidden="true" /> AI voices
        </h4>
        {cap === null ? (
          <p className="profile-card-sub"><strong>{count}</strong>. Included with your plan, with no daily limit.</p>
        ) : (
          <>
            <Progress
              label="Voice characters today"
              value={pct ?? 0}
              detail={`${number.format(used)} of ${number.format(cap)}`}
              size="sm"
              tone={pct !== null && pct >= 90 ? 'warning' : 'primary'}
            />
            <p className="profile-card-sub">
              <strong>{count}</strong>. Included with your plan, no API key needed. Resets every day at {resetTime}.
              After that, voices use your own Gemini API key if you add one below.
            </p>
          </>
        )}
        {limited && (
          <div className="form-alert profile-ai-voices-limit" role="status">
            {voices.message ?? 'Google is not making AI voices for your API key right now.'}{' '}
            <strong>Available again around {whenAvailable(limited, now)}.</strong>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="profile-ai-voices">
      <h4 id="ai-voices-heading" className="profile-ai-voices-title">
        <AudioLines size={16} aria-hidden="true" /> AI voices
      </h4>
      <p className="profile-card-sub">
        <strong>{count}</strong>. AI voices use your own Gemini API key. Google&rsquo;s free tier allows about{' '}
        {voices.free_daily_limit} voices a day; turn on billing for the key in{' '}
        <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">Google AI Studio</a> for more.
      </p>
      {limited && (
        <div className="form-alert profile-ai-voices-limit" role="status">
          {voices.message ?? 'Google is not making AI voices for your API key right now.'}{' '}
          <strong>Available again around {whenAvailable(limited, now)}.</strong>
        </div>
      )}
    </div>
  );
};
