import { apiClient } from './api';
import type { ApiResponse } from '../types/api';

export type IssueStatus = 'open' | 'in_progress' | 'resolved';
export type IssueSource = 'caption-studio' | 'video-editor' | 'app';

export interface IssueReport {
  uuid: string;
  source: IssueSource;
  description: string;
  status: IssueStatus;
  admin_reply: string | null;
  attachment: { mime: string; size: number } | null;
  created_at: string;
  resolved_at: string | null;
  /** Admins only. */
  page_url?: string | null;
  context?: Record<string, string> | null;
  user?: { uuid: string; name: string; email: string; plan: string } | null;
}

export interface NewIssue {
  source: IssueSource;
  description: string;
  pageUrl: string;
  context: Record<string, string>;
  attachment: File | null;
}

export interface AdminIssueList {
  issues: IssueReport[];
  counts: Partial<Record<IssueStatus, number>>;
  meta: { current_page: number; last_page: number; total: number };
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
}

/** Keep in step with the server's support.chat limits. */
export const CHAT_MAX_MESSAGES = 16;
export const CHAT_MAX_CHARACTERS = 1000;

/** "Report a problem": users' reports, and the admin ticket list. */
export const supportService = {
  /** Support chat: sends the conversation so far (ending with the user's question) and returns the answer. */
  async chat(messages: ChatMessage[]): Promise<string> {
    const recent = messages.slice(-CHAT_MAX_MESSAGES).map(({ role, text }) => ({ role, text: text.slice(0, 4000) }));
    const res = await apiClient.post<ApiResponse<{ reply: string }>>('/support/chat', { messages: recent }, { silent: true, timeout: 60_000 });
    return res.data.data.reply;
  },

  async report(issue: NewIssue, onProgress?: (fraction: number) => void): Promise<IssueReport> {
    const form = new FormData();
    form.append('source', issue.source);
    form.append('description', issue.description);
    form.append('page_url', issue.pageUrl.slice(0, 500));
    Object.entries(issue.context).forEach(([k, v]) => form.append(`context[${k}]`, v.slice(0, 300)));
    if (issue.attachment) form.append('attachment', issue.attachment);
    const res = await apiClient.post<ApiResponse<{ issue: IssueReport }>>('/issues', form, {
      silent: true,
      timeout: 10 * 60_000,
      onUploadProgress: (e) => e.total && onProgress?.(e.loaded / e.total),
    });
    return res.data.data.issue;
  },

  async mine(): Promise<IssueReport[]> {
    const res = await apiClient.get<ApiResponse<{ issues: IssueReport[] }>>('/issues');
    return res.data.data.issues;
  },

  /** The screenshot or recording as a blob (it needs the sign-in token, so it can't be a plain link). */
  async attachment(uuid: string): Promise<Blob> {
    const res = await apiClient.get<Blob>(`/issues/${uuid}/attachment`, { responseType: 'blob' });
    return res.data;
  },

  async adminList(status: IssueStatus, page = 1): Promise<AdminIssueList> {
    const res = await apiClient.get<ApiResponse<AdminIssueList>>('/admin/issues', { params: { status, page } });
    return res.data.data;
  },

  async adminUpdate(uuid: string, status: IssueStatus, reply?: string): Promise<IssueReport> {
    const res = await apiClient.patch<ApiResponse<{ issue: IssueReport }>>(`/admin/issues/${uuid}`, { status, ...(reply !== undefined ? { reply } : {}) });
    return res.data.data.issue;
  },
};
