import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Captions, Clapperboard, PlusCircle, Search, X } from 'lucide-react';
import { useProjectStore } from '../../stores/projectStore';
import { useToastStore } from '../../stores/toastStore';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { Button } from '../../components/Button/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog/ConfirmDialog';
import { EmptyState } from '../../components/EmptyState/EmptyState';
import { RetryState } from '../../components/RetryState/RetryState';
import { Skeleton } from '../../components/Skeleton/Skeleton';
import { ProjectCard } from '../../features/projects/ProjectCard';
import { NewProjectDialog } from '../../features/projects/NewProjectDialog';
import { VideoProjectCard } from '../../features/projects/VideoProjectCard';
import { VIDEO_EDITOR_PATH } from '../../features/videoEditor/paths';
import { videoProjectService, type OnlineProject } from '../../features/videoEditor/projects/videoProjectService';
import { projectService } from '../../services/projectService';
import { toAppError } from '../../services/errors';
import type { Project, ProjectsListResponse } from '../../types/project';
// The search box uses the shared input styles; import them here so they load even when no Input component has.
import '../../components/Input/Input.css';
import './ProjectsPage.css';

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'processing', label: 'Processing' },
  { key: 'ready', label: 'Ready' },
  { key: 'draft', label: 'Draft' },
  { key: 'failed', label: 'Failed' },
] as const;
type FilterKey = (typeof FILTERS)[number]['key'];
type ProjectType = 'captions' | 'video';

/** Video editor projects saved to the account: one list (each plan keeps a few), searched here. */
const VideoProjectsList: React.FC<{ search: string; reloadKey: number; onDelete: (p: OnlineProject) => void; onCount: (n: number) => void }> = ({ search, reloadKey, onDelete, onCount }) => {
  const navigate = useNavigate();
  const [data, setData] = useState<{ projects: OnlineProject[]; limit: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    videoProjectService
      .list()
      .then((res) => {
        if (cancelled) return;
        setData(res);
        onCount(res.projects.length);
      })
      .catch((err) => !cancelled && setError(toAppError(err).message));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey, retry]);

  if (error) return <RetryState title="Could not load video projects" message={error} onRetry={() => setRetry((n) => n + 1)} />;
  if (!data) return <div className="projects-grid">{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} height={250} />)}</div>;

  const needle = search.trim().toLowerCase();
  const shown = needle ? data.projects.filter((p) => p.name.toLowerCase().includes(needle)) : data.projects;

  return (
    <>
      <p className="projects-type-note">
        Saved automatically while you edit: only the edit (clips, text, effects) is kept online, your video files stay on your device.
        {data.limit !== null && <> <strong>{data.projects.length} of {data.limit}</strong> used.</>}
      </p>
      {shown.length === 0 ? (
        <EmptyState
          title={needle ? 'No matching video projects' : 'No video projects yet'}
          description={needle ? `Nothing matches “${search}”.` : 'Open the video editor and start editing: your project is saved here automatically.'}
          action={!needle && <Button variant="primary" startIcon={<Clapperboard size={16} aria-hidden="true" />} onClick={() => navigate(VIDEO_EDITOR_PATH)}>Open video editor</Button>}
        />
      ) : (
        <div className="projects-grid">
          {shown.map((p) => <VideoProjectCard key={p.uuid} project={p} onDelete={onDelete} />)}
        </div>
      )}
    </>
  );
};

/** Project library. The URL (?status, ?search, ?page) is the source of truth, so links and Back work. */
export const ProjectsPage: React.FC = () => {
  useDocumentTitle('Projects');
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const status = (FILTERS.some((f) => f.key === params.get('status')) ? params.get('status') : 'all') as FilterKey;
  const search = params.get('search') ?? '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const type: ProjectType = params.get('type') === 'video' ? 'video' : 'captions';
  const [videoCount, setVideoCount] = useState<number | null>(null);
  const [videoToDelete, setVideoToDelete] = useState<OnlineProject | null>(null);

  const deleteProject = useProjectStore((s) => s.deleteProject);
  const addToast = useToastStore((s) => s.addToast);

  const [data, setData] = useState<ProjectsListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState(search);
  const [reloadKey, setReloadKey] = useState(0);
  const [projectToDelete, setProjectToDelete] = useState<Project | null>(null);
  const [showNewProject, setShowNewProject] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Keep the box in sync when the search comes from the navbar.
  const [lastSearch, setLastSearch] = useState(search);
  if (search !== lastSearch) {
    setLastSearch(search);
    setDraft(search);
  }

  const update = (next: { status?: string; search?: string; page?: number; type?: ProjectType }) => {
    const merged = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v === undefined || v === '' || v === 'all' || v === 'captions' || (k === 'page' && v === 1)) merged.delete(k);
      else merged.set(k, String(v));
    }
    setParams(merged, { replace: next.search !== undefined && next.page === undefined });
  };

  // Debounced search-as-you-type.
  useEffect(() => {
    if (draft === search) return;
    const t = window.setTimeout(() => update({ search: draft.trim(), page: 1 }), 350);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  useEffect(() => {
    if (type === 'video') return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    projectService
      .getProjects({ status: status === 'all' ? undefined : status, search: search || undefined, page })
      .then((res) => !cancelled && setData(res))
      .catch((err) => !cancelled && setError(toAppError(err).message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [status, search, page, reloadKey, type]);

  // The video tab's count, shown before that tab is opened.
  useEffect(() => {
    videoProjectService.list().then((d) => setVideoCount(d.projects.length)).catch(() => undefined);
  }, []);

  const confirmDelete = async () => {
    if (!projectToDelete) return;
    setDeleting(true);
    try {
      await deleteProject(projectToDelete.uuid);
      addToast({ type: 'success', message: `“${projectToDelete.name}” was deleted.` });
      setProjectToDelete(null);
      setReloadKey((k) => k + 1);
    } finally {
      setDeleting(false);
    }
  };

  const confirmDeleteVideo = async () => {
    if (!videoToDelete) return;
    setDeleting(true);
    try {
      await videoProjectService.remove(videoToDelete.uuid);
      addToast({ type: 'success', message: `“${videoToDelete.name}” was deleted.` });
      setVideoToDelete(null);
      setReloadKey((k) => k + 1);
    } catch (err) {
      addToast({ type: 'error', message: toAppError(err, 'Could not delete the video project.').message });
    } finally {
      setDeleting(false);
    }
  };

  const projects = data?.projects ?? [];
  const pagination = data?.pagination;

  return (
    <div className="projects-page-container">
      <div className="projects-top-bar">
        <div>
          <h2 className="page-heading">Projects</h2>
          <p className="page-subheading">Browse, open and manage your caption and video editor projects.</p>
        </div>
        {type === 'video' ? (
          <Button variant="primary" startIcon={<Clapperboard size={18} aria-hidden="true" />} onClick={() => navigate(VIDEO_EDITOR_PATH)}>
            Open video editor
          </Button>
        ) : (
          <Button variant="primary" startIcon={<PlusCircle size={18} aria-hidden="true" />} onClick={() => setShowNewProject(true)}>
            New project
          </Button>
        )}
      </div>

      <div className="projects-type-tabs" role="tablist" aria-label="Project type">
        <button type="button" role="tab" aria-selected={type === 'captions'} className={`projects-type-tab ${type === 'captions' ? 'is-active' : ''}`} onClick={() => update({ type: 'captions', status: 'all', page: 1 })}>
          <Captions size={16} aria-hidden="true" /> Caption projects
          {data && <span className="filter-pill-count">{data.counts.all}</span>}
        </button>
        <button type="button" role="tab" aria-selected={type === 'video'} className={`projects-type-tab ${type === 'video' ? 'is-active' : ''}`} onClick={() => update({ type: 'video', status: 'all', page: 1 })}>
          <Clapperboard size={16} aria-hidden="true" /> Video editor projects
          {videoCount !== null && <span className="filter-pill-count">{videoCount}</span>}
        </button>
      </div>

      <div className="projects-filters-row">
        <form role="search" className="projects-search-wrapper" onSubmit={(e) => { e.preventDefault(); update({ search: draft.trim(), page: 1 }); }}>
          <label htmlFor="project-search" className="sr-only">Search projects</label>
          <div className="input-wrapper">
            <span className="input-icon-start" aria-hidden="true"><Search size={18} /></span>
            <input
              id="project-search"
              type="search"
              className="input-field input-has-start-icon"
              placeholder="Search by title or description…"
              value={draft}
              maxLength={100}
              onChange={(e) => setDraft(e.target.value)}
            />
            {draft && (
              <button type="button" className="input-icon-end input-icon-button" aria-label="Clear search" onClick={() => { setDraft(''); update({ search: '', page: 1 }); }}>
                <X size={16} aria-hidden="true" />
              </button>
            )}
          </div>
        </form>

        {type === 'captions' && <div className="filter-pills-group" role="group" aria-label="Filter by status">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              className={`filter-pill ${status === f.key ? 'filter-pill-active' : ''}`}
              aria-pressed={status === f.key}
              onClick={() => update({ status: f.key, page: 1 })}
            >
              {f.label}
              {data && <span className="filter-pill-count"> ({data.counts[f.key]})</span>}
            </button>
          ))}
        </div>}
      </div>

      <div aria-live="polite" className="sr-only">
        {type === 'captions' && !loading && data ? `${pagination?.total ?? 0} projects found` : ''}
      </div>

      {type === 'video' ? (
        <VideoProjectsList search={search} reloadKey={reloadKey} onDelete={setVideoToDelete} onCount={setVideoCount} />
      ) : error ? (
        <RetryState title="Could not load projects" message={error} onRetry={() => setReloadKey((k) => k + 1)} />
      ) : loading && !data ? (
        <div className="projects-grid">
          {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} height={250} />)}
        </div>
      ) : projects.length === 0 ? (
        <EmptyState
          title={search || status !== 'all' ? 'No matching projects' : 'No projects yet'}
          description={search ? `Nothing matches “${search}”. Try another search or clear the filters.` : status !== 'all' ? 'No projects have this status.' : 'Create a project and upload a video to get started.'}
          action={
            search || status !== 'all' ? (
              <Button variant="secondary" onClick={() => { setDraft(''); setParams(new URLSearchParams()); }}>Clear filters</Button>
            ) : (
              <Button variant="primary" startIcon={<PlusCircle size={16} aria-hidden="true" />} onClick={() => setShowNewProject(true)}>New project</Button>
            )
          }
        />
      ) : (
        <div className="projects-grid" aria-busy={loading}>
          {projects.map((project) => <ProjectCard key={project.uuid} project={project} onDelete={setProjectToDelete} />)}
        </div>
      )}

      {type === 'captions' && pagination && pagination.last_page > 1 && (
        <nav className="projects-pagination" aria-label="Pagination">
          <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => update({ page: page - 1 })}>Previous</Button>
          <span aria-current="page" style={{ fontSize: '0.875rem', color: 'var(--text-muted)' }}>
            Page {pagination.current_page} of {pagination.last_page}
          </span>
          <Button variant="secondary" size="sm" disabled={page >= pagination.last_page} onClick={() => update({ page: page + 1 })}>Next</Button>
        </nav>
      )}

      <ConfirmDialog
        isOpen={!!projectToDelete}
        title="Delete project?"
        message={<p><strong>{projectToDelete?.name}</strong> and its video, captions and exports will be removed permanently.</p>}
        confirmLabel="Delete project"
        tone="danger"
        isLoading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setProjectToDelete(null)}
      />
      <ConfirmDialog
        isOpen={!!videoToDelete}
        title="Delete video project?"
        message={<p><strong>{videoToDelete?.name}</strong> will be removed from your account. Your video files on this device are not touched.</p>}
        confirmLabel="Delete project"
        tone="danger"
        isLoading={deleting}
        onConfirm={confirmDeleteVideo}
        onCancel={() => setVideoToDelete(null)}
      />

      <NewProjectDialog isOpen={showNewProject} onClose={() => setShowNewProject(false)} />
    </div>
  );
};
