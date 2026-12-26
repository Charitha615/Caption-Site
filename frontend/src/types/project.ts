import type { OnlineProject } from '../features/videoEditor/projects/videoProjectService';
import type { PlanFeatures } from './auth';
export type ProjectStatus =
  | 'draft'
  | 'uploaded'
  | 'processing'
  | 'extracting_audio'
  | 'transcribing'
  | 'generating_captions'
  | 'ready'
  | 'rendering'
  | 'completed'
  | 'failed';

export interface CaptionWord {
  word: string;
  start: number;
  end: number;
  confidence?: number;
}

export interface Caption {
  id: number;
  uuid: string;
  project_id: number;
  transcript_id?: number | null;
  sequence: number;
  start_time: number;
  end_time: number;
  text: string;
  language?: string;
  style_id?: number | null;
  style_override?: Record<string, unknown> | null;
  metadata?: {
    words?: CaptionWord[];
    [key: string]: unknown;
  } | null;
  created_at?: string;
  updated_at?: string;
}

export interface Project {
  id: number;
  uuid: string;
  name: string;
  description?: string | null;
  /** The user gave their own script/captions; generation aligns it to the speech. */
  has_script?: boolean;
  /** Names/special words the AI should spell exactly. */
  vocabulary?: string | null;
  status: ProjectStatus;
  /** User-safe reason when status is 'failed'. */
  processing_error?: string | null;
  duration?: number | null;
  width?: number | null;
  height?: number | null;
  fps?: number | null;
  language: string;
  thumbnail?: string | null;
  video_url?: string | null;
  /** The Audio Editor changed the video's sound; the original can be put back. */
  sound_edited?: boolean;
  settings?: Record<string, unknown> | null;
  captions_count?: number;
  media_files_count?: number;
  /** Days until the project is deleted for being unused (any use restarts the count); null = never. */
  days_left?: number | null;
  deletes_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectStatusResponse {
  uuid: string;
  status: ProjectStatus;
  progress_percentage: number;
  phase: string;
  phase_label: string;
  is_processing: boolean;
  is_ready: boolean;
  is_failed: boolean;
  error?: string | null;
  /** While status is 'uploaded': seconds spent waiting for a queue worker. */
  queued_seconds?: number | null;
  /** While queued: why (e.g. "Google’s AI is busy — retrying automatically …"). */
  notice?: string | null;
  /** While processing: seconds the current phase has been running. */
  phase_seconds?: number | null;
  duration?: number | null;
  width?: number | null;
  height?: number | null;
  fps?: number | null;
  thumbnail?: string | null;
  language?: string;
  captions_count: number;
  updated_at?: string;
}

export interface CreateProjectPayload {
  name: string;
  description?: string;
  /** The user's own script or captions (plain text). */
  script?: string;
  /** Names and special words (brands, models, people) to spell exactly. */
  vocabulary?: string;
  language?: string;
  duration?: number;
  settings?: Record<string, unknown>;
}

export interface UpdateProjectPayload {
  name?: string;
  description?: string;
  script?: string | null;
  vocabulary?: string | null;
  language?: string;
  settings?: Record<string, unknown>;
}

export interface DashboardMetrics {
  total_projects: number;
  processing_projects: number;
  completed_projects: number;
  draft_projects: number;
  failed_projects: number;
  caption_minutes_used: number;
  caption_minutes_limit: number | null;
  rendered_videos_count: number;
  /** Video editor projects saved to the account; missing on older servers. */
  video_projects?: number;
}

export interface UsageMeter {
  used: number;
  /** null = unlimited */
  limit: number | null;
}

export interface UsageSummary {
  plan: { key: string; label: string; expires_at?: string | null };
  /** What the plan includes; missing on servers older than the Pro split. */
  features?: PlanFeatures;
  /** The current 30-day usage cycle (from registration or plan start); `end` is the day it resets. */
  period: { start: string; end: string; resets_at?: string };
  caption_minutes: UsageMeter;
  ai_requests_today: UsageMeter;
  exports: UsageMeter;
  renders: UsageMeter;
  storage_mb: UsageMeter;
  max_upload_mb: number | null;
  max_video_minutes: number | null;
  /** The free Pro trial (once per email). */
  trial?: { days: number; eligible: boolean; active: boolean; used: boolean; ends_at: string | null };
  /** AI voice-overs, made with the user's own Gemini key; missing on older servers. */
  ai_voices?: AiVoicesUsage;
  /** Whose Gemini key runs the AI, and today's limits that follow from it; missing on older servers. */
  ai_key?: AiKeyUsage;
}

export interface AiKeyUsage {
  /** platform = SinSub's key (plan limits); own_paid = own key with billing (no daily AI cap); own_free = own key on Google's free tier or not known yet. */
  source: 'platform' | 'own_paid' | 'own_free' | 'none';
  tier: 'free' | 'paid' | null;
  /** Captions use one AI call per part (no extra text pass) to fit Google's free tier. */
  economy: boolean;
  /** Captioning today on a free-tier key; `limit` null when there is no daily cap. */
  caption_minutes_today: UsageMeter;
  /** When Google's day ends (midnight Pacific) on an own key; null on SinSub's key. */
  resets_at: string | null;
}

export interface AiVoicesUsage {
  used_today: number;
  /** Google's free-tier voices per day for each speech model. */
  free_daily_limit: number;
  /** Set while Google is refusing voices for the key (its limit was reached), until it said to retry. */
  limited_until: string | null;
  message: string | null;
  /** The plan's AI runs on the platform's key (Pro): no own key needed, up to `characters_limit` voice characters a day. */
  included?: boolean;
  /** Voice characters made on the platform's key today. */
  characters_today?: number;
  /** Daily cap on the platform's key; null = no cap. */
  characters_limit?: number | null;
}

export interface DashboardData {
  summary: DashboardMetrics;
  usage: UsageSummary;
  recent_projects: Project[];
  /** Video editor projects (layouts saved to the account), newest first; missing on older servers. */
  recent_video_projects?: OnlineProject[];
}

export interface UploadedMedia {
  uuid: string;
  original_name: string;
  file_size: number;
}

export interface ProjectsListResponse {
  projects: Project[];
  pagination: {
    current_page: number;
    last_page: number;
    per_page: number;
    total: number;
  };
  counts: ProjectCounts;
}

export interface ProjectCounts {
  all: number;
  processing: number;
  ready: number;
  completed: number;
  draft: number;
  failed: number;
}
