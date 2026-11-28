import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileText, Film, Loader2, RotateCcw, Subtitles, Trash2, X } from 'lucide-react';
import { Modal } from '../../../../components/Modal/Modal';
import { ConfirmDialog } from '../../../../components/ConfirmDialog/ConfirmDialog';
import { apiErrorMessage, exportService } from '../../../../services/exportService';
import { useCaptionStore } from '../../../../stores/editor/captionStore';
import { useEditorProjectStore } from '../../../../stores/editor/editorProjectStore';
import { safeStorage } from '../../../../utils/storage';
import { useUIStore } from '../../../../stores/editor/uiStore';
import { useVideoStore } from '../../../../stores/editor/videoStore';
import type { CreateExportPayload, ExportItem, ExportQuality, ExportResolution, ExportType } from '../../../../types/export';
import { flush } from '../../services/autosave';
import { Link } from 'react-router-dom';
import { usePlan } from '../../../../hooks/usePlan';
import { PRO_ANIMATIONS, PRO_PRESETS } from '../../../../config/pricing';
import { analyzeVideoSubject } from '../../../../utils/subjectMask';

const RESOLUTIONS: Array<{ value: Exclude<ExportResolution, 'source'>; label: string; short: number }> = [
  { value: '720', label: '720p', short: 720 },
  { value: '1080', label: '1080p', short: 1080 },
  { value: '1440', label: '2K', short: 1440 },
  { value: '2160', label: '4K', short: 2160 },
];

const QUALITIES: Array<{ value: ExportQuality; label: string; hint: string }> = [
  { value: 'high', label: 'High', hint: 'Best picture, bigger file' },
  { value: 'standard', label: 'Standard', hint: 'Good for most videos' },
  { value: 'small', label: 'Small', hint: 'Faster, smaller file' },
];

/** The last resolution and quality used, so the next export starts with them (this device only). */
const LAST_EXPORT_KEY = 'samplecap_last_mp4_export';
function lastExport(): { resolution?: string; quality?: ExportQuality } {
  try {
    const saved = JSON.parse(safeStorage.get(LAST_EXPORT_KEY) ?? '{}') as { resolution?: unknown; quality?: unknown };
    return {
      resolution: typeof saved.resolution === 'string' ? saved.resolution : undefined,
      quality: QUALITIES.some((q) => q.value === saved.quality) ? (saved.quality as ExportQuality) : undefined,
    };
  } catch {
    return {};
  }
}

const SUBTITLES: Array<{ type: Exclude<ExportType, 'mp4' | 'json'>; label: string; hint: string; Icon: typeof Film }> = [
  { type: 'srt', label: 'SRT', hint: 'YouTube, Facebook, Premiere', Icon: Subtitles },
  { type: 'vtt', label: 'VTT', hint: 'Web players', Icon: Subtitles },
  { type: 'txt', label: 'TXT', hint: 'Plain transcript', Icon: FileText },
];

const ASPECT: Record<string, number> = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:5': 4 / 5 };
const NAMED_RATIOS: Array<[number, string]> = [[16 / 9, '16:9'], [9 / 16, '9:16'], [1, '1:1'], [4 / 5, '4:5'], [4 / 3, '4:3'], [3 / 4, '3:4'], [21 / 9, '21:9']];

const even = (v: number) => Math.max(16, Math.round(v / 2) * 2);

/** Mirrors backend VideoRendererService::outputSize so the dialog shows the real output size. */
function outputSize(srcW: number, srcH: number, aspect: string, short: number): [number, number] {
  const ratio = ASPECT[aspect] ?? srcW / srcH;
  return ratio >= 1 ? [even(short * ratio), even(short)] : [even(short), even(short / ratio)];
}

function ratioLabel(w: number, h: number): string {
  const r = w / h;
  const named = NAMED_RATIOS.find(([v]) => Math.abs(v - r) < 0.02);
  return named ? named[1] : `${w}:${h}`;
}

function formatBytes(bytes: number | null) {
  if (!bytes) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(n < 10 && i > 0 ? 1 : 0)} ${units[i]}`;
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.max(0, Math.round(s)) % 60).padStart(2, '0')}`;
const isActive = (e: ExportItem) => e.status === 'queued' || e.status === 'processing';
const resLabel = (r?: string) => RESOLUTIONS.find((x) => x.value === r)?.label ?? (r === 'source' ? 'Source' : r ? `${r}p` : '');

/** Big, focused view of one MP4 render: waiting → rendering (progress, time) → ready (download) / failed (retry). */
function RenderPanel({ item, onCancel, onRetry, onDone }: { item: ExportItem; onCancel: () => void; onRetry: () => void; onDone: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isActive(item)) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [item]);

  const started = item.started_at ? new Date(item.started_at).getTime() : null;
  const elapsed = started ? (now - started) / 1000 : 0;
  const eta = started && item.progress > 3 ? (elapsed * (100 - item.progress)) / item.progress : null;
  const size = item.options.width ? `${item.options.width}×${item.options.height}` : '';

  const download = async () => {
    setDownloading(true);
    setError(null);
    try {
      await exportService.download(item.uuid);
    } catch (err) {
      setError(apiErrorMessage(err, 'Download failed.'));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <section className={`ed-render is-${item.status}`} aria-live="polite" aria-label="Video export">
      <div className="ed-render-head">
        <span className="ed-render-icon" aria-hidden="true">
          {item.status === 'completed' ? <CheckCircle2 size={22} /> : item.status === 'failed' ? <AlertTriangle size={22} /> : <Film size={22} />}
        </span>
        <div>
          <h3 className="ed-render-title">
            {item.status === 'queued' && 'Getting ready to render…'}
            {item.status === 'processing' && 'Rendering your video'}
            {item.status === 'completed' && 'Your video is ready'}
            {item.status === 'failed' && 'Rendering failed'}
          </h3>
          <p className="ed-render-sub">
            MP4 · {resLabel(item.options.resolution)} {size && `· ${size}`} {item.options.aspect && item.options.aspect !== 'source' ? `· ${item.options.aspect}` : ''}
          </p>
        </div>
      </div>

      {isActive(item) && (
        <>
          <div className="ed-render-bar" role="progressbar" aria-label="Render progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={item.progress}>
            <div className={item.status === 'queued' ? 'is-waiting' : ''} style={item.status === 'queued' ? undefined : { width: `${Math.max(2, item.progress)}%` }} />
          </div>
          <div className="ed-render-stats">
            <span className="ed-render-pct">{item.status === 'queued' ? 'Queued' : `${item.progress}%`}</span>
            <span>
              {item.status === 'queued' ? 'Waiting for a free renderer' : `${clock(elapsed)} elapsed${eta !== null ? ` · about ${clock(eta)} left` : ''}`}
            </span>
          </div>
          <p className="ed-help">You can keep editing or close this window — rendering continues in the background. Edits made now are not included.</p>
          <div className="ed-render-actions">
            <button type="button" className="ed-btn" onClick={onCancel}>
              <X size={15} aria-hidden="true" /> Cancel render
            </button>
          </div>
        </>
      )}

      {item.status === 'completed' && (
        <>
          <p className="ed-render-sub">{formatBytes(item.file_size)} · {item.download_name} — your download has started. If it didn’t, use the button below.</p>
          {error && <p className="ed-notice is-error"><AlertTriangle size={14} aria-hidden="true" /> {error}</p>}
          <div className="ed-render-actions">
            <button type="button" className="ed-btn" onClick={onDone}>Export another</button>
            <button type="button" className="ed-btn is-accent is-lg" onClick={() => void download()} disabled={downloading}>
              {downloading ? <Loader2 size={16} className="ed-spin" aria-hidden="true" /> : <Download size={16} aria-hidden="true" />} Download MP4
            </button>
          </div>
        </>
      )}

      {item.status === 'failed' && (
        <>
          <p className="ed-notice is-error"><AlertTriangle size={14} aria-hidden="true" /> {item.error_message ?? 'Something went wrong while rendering.'}</p>
          <div className="ed-render-actions">
            <button type="button" className="ed-btn" onClick={onDone}>Back</button>
            <button type="button" className="ed-btn is-accent" onClick={onRetry}>
              <RotateCcw size={15} aria-hidden="true" /> Try again
            </button>
          </div>
        </>
      )}
    </section>
  );
}

export function ExportDialog() {
  const open = useUIStore((s) => s.isExportOpen);
  const projectUuid = useEditorProjectStore((s) => s.projectUuid);
  const isDemo = useEditorProjectStore((s) => s.isDemo);
  const hasServerVideo = useEditorProjectStore((s) => s.hasServerVideo);
  const projectW = useEditorProjectStore((s) => s.sourceWidth);
  const projectH = useEditorProjectStore((s) => s.sourceHeight);
  const isLocalPreview = useVideoStore((s) => s.isLocalPreview);
  const videoW = useVideoStore((s) => s.videoWidth);
  const videoH = useVideoStore((s) => s.videoHeight);
  const aspect = useCaptionStore((s) => s.canvas.aspect);
  const captionCount = useCaptionStore((s) => s.captions.length);
  const plan = usePlan();
  const planMax = plan.features.max_export_height;
  const usesProStyle = useCaptionStore(
    (s) =>
      PRO_ANIMATIONS.includes(s.style.animation) ||
      !!s.style.behindSubject ||
      (!!s.style.preset && PRO_PRESETS.includes(s.style.preset)) ||
      s.captions.some(
        (c) =>
          (!!c.styleOverride?.animation && PRO_ANIMATIONS.includes(c.styleOverride.animation)) ||
          (!!c.styleOverride?.preset && PRO_PRESETS.includes(c.styleOverride.preset)),
      ),
  );
  const styleLocked = plan.known && !plan.features.premium_styles && usesProStyle;
  const proOnly = (short: number) => plan.known && short > planMax;

  const srcW = (!isLocalPreview && videoW) || projectW || 1920;
  const srcH = (!isLocalPreview && videoH) || projectH || 1080;
  const srcShort = Math.min(srcW, srcH);
  const allowed = (short: number) => short <= 1080 || short <= srcShort;
  const preferred = lastExport().resolution;
  const initial = RESOLUTIONS.find((r) => r.value === preferred && allowed(r.short))?.value ?? (srcShort >= 1080 ? '1080' : '720');

  const [resolution, setResolution] = useState<Exclude<ExportResolution, 'source'>>(initial);
  const [quality, setQuality] = useState<ExportQuality>(() => lastExport().quality ?? 'standard');
  // Once the plan is known, a size above it (e.g. a saved 1080p default on Free) drops to the plan's best.
  useEffect(() => {
    if (!plan.known) return;
    const current = RESOLUTIONS.find((r) => r.value === resolution);
    if (current && current.short > planMax) {
      const best = [...RESOLUTIONS].reverse().find((r) => r.short <= planMax && allowed(r.short));
      if (best) setResolution(best.value);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan.known, planMax]);
  const [items, setItems] = useState<ExportItem[]>([]);
  const [focusUuid, setFocusUuid] = useState<string | null>(null);
  const [busy, setBusy] = useState<ExportType | null>(null);
  /** 0 … 1 while finding the person through the video, for captions behind them. */
  const [subjectProgress, setSubjectProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingCancel, setPendingCancel] = useState<ExportItem | null>(null);
  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const close = () => useUIStore.getState().setExportOpen(false);

  const outAspect = aspect === 'source' ? srcW / srcH : ASPECT[aspect];
  const aspectText = aspect === 'source' ? `${ratioLabel(srcW, srcH)} (original)` : aspect;
  const mp4Blocked = !hasServerVideo ? 'Upload a video to this project to export an MP4.' : null;

  const refresh = useCallback(async () => {
    if (!projectUuid) return;
    try {
      const list = await exportService.list(projectUuid);
      setItems(list);
      // Re-opening the dialog during a render goes straight back to its progress.
      const active = list.find((e) => e.type === 'mp4' && isActive(e));
      if (active) setFocusUuid(active.uuid);
    } catch {
      /* the list is secondary; the toast policy handles real outages */
    }
  }, [projectUuid]);

  useEffect(() => {
    if (!open || isDemo) return;
    void refresh();
  }, [open, isDemo, refresh]);

  // Poll active renders while the dialog is open.
  const hasActive = items.some(isActive);
  useEffect(() => {
    if (!open || !hasActive) return;
    const id = setInterval(async () => {
      const active = itemsRef.current.filter(isActive);
      const updates = await Promise.all(active.map((e) => exportService.get(e.uuid).catch(() => null)));
      setItems((prev) => prev.map((e) => updates.find((u) => u?.uuid === e.uuid) ?? e));
    }, 1500);
    return () => clearInterval(id);
  }, [open, hasActive]);

  const start = async (payload: CreateExportPayload) => {
    if (!projectUuid) return;
    setBusy(payload.type);
    setError(null);
    try {
      // Exports read captions/styles from the server, so persist pending edits first.
      await flush();
      if (useEditorProjectStore.getState().saveStatus === 'failed') {
        throw new Error('Your latest changes could not be saved yet. Wait for "Saved" in the top bar, then export.');
      }
      if (payload.type === 'mp4' && useCaptionStore.getState().style.behindSubject) await prepareSubject(projectUuid);
      const created = await exportService.create(projectUuid, payload);
      setItems((prev) => [created, ...prev]);
      if (payload.type === 'mp4') {
        setFocusUuid(created.uuid);
      } else if (created.status === 'completed') {
        await exportService.download(created.uuid);
      }
    } catch (err) {
      setError(apiErrorMessage(err, 'Export failed.'));
    } finally {
      setBusy(null);
      setSubjectProgress(null);
    }
  };

  /** Captions behind the person: find the person through the video once, and send it to the server. */
  const prepareSubject = async (uuid: string) => {
    if (await exportService.subjectMaskReady(uuid)) return;
    const url = useVideoStore.getState().videoUrl;
    if (!url || useVideoStore.getState().isLocalPreview) throw new Error('Upload the video to the project first.');
    setSubjectProgress(0);
    const { blob } = await analyzeVideoSubject(url, setSubjectProgress);
    setSubjectProgress(1);
    await exportService.uploadSubjectMask(uuid, blob);
  };

  const remove = async (item: ExportItem) => {
    setPendingCancel(null);
    try {
      await exportService.remove(item.uuid);
      setItems((prev) => prev.filter((e) => e.uuid !== item.uuid));
      if (focusUuid === item.uuid) setFocusUuid(null);
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not cancel the export.'));
    }
  };

  // When the render being watched finishes, start the download automatically (once).
  const watchedStatus = useRef<{ uuid: string; status: ExportItem['status'] } | null>(null);
  useEffect(() => {
    const current = items.find((e) => e.uuid === focusUuid);
    const previous = watchedStatus.current;
    watchedStatus.current = current ? { uuid: current.uuid, status: current.status } : null;
    if (current?.status === 'completed' && previous?.uuid === current.uuid && previous.status !== 'completed') {
      void Promise.resolve()
        .then(() => exportService.download(current.uuid))
        .catch((err) => setError(apiErrorMessage(err, 'Automatic download failed — use the Download button.')));
    }
  }, [items, focusUuid]);

  const exportVideo = () => {
    safeStorage.set(LAST_EXPORT_KEY, JSON.stringify({ resolution, quality }));
    void start({ type: 'mp4', resolution, quality, template: null });
  };
  const focused = items.find((e) => e.uuid === focusUuid) ?? null;
  const recentVideos = items.filter((e) => e.type === 'mp4' && e.status === 'completed' && e.uuid !== focusUuid).slice(0, 3);

  return (
    <Modal isOpen={open} onClose={close} title="Export" size="md" className="ed-dialog">
      {isDemo ? (
        <p className="ed-help">Exports are not available in demo mode — open a saved project to export.</p>
      ) : (
        <div className="ed-export2">
          {focused ? (
            <RenderPanel
              item={focused}
              onCancel={() => setPendingCancel(focused)}
              onRetry={() => void start({ type: 'mp4', resolution: (focused.options.resolution as typeof resolution) ?? resolution, quality: focused.options.quality ?? 'standard', template: null })}
              onDone={() => setFocusUuid(null)}
            />
          ) : (
            <section className="ed-export2-card" aria-labelledby="export-video-title">
              <div className="ed-export2-head">
                <h3 id="export-video-title"><Film size={16} aria-hidden="true" /> Video with captions</h3>
                <span className="ed-export2-aspect" title="Output aspect ratio">
                  <span className="ed-export2-aspect-shape" style={{ aspectRatio: String(outAspect) }} aria-hidden="true" />
                  {aspectText}
                </span>
              </div>

              <fieldset className="ed-export2-res" disabled={!!mp4Blocked}>
                <legend className="ed-field-label">Resolution</legend>
                <div className="ed-export2-res-grid">
                  {RESOLUTIONS.map((r) => {
                    const sizeOk = allowed(r.short);
                    const pro = proOnly(r.short);
                    const ok = sizeOk && !pro;
                    const [w, h] = outputSize(srcW, srcH, aspect, r.short);
                    return (
                      <label key={r.value} className={`ed-export2-res-option ${resolution === r.value ? 'is-selected' : ''} ${ok ? '' : 'is-disabled'}`} title={pro ? 'Available on Pro' : sizeOk ? `${w}×${h}` : `Needs a source video of at least ${r.short}p`}>
                        <input type="radio" name="export-resolution" value={r.value} checked={resolution === r.value} disabled={!ok} onChange={() => setResolution(r.value)} aria-label={pro ? `${r.label}, available on Pro` : sizeOk ? `${r.label}, ${w} by ${h}` : `${r.label}, needs a larger source video`} />
                        <span className="ed-export2-res-label">{r.label}{pro && <span className="ed-pro-badge">Pro</span>}</span>
                        <span className="ed-export2-res-size">{pro ? 'Pro plan' : sizeOk ? `${w}×${h}` : 'Source too small'}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              <fieldset className="ed-export2-res" disabled={!!mp4Blocked}>
                <legend className="ed-field-label">Quality</legend>
                <div className="ed-export2-res-grid is-3">
                  {QUALITIES.map((q) => (
                    <label key={q.value} className={`ed-export2-res-option ${quality === q.value ? 'is-selected' : ''}`}>
                      <input type="radio" name="export-quality" value={q.value} checked={quality === q.value} onChange={() => setQuality(q.value)} aria-label={`${q.label} quality: ${q.hint}`} />
                      <span className="ed-export2-res-label">{q.label}</span>
                      <span className="ed-export2-res-size">{q.hint}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              {mp4Blocked && <p className="ed-help">{mp4Blocked}</p>}
              {styleLocked && (
                <p className="ed-help ed-pro-note" role="note">
                  This caption style is part of Pro. Free includes Bold, Modern, Minimal and Classic — pick one of those in
                  Styles, or <Link to="/billing">upgrade to Pro</Link>.
                </p>
              )}
              {plan.known && plan.features.watermark && !styleLocked && (
                <p className="ed-help ed-pro-note">
                  Free videos export in HD with a small සිංSub mark in the corner. <Link to="/billing">Pro</Link> exports up to 4K without it.
                </p>
              )}
              {subjectProgress !== null && (
                <p className="ed-help" role="status">
                  {subjectProgress < 1 ? `Finding the person in your video for “behind the person”… ${Math.round(subjectProgress * 100)}%` : 'Sending it to the server…'}
                </p>
              )}
              <button type="button" className="ed-btn is-accent is-lg ed-export2-cta" onClick={exportVideo} disabled={!!mp4Blocked || styleLocked || captionCount === 0 || busy !== null}>
                {busy === 'mp4' ? <Loader2 size={16} className="ed-spin" aria-hidden="true" /> : <Film size={16} aria-hidden="true" />} Export video
              </button>

              {recentVideos.length > 0 && (
                <ul className="ed-export2-recent" aria-label="Recent videos">
                  {recentVideos.map((e) => (
                    <li key={e.uuid}>
                      <span>MP4 · {resLabel(e.options.resolution)} · {formatBytes(e.file_size)}</span>
                      <button type="button" className="ed-link-btn" onClick={() => void exportService.download(e.uuid).catch((err) => setError(apiErrorMessage(err, 'Download failed.')))}>
                        <Download size={13} aria-hidden="true" /> Download
                      </button>
                      <button type="button" className="ed-icon-btn is-danger" aria-label="Delete this video export" onClick={() => void remove(e)}>
                        <Trash2 size={13} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <section className="ed-export2-card" aria-labelledby="export-subs-title">
            <div className="ed-export2-head">
              <h3 id="export-subs-title"><Subtitles size={16} aria-hidden="true" /> Subtitle files</h3>
              <span className="ed-help">Downloads straight away</span>
            </div>
            <div className="ed-export2-subs">
              {SUBTITLES.map(({ type, label, hint, Icon }) => (
                <button key={type} type="button" className="ed-export2-sub" aria-label={`Download ${label}`} onClick={() => void start({ type })} disabled={captionCount === 0 || busy !== null}>
                  {busy === type ? <Loader2 size={18} className="ed-spin" aria-hidden="true" /> : <Icon size={18} aria-hidden="true" />}
                  <span className="ed-export2-sub-label">{label}</span>
                  <span className="ed-export2-sub-hint">{hint}</span>
                  <Download size={14} className="ed-export2-sub-dl" aria-hidden="true" />
                </button>
              ))}
            </div>
          </section>

          {captionCount === 0 && <p className="ed-help">Add captions before exporting.</p>}
          {error && <div className="ed-notice is-error" role="alert"><AlertTriangle size={14} aria-hidden="true" /> <span>{error}</span></div>}
        </div>
      )}
      <ConfirmDialog
        isOpen={!!pendingCancel}
        title="Cancel this render?"
        message="The video stops rendering and the partial file is discarded."
        confirmLabel="Cancel render"
        cancelLabel="Keep rendering"
        tone="danger"
        onConfirm={() => pendingCancel && void remove(pendingCancel)}
        onCancel={() => setPendingCancel(null)}
      />
    </Modal>
  );
}
