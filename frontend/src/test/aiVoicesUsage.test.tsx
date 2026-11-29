import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AiVoicesUsage } from '../features/account/AiVoicesUsage';

const now = new Date('2026-11-29T08:00:00Z');
const base = { used_today: 3, free_daily_limit: 10, limited_until: null, message: null };

describe('Plan & usage: AI voices', () => {
  it('shows voices made today and the free-tier note', () => {
    render(<AiVoicesUsage voices={base} now={now} />);

    expect(screen.getByText('3 AI voices made today')).toBeInTheDocument();
    expect(screen.getByText(/free tier allows about 10 voices a day/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Google AI Studio' })).toHaveAttribute('href', 'https://aistudio.google.com/apikey');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('warns while Google is refusing voices, with when they work again', () => {
    const message = 'Your Gemini API key has used its daily limit for AI voices.';
    render(<AiVoicesUsage voices={{ ...base, used_today: 1, limited_until: '2026-11-29T08:16:00Z', message }} now={now} />);

    expect(screen.getByText('1 AI voice made today')).toBeInTheDocument();
    const warning = screen.getByRole('status');
    expect(warning).toHaveTextContent(message);
    expect(warning).toHaveTextContent(/Available again around/);
  });

  it('hides a warning whose time has passed', () => {
    render(<AiVoicesUsage voices={{ ...base, limited_until: '2026-11-29T07:59:00Z', message: 'Limited' }} now={now} />);

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
