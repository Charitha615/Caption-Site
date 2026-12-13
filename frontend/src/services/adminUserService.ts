import { apiClient } from './api';
import type { ApiResponse } from '../types/api';
import type { UsageSummary } from '../types/project';
import type { SignedInDevice } from '../types/auth';

export interface AdminUser {
  uuid: string;
  name: string;
  email: string;
  role: string;
  avatar_url: string | null;
  /** The plan in force now (a lapsed paid plan shows as `free`). */
  plan: string;
  plan_label: string;
  /** The plan saved on the account, even if it has ended. */
  stored_plan: string | null;
  plan_expires_at: string | null;
  projects_count: number;
  video_projects_count?: number;
  /** Actions (captions, AI requests, exports, renders, uploads) in the last 30 days. */
  actions_30d?: number;
  last_active_at: string | null;
  usage_reset_at: string | null;
  /** On the free Pro trial now. */
  on_trial?: boolean;
  trial_started_at?: string | null;
  created_at: string | null;
  /** Where they came from when they signed up (UTM tags or referring site). */
  signup?: { source: string | null; medium: string | null; campaign: string | null };
  usage?: UsageSummary;
  /** Only on a single user. */
  details?: AdminUserDetails;
}

export interface AdminUserDetails {
  whatsapp_number: string | null;
  whatsapp_opt_in: boolean;
  email_updates: boolean;
  email_verified: boolean;
  google: boolean;
  ai_key: { configured: boolean; hint: string | null; status: string | null; tier: string | null };
  first_action_at: string | null;
  last_action_at: string | null;
  actions_total: number;
  /** Per action: how many times, and the total amount (minutes, requests, files…). */
  totals: Record<string, { times: number; amount: number }>;
  /** Actions per day, the last 30 days. */
  activity: Array<{ date: string; actions: number }>;
  paid_total: number;
  payments_count: number;
  payments: Array<{ reference: string; amount: number; currency: string; period: string; status: string; created_at: string | null }>;
  recent_projects: Array<{ name: string; status: string; duration: number | null; created_at: string | null }>;
  recent_video_projects: Array<{ name: string; duration: number | null; updated_at: string | null }>;
  issues_count: number;
  review: { rating: number; body: string } | null;
}

export type UserSegment = 'new' | 'never_used' | 'active' | 'power' | 'free_heavy' | 'dormant' | 'pro_ending' | 'lapsed';
export type UserSort = 'newest' | 'active' | 'usage';

export interface UserInsights {
  total: number;
  segments: Record<UserSegment, number>;
  top: AdminUser[];
  thresholds: { power: number; offer: number };
}

export interface AdminUserList {
  users: AdminUser[];
  plans: Array<{ key: string; label: string }>;
  meta: { current_page: number; last_page: number; total: number };
}

/** Admin: registered users, their plans, and account resets. */
export const adminUserService = {
  async list(params: { search?: string; plan?: string; segment?: UserSegment; sort?: UserSort; page?: number }): Promise<AdminUserList> {
    const res = await apiClient.get<ApiResponse<AdminUserList>>('/admin/users', { params });
    return res.data.data;
  },

  async insights(): Promise<UserInsights> {
    const res = await apiClient.get<ApiResponse<UserInsights>>('/admin/users/insights');
    return res.data.data;
  },

  async get(uuid: string): Promise<AdminUser> {
    const res = await apiClient.get<ApiResponse<{ user: AdminUser }>>(`/admin/users/${uuid}`);
    return res.data.data.user;
  },

  /** No `expiresAt` = the plan never ends. */
  async setPlan(uuid: string, plan: string, expiresAt: string | null): Promise<AdminUser> {
    const res = await apiClient.put<ApiResponse<{ user: AdminUser }>>(`/admin/users/${uuid}/plan`, { plan, expires_at: expiresAt }, { silent: true });
    return res.data.data.user;
  },

  async resetPassword(uuid: string, password: string): Promise<void> {
    await apiClient.put(`/admin/users/${uuid}/password`, { password }, { silent: true });
  },

  async resetUsage(uuid: string): Promise<AdminUser> {
    const res = await apiClient.post<ApiResponse<{ user: AdminUser }>>(`/admin/users/${uuid}/usage-reset`);
    return res.data.data.user;
  },

  /** Every device this user is signed in on (includes admin "master password" sessions). */
  async getSessions(uuid: string): Promise<SignedInDevice[]> {
    const res = await apiClient.get<ApiResponse<{ sessions: SignedInDevice[] }>>(`/admin/users/${uuid}/sessions`);
    return res.data.data.sessions;
  },

  async signOutSession(uuid: string, id: number): Promise<void> {
    await apiClient.delete(`/admin/users/${uuid}/sessions/${id}`, { silent: true });
  },

  async signOut(uuid: string): Promise<number> {
    const res = await apiClient.post<ApiResponse<{ sessions: number }>>(`/admin/users/${uuid}/sign-out`);
    return res.data.data.sessions;
  },

  async deleteProjects(uuid: string): Promise<number> {
    const res = await apiClient.delete<ApiResponse<{ projects: number }>>(`/admin/users/${uuid}/projects`);
    return res.data.data.projects;
  },
};
