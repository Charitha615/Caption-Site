import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowUpRight, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useAuthStore } from '../../stores/authStore';
import { toAppError } from '../../services/errors';
import { TUTORIAL_CATEGORIES, tutorialService, type Tutorial, type TutorialInput } from '../../services/tutorialService';
import { Button } from '../../components/Button/Button';
import { Modal } from '../../components/Modal/Modal';
import { ConfirmDialog } from '../../components/ConfirmDialog/ConfirmDialog';
import { LoadingState } from '../../components/LoadingState/LoadingState';
import './LearnPage.css';

/** How-to videos for each tool. Admins add, edit and hide them right here. */
export const LearnPage: React.FC = () => {
  useDocumentTitle('Learn');
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin');
  const [videos, setVideos] = useState<Tutorial[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [category, setCategory] = useState<string>('all');
  const [editing, setEditing] = useState<Tutorial | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Tutorial | null>(null);
  const [busy, setBusy] = useState(false);
  // The open video is in the URL (?video=…), so a link to one can be sent to a user.
  const [params, setParams] = useSearchParams();
  const playing = videos?.find((v) => v.uuid === params.get('video')) ?? null;

  useEffect(() => {
    let alive = true;
    tutorialService.list()
      .then((list) => alive && (setVideos(list), setError(null)))
      .catch((err) => alive && setError(toAppError(err, 'Could not load the videos.').message));
    return () => { alive = false; };
  }, [reload]);

  const groups = TUTORIAL_CATEGORIES
    .map((c) => ({ ...c, videos: (videos ?? []).filter((v) => v.category === c.key) }))
    .filter((c) => c.videos.length > 0);
  const shown = groups.some((g) => g.key === category) ? groups.filter((g) => g.key === category) : groups;
  const tool = TUTORIAL_CATEGORIES.find((c) => c.key === playing?.category);

  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await tutorialService.remove(deleting.uuid);
      setDeleting(null);
      setReload((n) => n + 1);
    } catch {
      /* toast shown by the API client */
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="learn">
      <div className="learn-head">
        <div>
          <h2 className="page-heading">Learn</h2>
          <p className="page-subheading">Short videos that show how to use each tool.</p>
        </div>
        {isAdmin && <Button startIcon={<Plus size={16} aria-hidden="true" />} onClick={() => setEditing('new')}>Add video</Button>}
      </div>

      {error && (
        <div className="form-alert" role="alert">
          {error} <button type="button" className="learn-retry" onClick={() => setReload((n) => n + 1)}>Try again</button>
        </div>
      )}
      {!videos && !error && <LoadingState label="Loading videos…" />}
      {videos?.length === 0 && (
        <p className="learn-empty">{isAdmin ? 'No videos yet. Upload one to YouTube, then paste its link with “Add video”.' : 'The first videos are on their way.'}</p>
      )}

      {groups.length > 1 && (
        <div className="learn-filter" role="group" aria-label="Topic">
          {[{ key: 'all', label: 'All' }, ...groups].map((c) => (
            <button key={c.key} type="button" aria-pressed={category === c.key} onClick={() => setCategory(c.key)}>{c.label}</button>
          ))}
        </div>
      )}

      {shown.map((group) => (
        <section key={group.key} aria-labelledby={`learn-${group.key}`}>
          <h3 id={`learn-${group.key}`} className="learn-topic">{group.label}</h3>
          <ul className="learn-grid">
            {group.videos.map((v) => (
              <li key={v.uuid} className="learn-card">
                <button type="button" className="learn-open" onClick={() => setParams({ video: v.uuid })} aria-label={`Watch: ${v.title}`}>
                  <span className="learn-thumb">
                    <img src={`https://i.ytimg.com/vi/${v.youtube_id}/hqdefault.jpg`} alt="" loading="lazy" />
                    <span className="learn-play"><Play size={20} fill="currentColor" aria-hidden="true" /></span>
                  </span>
                  <span className="learn-title">{v.title}</span>
                  {v.description && <span className="learn-desc">{v.description}</span>}
                </button>
                {isAdmin && (
                  <div className="learn-admin">
                    {!v.is_published && <span className="learn-hidden">Hidden from users</span>}
                    <Button size="sm" variant="ghost" startIcon={<Pencil size={14} aria-hidden="true" />} onClick={() => setEditing(v)} aria-label={`Edit ${v.title}`}>Edit</Button>
                    <Button size="sm" variant="ghost" startIcon={<Trash2 size={14} aria-hidden="true" />} onClick={() => setDeleting(v)} aria-label={`Delete ${v.title}`}>Delete</Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}

      <Modal isOpen={playing !== null} onClose={() => setParams({}, { replace: true })} title={playing?.title ?? ''} size="lg">
        {playing && (
          <div className="learn-player">
            <iframe
              src={`https://www.youtube-nocookie.com/embed/${playing.youtube_id}?autoplay=1&rel=0`}
              title={playing.title}
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
            />
            {playing.description && <p>{playing.description}</p>}
            {tool && <Link to={tool.to} className="learn-tool">Try it now <ArrowUpRight size={15} aria-hidden="true" /></Link>}
          </div>
        )}
      </Modal>

      {editing && (
        <VideoForm
          video={editing === 'new' ? null : editing}
          nextOrder={Math.max(0, ...(videos ?? []).map((v) => v.sort_order)) + 1}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); setReload((n) => n + 1); }}
        />
      )}
      <ConfirmDialog
        isOpen={deleting !== null}
        title="Delete this video?"
        message={`“${deleting?.title}” will be removed from the Learn page. It stays on YouTube.`}
        confirmLabel="Delete video"
        tone="danger"
        isLoading={busy}
        onConfirm={() => void remove()}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
};

/** Admin: add or edit one video. */
function VideoForm({ video, nextOrder, onClose, onSaved }: { video: Tutorial | null; nextOrder: number; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<TutorialInput>(() => ({
    title: video?.title ?? '',
    description: video?.description ?? '',
    category: video?.category ?? 'start',
    youtube_url: video ? `https://youtu.be/${video.youtube_id}` : '',
    sort_order: video?.sort_order ?? nextOrder,
    is_published: video?.is_published ?? true,
  }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<TutorialInput>) => setForm((f) => ({ ...f, ...patch }));

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await (video ? tutorialService.update(video.uuid, form) : tutorialService.create(form));
      onSaved();
    } catch (err) {
      const e = toAppError(err);
      setError(Object.values(e.fieldErrors)[0]?.[0] ?? e.message);
      setSaving(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} title={video ? 'Edit video' : 'Add video'} size="md" dismissible={!saving}>
      <form className="learn-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label className="input-label">
          YouTube link
          <input className="input-field" value={form.youtube_url} onChange={(e) => set({ youtube_url: e.target.value })} placeholder="https://youtu.be/…" required maxLength={500} />
        </label>
        <label className="input-label">
          Title
          <input className="input-field" value={form.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Captions හදන්නේ කොහොමද?" required maxLength={150} />
        </label>
        <label className="input-label">
          Description
          <textarea className="input-field" rows={3} value={form.description ?? ''} onChange={(e) => set({ description: e.target.value })} maxLength={2000} />
        </label>
        <div className="learn-form-row">
          <label className="input-label">
            Topic
            <select className="input-field" value={form.category} onChange={(e) => set({ category: e.target.value as TutorialInput['category'] })}>
              {TUTORIAL_CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
          </label>
          <label className="input-label">
            Order (small first)
            <input className="input-field" type="number" min={0} value={form.sort_order} onChange={(e) => set({ sort_order: Number(e.target.value) })} />
          </label>
        </div>
        <label className="learn-check">
          <input type="checkbox" checked={form.is_published} onChange={(e) => set({ is_published: e.target.checked })} /> Show to users
        </label>
        {error && <div className="form-alert" role="alert">{error}</div>}
        <div className="learn-form-actions">
          <Button type="submit" isLoading={saving}>{video ? 'Save changes' : 'Add video'}</Button>
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Modal>
  );
}
