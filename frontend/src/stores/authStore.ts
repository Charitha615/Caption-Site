import { create } from 'zustand';
import { STORAGE_KEYS } from '../config/constants';
import { authService } from '../services/authService';
import { safeStorage } from '../utils/storage';
import { useAiKeyStore } from './aiKeyStore';
import { useUsageStore } from './usageStore';
import { useSettingsStore } from './settingsStore';
import type { LoginCredentials, RegisterCredentials, User } from '../types/auth';

interface AuthState {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  isInitialized: boolean;

  /** `remember: false` keeps the session only until the browser is closed. */
  login: (credentials: LoginCredentials, remember?: boolean) => Promise<void>;
  register: (credentials: RegisterCredentials) => Promise<void>;
  loginWithGoogle: (accessToken: string, remember?: boolean) => Promise<void>;
  logout: () => Promise<void>;
  fetchMe: () => Promise<void>;
  initializeAuth: () => Promise<void>;
  setUser: (user: User) => void;
}

/** Per-user caches that must not carry over to another account. */
function clearUserCaches(): void {
  useAiKeyStore.setState({ aiKey: null });
  useUsageStore.setState({ usage: null, loadedAt: 0 });
  useSettingsStore.setState({ settings: null });
}

let watchingOtherTabs = false;

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  token: safeStorage.get(STORAGE_KEYS.AUTH_TOKEN),
  isAuthenticated: !!safeStorage.get(STORAGE_KEYS.AUTH_TOKEN),
  isLoading: false,
  isInitialized: false,

  login: async (credentials, remember = true) => {
    set({ isLoading: true });
    try {
      const data = await authService.login(credentials);
      safeStorage.set(STORAGE_KEYS.AUTH_TOKEN, data.token, { session: !remember });
      safeStorage.set(STORAGE_KEYS.USER_DATA, JSON.stringify(data.user), { session: !remember });
      set({
        user: data.user,
        token: data.token,
        isAuthenticated: true,
        isLoading: false,
      });
    } catch (error) {
      set({ isLoading: false });
      throw error;
    }
  },

  loginWithGoogle: async (accessToken, remember = true) => {
    set({ isLoading: true });
    try {
      const data = await authService.google(accessToken);
      safeStorage.set(STORAGE_KEYS.AUTH_TOKEN, data.token, { session: !remember });
      safeStorage.set(STORAGE_KEYS.USER_DATA, JSON.stringify(data.user), { session: !remember });
      set({ user: data.user, token: data.token, isAuthenticated: true, isLoading: false });
    } catch (error) {
      set({ isLoading: false });
      throw error;
    }
  },

  register: async (credentials) => {
    set({ isLoading: true });
    try {
      const data = await authService.register(credentials);
      safeStorage.set(STORAGE_KEYS.AUTH_TOKEN, data.token);
      safeStorage.set(STORAGE_KEYS.USER_DATA, JSON.stringify(data.user));
      set({
        user: data.user,
        token: data.token,
        isAuthenticated: true,
        isLoading: false,
      });
    } catch (error) {
      set({ isLoading: false });
      throw error;
    }
  },

  logout: async () => {
    try {
      if (get().token) {
        await authService.logout();
      }
    } catch {
      // Ignore network errors on logout
    } finally {
      safeStorage.remove(STORAGE_KEYS.AUTH_TOKEN);
      safeStorage.remove(STORAGE_KEYS.USER_DATA);
      set({
        user: null,
        token: null,
        isAuthenticated: false,
      });
      // Per-user caches must not leak into the next account signed in on this tab.
      clearUserCaches();
    }
  },

  setUser: (user) => {
    safeStorage.set(STORAGE_KEYS.USER_DATA, JSON.stringify(user));
    set({ user });
  },

  fetchMe: async () => {
    try {
      const user = await authService.getMe();
      safeStorage.set(STORAGE_KEYS.USER_DATA, JSON.stringify(user));
      set({ user, isAuthenticated: true });
    } catch (err) {
      // Only an explicit 401 ends the session; a network blip keeps the cached user.
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 401) {
        safeStorage.remove(STORAGE_KEYS.AUTH_TOKEN);
        safeStorage.remove(STORAGE_KEYS.USER_DATA);
        set({ user: null, token: null, isAuthenticated: false });
      }
    }
  },

  initializeAuth: async () => {
    if (!watchingOtherTabs && typeof window !== 'undefined') {
      watchingOtherTabs = true;
      window.addEventListener('storage', (event) => {
        if (event.key !== null && event.key !== STORAGE_KEYS.AUTH_TOKEN && event.key !== STORAGE_KEYS.USER_DATA) return;
        syncWithOtherTabs(event.key);
      });
    }
    const token = safeStorage.get(STORAGE_KEYS.AUTH_TOKEN);
    const cachedUser = safeStorage.get(STORAGE_KEYS.USER_DATA);

    if (token) {
      if (cachedUser) {
        try {
          set({ user: JSON.parse(cachedUser), token, isAuthenticated: true });
        } catch {
          // Ignore json parse error
        }
      }
      try {
        await get().fetchMe();
      } catch {
        // Handled in fetchMe
      }
    }

    set({ isInitialized: true });
  },
}));

/**
 * Another tab signed in, signed out or switched account. Every request reads the token from the
 * shared storage, so this tab must show the same account: otherwise it keeps showing the old
 * user (an admin's menu, say) while its requests already act as the new one.
 */
export function syncWithOtherTabs(changedKey: string | null): void {
  const store = useAuthStore.getState();
  const token = safeStorage.get(STORAGE_KEYS.AUTH_TOKEN);
  if (token === store.token) {
    // Same account: take its updated details (e.g. a name changed in the other tab).
    if (changedKey === STORAGE_KEYS.USER_DATA && token) {
      try {
        const cached = safeStorage.get(STORAGE_KEYS.USER_DATA);
        if (cached) useAuthStore.setState({ user: JSON.parse(cached) });
      } catch {
        /* ignore a half-written value */
      }
    }
    return;
  }
  clearUserCaches();
  if (!token) {
    useAuthStore.setState({ user: null, token: null, isAuthenticated: false });
    return;
  }
  // A different account: nothing of the old user is shown while the new one loads.
  useAuthStore.setState({ user: null, token, isAuthenticated: true });
  void store.fetchMe();
}
