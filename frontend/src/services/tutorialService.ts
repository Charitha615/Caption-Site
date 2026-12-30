import { apiClient } from './api';
import type { ApiResponse } from '../types/api';

/** What a how-to video is about, and the page that tool is on. Keys mirror backend Tutorial::CATEGORIES. */
export const TUTORIAL_CATEGORIES = [
  { key: 'start', label: 'Getting started', to: '/projects/create' },
  { key: 'captions', label: 'Captions', to: '/projects' },
  { key: 'styles', label: 'Caption styles', to: '/projects' },
  { key: 'video-editor', label: 'Video editor', to: '/video-editor' },
  { key: 'audio', label: 'Audio editor', to: '/audio-tools/acoustic-cover' },
  { key: 'ai', label: 'AI tools', to: '/video-editor' },
  { key: 'export', label: 'Export & download', to: '/projects' },
  { key: 'account', label: 'Account & billing', to: '/profile' },
] as const;

export type TutorialCategory = (typeof TUTORIAL_CATEGORIES)[number]['key'];

export interface Tutorial {
  uuid: string;
  title: string;
  description: string | null;
  category: TutorialCategory;
  youtube_id: string;
  sort_order: number;
  is_published: boolean;
}

export type TutorialInput = Omit<Tutorial, 'uuid' | 'youtube_id'> & { youtube_url: string };

export const tutorialService = {
  async list(): Promise<Tutorial[]> {
    const res = await apiClient.get<ApiResponse<{ tutorials: Tutorial[] }>>('/tutorials', { silent: true });
    return res.data.data.tutorials;
  },

  async create(input: TutorialInput): Promise<void> {
    await apiClient.post('/admin/tutorials', input, { silent: true });
  },

  async update(uuid: string, input: TutorialInput): Promise<void> {
    await apiClient.put(`/admin/tutorials/${uuid}`, input, { silent: true });
  },

  async remove(uuid: string): Promise<void> {
    await apiClient.delete(`/admin/tutorials/${uuid}`);
  },
};
