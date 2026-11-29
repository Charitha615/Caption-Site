import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, AxiosHeaders } from 'axios';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const auth = vi.hoisted(() => ({ login: vi.fn(), register: vi.fn(), logout: vi.fn(), getMe: vi.fn(), google: vi.fn(), checkEmail: vi.fn().mockResolvedValue({ status: 'ok', message: null }) }));
const googleAuth = vi.hoisted(() => ({ requestGoogleAccessToken: vi.fn(), enabled: true }));
vi.mock('../services/googleAuth', () => {
  class GoogleSignInCancelled extends Error {}
  return {
    GoogleSignInCancelled,
    get googleSignInEnabled() { return googleAuth.enabled; },
    requestGoogleAccessToken: googleAuth.requestGoogleAccessToken,
  };
});
vi.mock('../services/authService', () => ({ authService: auth }));

import { LoginPage } from '../pages/Login/LoginPage';
import { RegisterPage } from '../pages/Register/RegisterPage';
import { syncWithOtherTabs, useAuthStore } from '../stores/authStore';
import { useUsageStore } from '../stores/usageStore';
import { STORAGE_KEYS } from '../config/constants';
import { safeNextPath } from '../utils/navigation';

const renderAt = (path: string, element: React.ReactNode) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/login" element={element} />
        <Route path="/register" element={element} />
        <Route path="/dashboard" element={<p>Dashboard page</p>} />
        <Route path="/projects/:id" element={<p>Project page</p>} />
      </Routes>
    </MemoryRouter>,
  );

const user = { id: 1, uuid: 'u', name: 'Kasun', email: 'k@example.com', role: 'user', created_at: '', updated_at: '' };

describe('authentication', () => {
  beforeEach(() => {
    useAuthStore.setState({ user: null, token: null, isAuthenticated: false, isLoading: false });
    Object.values(auth).forEach((m) => m.mockReset());
    googleAuth.requestGoogleAccessToken.mockReset();
    googleAuth.enabled = true;
    localStorage.clear();
    sessionStorage.clear();
  });

  it('signs in, stores the token and goes to the requested page', async () => {
    auth.login.mockResolvedValue({ user, token: 'tok-1' });
    renderAt('/login?next=/projects/abc', <LoginPage />);

    await userEvent.type(screen.getByLabelText(/^email$/i), 'k@example.com');
    await userEvent.type(screen.getByLabelText(/^password/i), 'secret123');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByText('Project page')).toBeInTheDocument();
    expect(localStorage.getItem(STORAGE_KEYS.AUTH_TOKEN)).toBe('tok-1');
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
  });

  it('shows the server message when credentials are wrong', async () => {
    auth.login.mockRejectedValue(
      new AxiosError('bad', 'ERR_BAD_REQUEST', undefined, undefined, {
        status: 422, statusText: '', headers: {}, config: { headers: new AxiosHeaders() },
        data: { message: 'The provided credentials do not match our records.', errors: { email: ['The provided credentials do not match our records.'] } },
      }),
    );
    renderAt('/login', <LoginPage />);

    await userEvent.type(screen.getByLabelText(/^email$/i), 'k@example.com');
    await userEvent.type(screen.getByLabelText(/^password/i), 'nope');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/do not match/);
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });

  it('rejects open redirects after login', () => {
    expect(safeNextPath('//evil.example')).toBe('/dashboard');
    expect(safeNextPath('https://evil.example')).toBe('/dashboard');
    expect(safeNextPath('/projects/1')).toBe('/projects/1');
  });

  it('validates registration before calling the API', async () => {
    renderAt('/register', <RegisterPage />);

    await userEvent.type(screen.getByLabelText(/full name/i), 'කසුන්');
    await userEvent.type(screen.getByLabelText(/^email$/i), 'k@example.com');
    await userEvent.type(screen.getByLabelText(/^password/i), 'abcdefgh');
    await userEvent.type(screen.getByLabelText(/confirm password/i), 'abcdefgh');
    await userEvent.click(screen.getByRole('button', { name: /create account/i }));

    expect(screen.getByText('Use both letters and numbers.')).toBeInTheDocument();
    expect(auth.register).not.toHaveBeenCalled();
  });

  it('checks the email as soon as the person leaves the field', async () => {
    auth.checkEmail.mockImplementation(async (email: string) => email.endsWith('@epaiy.com')
      ? { status: 'disposable', message: 'Temporary or disposable email addresses can’t be used. Please use your own email, or continue with Google.' }
      : { status: 'ok', message: null });
    renderAt('/register', <RegisterPage />);

    await userEvent.type(screen.getByLabelText(/full name/i), 'Kasun');
    await userEvent.type(screen.getByLabelText(/^email$/i), 'yeyal81514@epaiy.com');
    await userEvent.click(screen.getByLabelText(/^password/i)); // moves to the next field
    expect(await screen.findByText(/disposable email addresses can’t be used/i)).toBeInTheDocument();
    expect(auth.checkEmail).toHaveBeenCalledWith('yeyal81514@epaiy.com');

    await userEvent.type(screen.getByLabelText(/^password/i), 'abcdef12');
    await userEvent.type(screen.getByLabelText(/confirm password/i), 'abcdef12');
    await userEvent.click(screen.getByRole('button', { name: /create account/i }));
    expect(auth.register).not.toHaveBeenCalled();

    await userEvent.clear(screen.getByLabelText(/^email$/i));
    await userEvent.type(screen.getByLabelText(/^email$/i), 'kasun@company.lk');
    await userEvent.tab();
    expect(await screen.findByText('✓ Looks good')).toBeInTheDocument();
  });

  it('registers and lands on the dashboard', async () => {
    auth.register.mockResolvedValue({ user, token: 'tok-2' });
    renderAt('/register', <RegisterPage />);

    await userEvent.type(screen.getByLabelText(/full name/i), 'කසුන්');
    await userEvent.type(screen.getByLabelText(/^email$/i), 'k@example.com');
    await userEvent.type(screen.getByLabelText(/^password/i), 'secret123');
    await userEvent.type(screen.getByLabelText(/confirm password/i), 'secret123');
    await userEvent.click(screen.getByRole('button', { name: /create account/i }));

    expect(await screen.findByText('Dashboard page')).toBeInTheDocument();
    expect(auth.register).toHaveBeenCalledWith({ name: 'කසුන්', email: 'k@example.com', password: 'secret123' });
  });

  it('keeps the session only for this browser session when "Keep me logged in" is off', async () => {
    auth.login.mockResolvedValue({ user, token: 'tok-session' });
    renderAt('/login', <LoginPage />);

    await userEvent.type(screen.getByLabelText(/^email$/i), 'k@example.com');
    await userEvent.type(screen.getByLabelText(/^password/i), 'secret123');
    await userEvent.click(screen.getByRole('checkbox', { name: /keep me logged in/i }));
    await userEvent.click(screen.getByRole('button', { name: /^sign in$/i }));

    expect(await screen.findByText('Dashboard page')).toBeInTheDocument();
    expect(sessionStorage.getItem(STORAGE_KEYS.AUTH_TOKEN)).toBe('tok-session');
    expect(localStorage.getItem(STORAGE_KEYS.AUTH_TOKEN)).toBeNull();
  });

  it('shows and hides the password', async () => {
    renderAt('/login', <LoginPage />);
    const input = screen.getByLabelText(/^password/i);
    expect(input).toHaveAttribute('type', 'password');
    await userEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(input).toHaveAttribute('type', 'text');
  });

  it('signs in with Google', async () => {
    googleAuth.requestGoogleAccessToken.mockResolvedValue('ya29.google-token');
    auth.google.mockResolvedValue({ user, token: 'tok-google' });
    renderAt('/login', <LoginPage />);

    await userEvent.click(screen.getByRole('button', { name: /continue with google/i }));

    expect(await screen.findByText('Dashboard page')).toBeInTheDocument();
    expect(auth.google).toHaveBeenCalledWith('ya29.google-token');
    expect(localStorage.getItem(STORAGE_KEYS.AUTH_TOKEN)).toBe('tok-google');
  });

  it('closing the Google popup is not an error', async () => {
    const { GoogleSignInCancelled } = await import('../services/googleAuth');
    googleAuth.requestGoogleAccessToken.mockRejectedValue(new GoogleSignInCancelled());
    renderAt('/register', <RegisterPage />);

    await userEvent.click(screen.getByRole('button', { name: /sign up with google/i }));

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(auth.google).not.toHaveBeenCalled();
  });

  it('explains when Google sign-in is not set up', async () => {
    googleAuth.enabled = false;
    renderAt('/login', <LoginPage />);
    await userEvent.click(screen.getByRole('button', { name: /continue with google/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/not set up yet/);
  });
});

describe('signing in on another tab', () => {
  const admin = { id: 1, uuid: 'a', name: 'Admin', email: 'admin@example.com', role: 'admin' };
  const member = { id: 2, uuid: 'm', name: 'Member', email: 'member@example.com', role: 'user' };

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem(STORAGE_KEYS.AUTH_TOKEN, 'admin-token');
    useAuthStore.setState({ user: admin as never, token: 'admin-token', isAuthenticated: true });
    useUsageStore.setState({ usage: { plan: { key: 'pro' } } as never, loadedAt: 1 });
  });

  it('shows the account the requests now use, never the old admin menu', async () => {
    auth.getMe.mockResolvedValue(member);
    // The other tab signs in as a member: the shared token changes.
    localStorage.setItem(STORAGE_KEYS.AUTH_TOKEN, 'member-token');
    syncWithOtherTabs(STORAGE_KEYS.AUTH_TOKEN);

    expect(useAuthStore.getState().user).toBeNull();
    expect(useAuthStore.getState().token).toBe('member-token');
    expect(useUsageStore.getState().usage).toBeNull();
    await vi.waitFor(() => expect(useAuthStore.getState().user?.role).toBe('user'));
  });

  it('signs this tab out when the other tab signs out, and keeps it when nothing changed', () => {
    syncWithOtherTabs(STORAGE_KEYS.AUTH_TOKEN);
    expect(useAuthStore.getState().user?.role).toBe('admin');

    localStorage.removeItem(STORAGE_KEYS.AUTH_TOKEN);
    syncWithOtherTabs(STORAGE_KEYS.AUTH_TOKEN);
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(useAuthStore.getState().user).toBeNull();
  });
});
