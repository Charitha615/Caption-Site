import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const svc = vi.hoisted(() => ({ unread: vi.fn() }));
vi.mock('../services/notificationService', () => ({ notificationService: svc }));

import { LiveNoticeBanner } from '../components/LiveNotice/LiveNoticeBanner';
import { useNotificationStore } from '../stores/notificationStore';

const notice = (over = {}) => ({ id: 1, message: 'Server updating soon — please save your work.', level: 'warning' as const, dismissible: true, expires_at: null, created_at: null, ...over });

describe('Live notice banner', () => {
  beforeEach(() => {
    svc.unread.mockReset();
    svc.unread.mockResolvedValue({ unread: 0, liveNotice: null });
    window.localStorage.clear();
    window.sessionStorage.clear();
    useNotificationStore.setState({ unread: 0, recent: [], liveNotice: null, loaded: false });
  });

  it('shows nothing when there is no live notice', async () => {
    render(<LiveNoticeBanner />);
    await waitFor(() => expect(svc.unread).toHaveBeenCalled());
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows the notice and can be dismissed when dismissible', async () => {
    useNotificationStore.setState({ liveNotice: notice() });
    render(<LiveNoticeBanner />);

    expect(screen.getByText('Server updating soon — please save your work.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss notice' }));
    expect(screen.queryByText('Server updating soon — please save your work.')).not.toBeInTheDocument();
  });

  it('cannot be dismissed when the notice is not dismissible', () => {
    useNotificationStore.setState({ liveNotice: notice({ dismissible: false, level: 'critical' }) });
    render(<LiveNoticeBanner />);

    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dismiss notice' })).not.toBeInTheDocument();
  });
});
