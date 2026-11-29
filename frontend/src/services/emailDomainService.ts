import { apiClient } from './api';
import type { ApiResponse } from '../types/api';

export interface BlockedDomain {
  domain: string;
  /** admin: blocked by an admin · auto: found to be temp mail · allowed: an admin unblocked it */
  source: 'admin' | 'auto' | 'allowed';
  by: string | null;
  accounts: number;
  created_at: string | null;
}

/** Admins: email domains that can't sign up or get the trial. */
export const emailDomainService = {
  async list(): Promise<BlockedDomain[]> {
    const res = await apiClient.get<ApiResponse<{ domains: BlockedDomain[] }>>('/admin/email-domains');
    return res.data.data.domains;
  },
  async block(domain: string): Promise<{ domain: string; accounts: number }> {
    const res = await apiClient.post<ApiResponse<{ domain: string; accounts: number }>>('/admin/email-domains', { domain }, { silent: true });
    return res.data.data;
  },
  async unblock(domain: string): Promise<void> {
    await apiClient.delete(`/admin/email-domains/${encodeURIComponent(domain)}`);
  },
};
