import React, { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, AlignHorizontalJustifyStart, Bug, ArrowLeft, Check, CloudOff, FilePlus2, Loader2, AudioLines, Bot, Captions, Camera, Copy, Download, FolderOpen, Magnet, Maximize2, Pause, Play, Redo2, Scissors,
  Shapes, SkipBack, Sparkles, Trash2, Type, Undo2, Unlink, UploadCloud, ZoomIn, ZoomOut, Eraser, RotateCcw, Cloud, ArrowLeftRight, Minimize2,
  WandSparkles, History, Smartphone,
} from 'lucide-react';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { Modal } from '../../components/Modal/Modal';
import { useToastStore } from '../../stores/toastStore';
import { autosaveSupported, createAutosave, indexedDbBackend, type Autosave, type SavedProject, type SaveStatus } from '../../features/videoEditor/autosave';
import { ProjectsDialog } from '../../features/videoEditor/projects/ProjectsDialog';
import { MissingFilesBar } from '../../features/videoEditor/projects/MissingFilesBar';
import { packProjectFile, projectFileName, unpackProjectFile } from '../../features/videoEditor/projects/projectFile';
import { toSavedProject, videoProjectService } from '../../features/videoEditor/projects/videoProjectService';
import { useCloudSync, type CloudStatus } from '../../features/videoEditor/projects/useCloudSync';
import { ASPECTS, formatTime, type AspectRatio } from '../../features/videoEditor/model';
import { totalDuration, useVideoEditorStore } from '../../features/videoEditor/store';
import { Preview } from '../../features/videoEditor/components/Preview';
import { Timeline } from '../../features/videoEditor/components/Timeline';
import { MediaPanel } from '../../features/videoEditor/components/MediaPanel';
import { ElementsPanel, FiltersPanel, TextPanel } from '../../features/videoEditor/components/LibraryPanels';
import { EffectsPanel } from '../../features/videoEditor/components/EffectsPanel';
import { Inspector } from '../../features/videoEditor/components/Inspector';
import { AudioPanel } from '../../features/videoEditor/components/AudioPanel';
import { OPEN_SUBTITLES, SubtitlesPanel } from '../../features/videoEditor/components/SubtitlesPanel';
import { AiToolsPanel } from '../../features/videoEditor/components/AiToolsPanel';
import { KeepAlive } from '../../features/videoEditor/components/KeepAlive';
import { usePhoneView } from '../../features/videoEditor/components/PhoneView';
import { clearTaskValues, hasRunningTasks, useEditorTasks } from '../../features/videoEditor/tasks';
import { ExportDialog } from '../../features/videoEditor/components/ExportDialog';
import { PhoneNotice } from '../../features/videoEditor/components/PhoneNotice';
import { drawFrame, frameSize } from '../../features/videoEditor/render';
import { downloadBlob, fileBase, previewLookup } from '../../features/videoEditor/sources';
import { useImportFiles } from '../../features/videoEditor/useImportFiles';
import { CaptionStudioDialog, OPEN_CAPTION_STUDIO } from '../../features/videoEditor/components/CaptionStudioDialog';
import { fetchCaptionProject, placeCaptionProject, type FromCaptionsProgress } from '../../features/videoEditor/fromCaptions';
import { FROM_CAPTIONS_PARAM } from '../../features/handoff/captionHandoff';
import { clearEditedSound, peekEditedSound } from '../../features/handoff/audioHandoff';
import { placeEditedSound } from '../../features/videoEditor/clipSound';
import { OPEN_VIDEO_PROJECT_PARAM } from '../../features/videoEditor/paths';
import { toAppError } from '../../services/errors';
import { ReportIssueDialog } from '../../features/support/ReportIssueDialog';
import '../../features/videoEditor/videoEditor.css';

type Tab = 'media' | 'subtitles' | 'text' | 'audio' | 'ai' | 'elements' | 'effects' | 'filters';

const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
  { id: 'media', label: 'Media', icon: <FolderOpen size={18} aria-hidden="true" /> },
  { id: 'subtitles', label: 'Subtitles', icon: <Captions size={18} aria-hidden="true" /> },
  { id: 'text', label: 'Text', icon: <Type size={18} aria-hidden="true" /> },
  { id: 'audio', label: 'Audio', icon: <AudioLines size={18} aria-hidden="true" /> },
  { id: 'ai', label: 'AI tools', icon: <Bot size={18} aria-hidden="true" /> },
  { id: 'elements', label: 'Elements', icon: <Shapes size={18} aria-hidden="true" /> },
  { id: 'effects', label: 'Effects', icon: <WandSparkles size={18} aria-hidden="true" /> },
  { id: 'filters', label: 'Filters', icon: <Sparkles size={18} aria-hidden="true" /> },
];

/** Saves the frame under the playhead as a full-size PNG (uses the preview's decoded sources). */
function saveFrame() {
  const s = useVideoEditorStore.getState();
  const { width, height } = frameSize(s.aspect, 1080);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  drawFrame(ctx, width, height, s.playhead, s, previewLookup(new Map(s.media.map((m) => [m.id, m.url]))));
  canvas.toBlob((blob) => blob && downloadBlob(blob, `${fileBase(s.name)}-${formatTime(s.playhead, false).replace(':', '-')}.png`), 'image/png');
}

/** Moves the playhead while playing, and stops at the end of the video. */
function usePlayback() {
  const playing = useVideoEditorStore((s) => s.playing);
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const { playhead, clips, setPlayhead, setPlaying } = useVideoEditorStore.getState();
      const end = totalDuration(clips);
      const next = playhead + (now - last) / 1000;
      last = now;
      if (next >= end) {
        setPlayhead(end);
        setPlaying(false);
        return;
      }
      setPlayhead(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
}

/** Input types that don't take typed text, so editor shortcuts still work while they have focus. */
const NON_TEXT_INPUTS = ['checkbox', 'radio', 'range', 'color', 'button', 'submit', 'reset', 'file'];

/** Whether a key press is typing into a field (then shortcuts like Delete leave it alone). */
const isTyping = (target: EventTarget | null) => {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLInputElement) return !target.disabled && !NON_TEXT_INPUTS.includes(target.type);
  return (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) && !target.disabled;
};

function useShortcuts() {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isTyping(event.target)) return;
      const s = useVideoEditorStore.getState();
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) s.redo();
        else s.undo();
      } else if (mod && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        s.redo();
      } else if (mod && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        s.selectMany(s.clips.map((c) => c.id));
      } else if (mod && event.key.toLowerCase() === 'd') {
        event.preventDefault();
        s.duplicateSelected();
      } else if (mod) {
        return;
      } else if (event.key === ' ' || event.key === 'k') {
        event.preventDefault();
        togglePlay();
      } else if (event.key === 's') {
        s.splitAtPlayhead();
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        if (event.shiftKey) s.rippleDeleteSelected();
        else s.deleteSelected();
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        const stepBy = event.shiftKey ? 1 : 1 / 30;
        s.setPlayhead(s.playhead + (event.key === 'ArrowLeft' ? -stepBy : stepBy));
      } else if (event.key === 'f' || event.key === 'F') {
        window.dispatchEvent(new Event(TOGGLE_FULLSCREEN));
      } else if (event.key === 'Home') {
        s.setPlayhead(0);
      } else if (event.key === 'Escape') {
        s.select(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** Each editor visit gets a number, so a late clean-up from an earlier visit doesn't clear a newer one. */
let editorVisit = 0;

/**
 * The open video and its autosave. Leaving the page normally closes it (saved, then cleared). While
 * editor jobs run (downloads, subtitles, voice-overs…) it stays open, so they finish into the video
 * and are saved; coming back to the editor carries on with it instead of loading from disk.
 */
interface EditorSession {
  visit: number;
  autosave: Autosave | null;
  /** Settles once the saved video is loaded and saving has started. */
  ready: Promise<void>;
  onHide: () => void;
}
let session: EditorSession | null = null;
/** The video reopened from this browser, until the user says whether to carry on with it. */
interface Reopened {
  name: string;
  clips: number;
  inAccount: boolean;
}
let reopened: Reopened | null = null;
/** The save status, and the page that shows it (none while the editor page is closed). */
let saveStatus: SaveStatus = 'idle';
let showSaveStatus: (status: SaveStatus) => void = () => undefined;
const setSaveStatus = (status: SaveStatus) => {
  saveStatus = status;
  showSaveStatus(status);
};

function openSession(): EditorSession {
  const visit = ++editorVisit;
  if (!autosaveSupported()) return { visit, autosave: null, ready: Promise.resolve(), onHide: () => undefined };
  const autosave = createAutosave(indexedDbBackend, { onStatus: setSaveStatus });
  const live = () => session?.visit === visit;
  // Asks the browser not to clear the saved files when space runs low (it may say no).
  void navigator.storage?.persist?.().catch(() => undefined);
  const ready = autosave
    .restore()
    .then((found) => {
      if (found && live()) {
        setSaveStatus('saved');
        const s = useVideoEditorStore.getState();
        // Asked once the editor shows: carry on with it, or start another video.
        if (s.clips.length > 0) reopened = { name: s.name, clips: s.clips.length, inAccount: !!s.projectUuid };
      }
    })
    .catch((err) => console.warn('Could not open the saved video', err))
    .finally(() => {
      if (live()) autosave.start();
    });
  // Write straight away when the tab is hidden or closed.
  const onHide = () => document.visibilityState === 'hidden' && void autosave.flush();
  document.addEventListener('visibilitychange', onHide);
  return { visit, autosave, ready, onHide };
}

function closeSession() {
  const closing = session;
  if (!closing) return;
  session = null;
  reopened = null;
  saveStatus = 'idle';
  document.removeEventListener('visibilitychange', closing.onHide);
  const clear = () => {
    if (editorVisit !== closing.visit) return;
    useVideoEditorStore.getState().reset();
    clearTaskValues();
  };
  // The last change is written before the project's files are let go.
  if (closing.autosave) void closing.autosave.stop().finally(clear);
  else clear();
}

/**
 * Reopens the last video saved in this browser and keeps saving it. Resolves `ready` once the saved
 * project is loaded, so nothing is imported into the editor before that.
 */
function useEditorAutosave() {
  const [status, setStatus] = useState<SaveStatus>(saveStatus);
  const [ready, setReady] = useState(false);
  const ref = useRef<Autosave | null>(null);

  useEffect(() => {
    // Came back while jobs kept the last visit open: carry on with that video.
    session ??= openSession();
    const current = session;
    ref.current = current.autosave;
    showSaveStatus = setStatus;
    setStatus(saveStatus);
    useEditorTasks.setState({ editorOpen: true });
    let mounted = true;
    void current.ready.then(() => mounted && session === current && setReady(true));
    return () => {
      mounted = false;
      showSaveStatus = () => undefined;
      useEditorTasks.setState({ editorOpen: false });
      useVideoEditorStore.getState().setPlaying(false);
      // Jobs still running keep the video open; it closes when the editor is next left with none.
      if (!hasRunningTasks()) closeSession();
    };
  }, []);

  /** Starts an empty video and forgets the saved one. */
  const startNew = async () => {
    const autosave = ref.current;
    if (autosave) {
      await autosave.stop();
      await autosave.clear();
    }
    useVideoEditorStore.getState().reset();
    autosave?.start();
  };

  /** Replaces the open video with another project (from the account, or a project file). */
  const openProject = async (project: SavedProject, files: Map<string, Blob>) => {
    const autosave = ref.current;
    if (!autosave) throw new Error('This browser cannot open saved projects.');
    await autosave.stop();
    try {
      await autosave.load(project, files);
    } finally {
      autosave.start();
    }
  };

  return { status, ready, startNew, openProject };
}

function SaveBadge({ status }: { status: SaveStatus }) {
  if (status === 'idle') return null;
  const info: Record<Exclude<SaveStatus, 'idle'>, { icon: React.ReactNode; text: string; title: string }> = {
    saving: { icon: <Loader2 size={13} className="ve-spin" />, text: 'Saving…', title: 'Saving in this browser' },
    saved: { icon: <Check size={13} />, text: 'Saved', title: 'Saved in this browser. It reopens here next time.' },
    error: { icon: <AlertTriangle size={13} />, text: 'Not saved', title: 'Could not save in this browser (storage may be full). Export to keep your video.' },
  };
  const { icon, text, title } = info[status];
  return <span className={`ve-save is-${status}`} title={title} role="status">{icon} {text}</span>;
}

/** Whether the layout is saved to the account. */
function CloudBadge({ status, onClick }: { status: CloudStatus; onClick: () => void }) {
  if (status === 'off') return null;
  const info: Record<Exclude<CloudStatus, 'off'>, { icon: React.ReactNode; text: string; title: string }> = {
    saving: { icon: <Loader2 size={13} className="ve-spin" />, text: 'Syncing…', title: 'Saving the edit to your account' },
    saved: { icon: <Cloud size={13} />, text: 'In your account', title: 'The edit is saved to your account (your video files stay on this device).' },
    error: { icon: <CloudOff size={13} />, text: 'Not synced', title: 'Could not save to your account. It will try again after your next change.' },
    full: { icon: <CloudOff size={13} />, text: 'Not synced', title: 'Your plan’s online projects are used up. Open Projects to delete an old one.' },
  };
  const { icon, text, title } = info[status];
  return <button type="button" className={`ve-save ve-cloud is-${status}`} title={title} onClick={onClick}>{icon} {text}</button>;
}

/** Asks the editor to show the preview full screen (or leave it); sent by the F shortcut. */
const TOGGLE_FULLSCREEN = 've-toggle-fullscreen';

/**
 * Full screen preview: the browser's real full screen when it allows it, otherwise the preview fills
 * the window (e.g. iPhone Safari, which has no element full screen).
 */
function usePreviewFullscreen() {
  const ref = useRef<HTMLElement>(null);
  const [native, setNative] = useState(false);
  const [filled, setFilled] = useState(false);

  useEffect(() => {
    const onChange = () => setNative(!!ref.current && document.fullscreenElement === ref.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const toggle = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
      return;
    }
    if (filled) {
      setFilled(false);
      return;
    }
    const el = ref.current;
    if (el && typeof el.requestFullscreen === 'function') {
      el.requestFullscreen().catch(() => setFilled(true));
    } else {
      setFilled(true);
    }
  };

  useEffect(() => {
    const onToggle = () => toggle();
    window.addEventListener(TOGGLE_FULLSCREEN, onToggle);
    // Esc leaves the window-filling fallback (the real full screen handles Esc itself).
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setFilled(false);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener(TOGGLE_FULLSCREEN, onToggle);
      window.removeEventListener('keydown', onKey);
    };
  });

  return { ref, active: native || filled, filled, toggle };
}

/**
 * Opens a Caption Studio project (`?captions=<uuid>`, from the studio's "Edit video") once the editor
 * is ready. A video already in the editor is replaced only after asking; the download happens before
 * anything is cleared, so a failed download leaves the open video as it was.
 */
function useOpenFromCaptions(ready: boolean, startNew: () => Promise<void>) {
  const [params, setParams] = useSearchParams();
  const requested = params.get(FROM_CAPTIONS_PARAM);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [progress, setProgress] = useState<FromCaptionsProgress | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const addToast = useToastStore((st) => st.addToast);

  const open = async (uuid: string) => {
    setConfirming(null);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const data = await fetchCaptionProject(uuid, setProgress, controller.signal);
      await startNew();
      await placeCaptionProject(data);
      addToast({ type: 'success', message: data.lines.length ? `Opened “${data.name}” with ${data.lines.length} caption lines.` : `Opened “${data.name}”.` });
    } catch (err) {
      if (!controller.signal.aborted) addToast({ type: 'error', message: toAppError(err, 'Could not open the caption project.').message });
    } finally {
      abortRef.current = null;
      setProgress(null);
    }
  };

  useEffect(() => {
    if (!ready || !requested) return;
    setParams((p) => {
      p.delete(FROM_CAPTIONS_PARAM);
      return p;
    }, { replace: true });
    if (useVideoEditorStore.getState().clips.length > 0) setConfirming(requested);
    else void open(requested);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, requested]);

  useEffect(() => () => abortRef.current?.abort(), []);

  return {
    confirming,
    progress,
    confirm: () => confirming && void open(confirming),
    dismiss: () => setConfirming(null),
    abort: () => abortRef.current?.abort(),
  };
}

/**
 * Opens a video project saved to the account (`?open=<uuid>`, from the dashboard or the projects
 * page) once the editor is ready. A video in the editor that is not saved to the account is replaced
 * only after asking.
 */
function useOpenSavedProject(ready: boolean, openOnline: (uuid: string) => Promise<void>) {
  const [params, setParams] = useSearchParams();
  const requested = params.get(OPEN_VIDEO_PROJECT_PARAM);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const addToast = useToastStore((st) => st.addToast);

  const open = async (uuid: string) => {
    setConfirming(null);
    setOpening(true);
    try {
      await openOnline(uuid);
    } catch (err) {
      addToast({ type: 'error', message: toAppError(err, 'Could not open the video project. It may have been deleted.').message });
    } finally {
      setOpening(false);
    }
  };

  useEffect(() => {
    if (!ready || !requested) return;
    setParams((p) => {
      p.delete(OPEN_VIDEO_PROJECT_PARAM);
      return p;
    }, { replace: true });
    const s = useVideoEditorStore.getState();
    if (s.projectUuid === requested) return; // already open
    if (s.clips.length > 0 && !s.projectUuid) setConfirming(requested);
    else void open(requested);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, requested]);

  return {
    confirming,
    opening,
    confirm: () => confirming && void open(confirming),
    dismiss: () => setConfirming(null),
  };
}

/**
 * When the editor opens on a video saved in this browser, asks whether to carry on with it, open
 * another project, or start a new video. Not asked when a link already says which project to open.
 */
function useReopenedPrompt(ready: boolean) {
  const [params] = useSearchParams();
  // A sound coming back from the Audio Editor belongs to the open video.
  const [linked] = useState(() => params.has(FROM_CAPTIONS_PARAM) || params.has(OPEN_VIDEO_PROJECT_PARAM) || peekEditedSound() !== null);
  const [prompt, setPrompt] = useState<Reopened | null>(null);
  useEffect(() => {
    if (!ready) return;
    const found = reopened;
    reopened = null;
    if (found && !linked) setPrompt(found);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
  return { prompt, close: () => setPrompt(null) };
}

/** Places a sound made in the Audio Editor once the open video is loaded. */
function useEditedSound(ready: boolean, importFiles: (files: File[]) => Promise<string[]>) {
  const addToast = useToastStore((st) => st.addToast);
  useEffect(() => {
    const sound = ready ? peekEditedSound() : null;
    if (!sound) return;
    clearEditedSound();
    void importFiles([sound.file]).then(([id]) => {
      if (!id) return;
      const placed = placeEditedSound(id, sound.clip);
      addToast({
        type: 'success',
        message: placed === 'clip' ? 'The new sound is on your clip. The original stays in your media.'
          : sound.clip ? 'That clip has changed, so the new sound was added on its own track.' : 'Added to your video.',
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
}

function togglePlay() {
  const s = useVideoEditorStore.getState();
  const end = totalDuration(s.clips);
  if (end === 0) return;
  if (!s.playing && s.playhead >= end - 0.01) s.setPlayhead(0);
  s.setPlaying(!s.playing);
}

function Editor() {
  useDocumentTitle('Video editor');
  usePlayback();
  useShortcuts();
  const { status: saveStatus, ready, startNew, openProject } = useEditorAutosave();
  const cloud = useCloudSync(ready && autosaveSupported());
  const fromCaptions = useOpenFromCaptions(ready, startNew);
  const [studioOpen, setStudioOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const cloudProjectUuid = useVideoEditorStore((s) => s.projectUuid);
  useEffect(() => {
    const onOpen = () => setStudioOpen(true);
    window.addEventListener(OPEN_CAPTION_STUDIO, onOpen);
    return () => window.removeEventListener(OPEN_CAPTION_STUDIO, onOpen);
  }, []);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const fullscreen = usePreviewFullscreen();
  const addToast = useToastStore((st) => st.addToast);
  const openOnline = async (uuid: string) => {
    const project = await videoProjectService.get(uuid);
    await openProject(toSavedProject(project), new Map());
    setProjectsOpen(false);
    addToast({ type: 'success', message: `Opened “${project.name}”.` });
  };
  const openFile = async (file: File) => {
    const { project, files } = await unpackProjectFile(file);
    await openProject(project, files);
    setProjectsOpen(false);
    addToast({ type: 'success', message: `Opened “${project.name}”.` });
  };
  const openSaved = useOpenSavedProject(ready, openOnline);
  const welcome = useReopenedPrompt(ready);
  const downloadProject = async () => {
    const blob = await packProjectFile();
    downloadBlob(blob, projectFileName(useVideoEditorStore.getState().name));
  };
  const [confirmNew, setConfirmNew] = useState(false);
  const clipCount = useVideoEditorStore((st) => st.clips.length);
  const [tab, setTab] = useState<Tab>('media');
  /** The side panel can be folded away (tap the open tab again) to give the preview more room on tablets. */
  const [sideOpen, setSideOpen] = useState(true);
  // "Edit subtitle styles" from the clip properties or the export: shows the Subtitles panel.
  useEffect(() => {
    const onOpen = () => {
      setTab('subtitles');
      setSideOpen(true);
    };
    window.addEventListener(OPEN_SUBTITLES, onOpen);
    return () => window.removeEventListener(OPEN_SUBTITLES, onOpen);
  }, []);
  const [exporting, setExporting] = useState(false);
  const snap = useVideoEditorStore((s) => s.snap);
  const name = useVideoEditorStore((s) => s.name);
  const aspect = useVideoEditorStore((s) => s.aspect);
  const playing = useVideoEditorStore((s) => s.playing);
  const playhead = useVideoEditorStore((s) => s.playhead);
  const zoom = useVideoEditorStore((s) => s.zoom);
  const total = useVideoEditorStore((s) => totalDuration(s.clips));
  const canUndo = useVideoEditorStore((s) => s.past.length > 0);
  const canRedo = useVideoEditorStore((s) => s.future.length > 0);
  const hasSelection = useVideoEditorStore((s) => s.selectedId !== null);
  const {
    setName, setAspect, undo, redo, splitAtPlayhead, deleteSelected, rippleDeleteSelected, duplicateSelected, closeGaps, toggleSnap,
    setZoom, setPlayhead,
  } = useVideoEditorStore.getState();
  const changeAspect = (next: AspectRatio) => {
    const added = useVideoEditorStore.getState().changeAspect(next);
    if (added > 0) {
      addToast({
        type: 'info',
        message: `Filled the bars with a blurred background on ${added === 1 ? 'the clip' : `${added} clips`} that don't fit ${next}. Change it under Background, or press Ctrl+Z.`,
      });
    }
  };
  // Zoom so the whole video fits the visible timeline.
  const zoomToFit = () => setZoom(((window.innerWidth - 190) / Math.max(total, 5)) * 0.92);
  const { importFiles } = useImportFiles();
  useEditedSound(ready, importFiles);
  // Files dragged from the computer can be dropped anywhere in the editor.
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const hasFiles = (e: React.DragEvent) => e.dataTransfer.types.includes('Files');
  const hasMissing = useVideoEditorStore((s) => s.media.some((m) => m.missing));
  const phoneView = usePhoneView((s) => s.platform !== null);


  return (
    <div
      className={`ve editor-theme${hasMissing ? ' has-missing' : ''}`}
      onDragEnter={(e) => {
        if (!hasFiles(e)) return;
        dragDepth.current++;
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!hasFiles(e)) return;
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDragOver={(e) => {
        if (hasFiles(e)) e.preventDefault();
      }}
      // The browser's own right-click menu is off in the editor (clips have their own menu);
      // text fields keep it for copy and paste.
      onContextMenu={(e) => {
        if (!isTyping(e.target)) e.preventDefault();
      }}
      onDrop={(e) => {
        dragDepth.current = 0;
        setDragging(false);
        // A drop on a timeline track has already been placed there.
        if (e.defaultPrevented || e.dataTransfer.files.length === 0) return;
        e.preventDefault();
        void importFiles(e.dataTransfer.files);
      }}
    >
      {dragging && (
        <div className="ve-drop-overlay" aria-hidden="true">
          <div>
            <UploadCloud size={40} />
            <strong>Drop to import</strong>
            <span>Drop on a timeline track to place it there too</span>
          </div>
        </div>
      )}
      <header className="ve-topbar">
        <Link to="/dashboard" className="ve-back" aria-label="Back to dashboard"><ArrowLeft size={18} /></Link>
        <input className="ve-name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Video name" />
        {autosaveSupported() ? <SaveBadge status={saveStatus} /> : <span className="ve-save is-error" title="This browser can't save projects. Export to keep your video."><CloudOff size={13} /> Not saved</span>}
        <CloudBadge status={cloud.status} onClick={() => setProjectsOpen(true)} />
        <div className="ve-topbar-spacer" />
        <button type="button" className="ve-reset-btn" onClick={() => setProjectsOpen(true)} disabled={!autosaveSupported()} title="Your saved videos, and project files">
          <FolderOpen size={15} aria-hidden="true" /> Projects
        </button>
        <button
          type="button"
          className={`ve-reset-btn${phoneView && aspect === '9:16' ? ' is-on' : ''}`}
          aria-pressed={phoneView && aspect === '9:16'}
          onClick={() => {
            // The app screens are 9:16: switch to it first when the video is another shape.
            if (aspect !== '9:16') {
              setAspect('9:16');
              usePhoneView.getState().show(usePhoneView.getState().last);
            } else {
              usePhoneView.getState().toggle();
            }
          }}
          title="See how the video looks on TikTok, Reels and YouTube Shorts, with their buttons and text over it (not exported)"
        >
          <Smartphone size={14} aria-hidden="true" /> <span className="ve-hide-narrow">Phone view</span>
        </button>
        <button type="button" className="ve-reset-btn" onClick={() => setConfirmNew(true)} title="Clear the timeline or start a new video">
          <RotateCcw size={15} aria-hidden="true" /> Reset
        </button>
        <button type="button" className="ve-icon-btn" onClick={() => setReportOpen(true)} aria-label="Report a problem" title="Report a problem"><Bug size={16} /></button>
        <button type="button" className="ve-icon-btn" onClick={undo} disabled={!canUndo} aria-label="Undo" title="Undo (Ctrl+Z)"><Undo2 size={16} /></button>
        <button type="button" className="ve-icon-btn" onClick={redo} disabled={!canRedo} aria-label="Redo" title="Redo (Ctrl+Shift+Z)"><Redo2 size={16} /></button>
        <select className="ve-select" value={aspect} onChange={(e) => changeAspect(e.target.value as AspectRatio)} aria-label="Aspect ratio">
          {ASPECTS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
        </select>
        <button type="button" className="ve-reset-btn ve-studio-btn" onClick={() => setStudioOpen(true)} disabled={total === 0} title="Send this video to Caption Studio for animated, styled captions">
          <Captions size={15} aria-hidden="true" /> Caption Studio
        </button>
        <button type="button" className="ve-icon-btn" onClick={saveFrame} disabled={total === 0} aria-label="Save this frame as an image" title="Save frame as PNG"><Camera size={16} /></button>
        <button type="button" className="ve-export" onClick={() => setExporting(true)} disabled={total === 0}>
          <Download size={16} aria-hidden="true" /> Export
        </button>
      </header>

      <MissingFilesBar />
      <div className="ve-body">
        <nav className="ve-rail" aria-label="Editor tools">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={tab === t.id && sideOpen ? 'is-on' : ''}
              aria-pressed={tab === t.id && sideOpen}
              title={tab === t.id && sideOpen ? `Hide ${t.label}` : t.label}
              onClick={() => {
                if (tab === t.id) setSideOpen((open) => !open);
                else {
                  setTab(t.id);
                  setSideOpen(true);
                }
              }}
            >
              {t.icon} {t.label}
            </button>
          ))}
        </nav>
        <section className="ve-side" hidden={!sideOpen}>
          <KeepAlive active={tab === 'media'}><MediaPanel /></KeepAlive>
          <KeepAlive active={tab === 'text'}><TextPanel /></KeepAlive>
          <KeepAlive active={tab === 'audio'}><AudioPanel /></KeepAlive>
          <KeepAlive active={tab === 'subtitles'}><SubtitlesPanel /></KeepAlive>
          <KeepAlive active={tab === 'ai'}><AiToolsPanel /></KeepAlive>
          <KeepAlive active={tab === 'elements'}><ElementsPanel /></KeepAlive>
          <KeepAlive active={tab === 'effects'}><EffectsPanel /></KeepAlive>
          <KeepAlive active={tab === 'filters'}><FiltersPanel /></KeepAlive>
        </section>
        <main
          ref={fullscreen.ref}
          className={`ve-center ${fullscreen.active ? 'is-fullscreen' : ''} ${fullscreen.filled ? 'is-window-filled' : ''}`}
          // The margin around the preview counts as outside too.
          onPointerDown={(e) => e.target === e.currentTarget && e.button === 0 && useVideoEditorStore.getState().select(null)}
        >
          <Preview />
          {fullscreen.active && (
            <div className="ve-fs-bar">
              <button type="button" className="ve-play" onClick={togglePlay} disabled={total === 0} aria-label={playing ? 'Pause' : 'Play'} title="Play / pause (Space)">
                {playing ? <Pause size={18} /> : <Play size={18} />}
              </button>
              <span className="ve-time"><strong>{formatTime(playhead)}</strong> / {formatTime(total)}</span>
              <button type="button" className="ve-icon-btn" onClick={fullscreen.toggle} aria-label="Exit full screen" title="Exit full screen (Esc)"><Minimize2 size={16} /></button>
            </div>
          )}
        </main>
        <Inspector />
      </div>

      <div className="ve-controls">
        <div className="ve-controls-left">
          <button type="button" className="ve-icon-btn" onClick={splitAtPlayhead} aria-label="Split at playhead" title="Split (S)"><Scissors size={16} /></button>
          <button type="button" className="ve-icon-btn" onClick={duplicateSelected} disabled={!hasSelection} aria-label="Duplicate selected clip" title="Duplicate (Ctrl+D)"><Copy size={16} /></button>
          <button type="button" className="ve-icon-btn" onClick={deleteSelected} disabled={!hasSelection} aria-label="Delete selected clip" title="Delete (Del)"><Trash2 size={16} /></button>
          <button type="button" className="ve-icon-btn" onClick={rippleDeleteSelected} disabled={!hasSelection} aria-label="Delete and close the gap" title="Delete and close gap (Shift+Del)"><Unlink size={16} /></button>
          <span className="ve-divider" aria-hidden="true" />
          <button type="button" className="ve-icon-btn" onClick={() => closeGaps()} disabled={total === 0} aria-label="Remove gaps on the track" title="Remove gaps (selected clip's track, or the main video track)"><AlignHorizontalJustifyStart size={16} /></button>
          <button type="button" className="ve-icon-btn" onClick={toggleSnap} aria-pressed={snap} aria-label="Snapping" title={snap ? 'Snapping on' : 'Snapping off'}><Magnet size={16} /></button>
        </div>
        <div className="ve-controls-center">
          <button type="button" className="ve-icon-btn" onClick={() => setPlayhead(0)} aria-label="Go to start" title="Go to start (Home)"><SkipBack size={16} /></button>
          <button type="button" className="ve-play" onClick={togglePlay} disabled={total === 0} aria-label={playing ? 'Pause' : 'Play'} title="Play / pause (Space)">
            {playing ? <Pause size={18} /> : <Play size={18} />}
          </button>
          <span className="ve-time"><strong>{formatTime(playhead)}</strong> / {formatTime(total)}</span>
        </div>
        <div className="ve-controls-right">
          <button type="button" className="ve-icon-btn" onClick={() => setZoom(zoom / 1.4)} aria-label="Zoom out"><ZoomOut size={16} /></button>
          <input type="range" className="ve-zoom" min={4} max={400} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} aria-label="Timeline zoom" />
          <button type="button" className="ve-icon-btn" onClick={() => setZoom(zoom * 1.4)} aria-label="Zoom in"><ZoomIn size={16} /></button>
          <button type="button" className="ve-icon-btn" onClick={zoomToFit} aria-label="Fit the whole video in the timeline" title="Fit timeline (show all clips)"><ArrowLeftRight size={16} /></button>
          <span className="ve-divider" aria-hidden="true" />
          <button type="button" className="ve-icon-btn" onClick={fullscreen.toggle} disabled={total === 0} aria-label="Full screen preview" title="Full screen preview (F)"><Maximize2 size={16} /></button>
        </div>
      </div>

      <Timeline />
      {exporting && <ExportDialog onClose={() => setExporting(false)} />}
      {studioOpen && <CaptionStudioDialog onClose={() => setStudioOpen(false)} />}
      <ReportIssueDialog isOpen={reportOpen} onClose={() => setReportOpen(false)} source="video-editor" projectUuid={cloudProjectUuid} />
      {fromCaptions.progress && (
        <div className="ve-restoring" role="status">
          <Loader2 size={22} className="ve-spin" aria-hidden="true" />
          {fromCaptions.progress.phase === 'loading'
            ? 'Opening your caption project…'
            : `Bringing in the video${fromCaptions.progress.fraction !== null ? ` · ${Math.round(fromCaptions.progress.fraction * 100)}%` : '…'}`}
          <button type="button" className="ve-secondary-btn" onClick={fromCaptions.abort}>Cancel</button>
        </div>
      )}
      <Modal isOpen={fromCaptions.confirming !== null} onClose={fromCaptions.dismiss} title="Open the caption project here?" size="sm">
        <div className="ve-reset-options">
          <p className="ve-panel-hint">The editor holds one video at a time. Opening this caption project replaces the video open now. Export it or download its project file first if you want to keep it.</p>
          <div className="ve-modal-actions">
            <button type="button" className="ve-secondary-btn" onClick={fromCaptions.dismiss}>Keep the open video</button>
            <button type="button" className="ve-export" onClick={fromCaptions.confirm}>Replace and open</button>
          </div>
        </div>
      </Modal>
      {openSaved.opening && (
        <div className="ve-restoring" role="status">
          <Loader2 size={22} className="ve-spin" aria-hidden="true" />
          Opening your video project…
        </div>
      )}
      <Modal isOpen={openSaved.confirming !== null} onClose={openSaved.dismiss} title="Open this video project?" size="sm">
        <div className="ve-reset-options">
          <p className="ve-panel-hint">The editor holds one video at a time, and the one open now is not saved to your account. Opening the project replaces it. Export it or download its project file first if you want to keep it.</p>
          <div className="ve-modal-actions">
            <button type="button" className="ve-secondary-btn" onClick={openSaved.dismiss}>Keep the open video</button>
            <button type="button" className="ve-export" onClick={openSaved.confirm}>Replace and open</button>
          </div>
        </div>
      </Modal>
      {projectsOpen && (
        <ProjectsDialog
          cloud={cloud.status}
          onClose={() => setProjectsOpen(false)}
          onOpenOnline={openOnline}
          onOpenFile={openFile}
          onDownload={downloadProject}
          onDeleted={cloud.retry}
        />
      )}
      <PhoneNotice />
      {!ready && (
        <div className="ve-restoring" role="status">
          <Loader2 size={22} className="ve-spin" aria-hidden="true" /> Opening your last video…
        </div>
      )}
      <Modal isOpen={welcome.prompt !== null} onClose={welcome.close} title="Welcome back" size="sm">
        {welcome.prompt && (
          <div className="ve-reset-options">
            <button type="button" className="ve-reset-option" onClick={welcome.close} autoFocus>
              <History size={18} aria-hidden="true" />
              <span>
                <strong>Continue “{welcome.prompt.name}”</strong>
                <small>Pick up where you left off ({welcome.prompt.clips} {welcome.prompt.clips === 1 ? 'clip' : 'clips'} on the timeline).</small>
              </span>
            </button>
            <button
              type="button"
              className="ve-reset-option"
              disabled={!autosaveSupported()}
              onClick={() => {
                welcome.close();
                setProjectsOpen(true);
              }}
            >
              <FolderOpen size={18} aria-hidden="true" />
              <span>
                <strong>Open another project</strong>
                <small>Your videos saved to your account, or a project file.</small>
              </span>
            </button>
            <button
              type="button"
              className="ve-reset-option"
              onClick={() => {
                welcome.close();
                void startNew();
              }}
            >
              <FilePlus2 size={18} aria-hidden="true" />
              <span>
                <strong>Start a new video</strong>
                <small>
                  {welcome.prompt.inAccount
                    ? `“${welcome.prompt.name}” stays in your account under Projects. Its files are cleared from this browser, so you pick them again when you reopen it.`
                    : `“${welcome.prompt.name}” is not saved to your account and will be removed. Download its project file first to keep it.`}
                </small>
              </span>
            </button>
            {!welcome.prompt.inAccount && (
              <button type="button" className="ve-link-btn" onClick={() => void downloadProject()}>
                <Download size={13} aria-hidden="true" /> Download its project file
              </button>
            )}
          </div>
        )}
      </Modal>
      <Modal isOpen={confirmNew} onClose={() => setConfirmNew(false)} title="Reset the video" size="sm">
        <div className="ve-reset-options">
          <button
            type="button"
            className="ve-reset-option"
            disabled={clipCount === 0}
            onClick={() => {
              setConfirmNew(false);
              useVideoEditorStore.getState().clearTimeline();
            }}
          >
            <Eraser size={18} aria-hidden="true" />
            <span>
              <strong>Clear the timeline</strong>
              <small>Removes every clip and text, keeps your imported videos, music and fonts. Undo with Ctrl+Z.</small>
            </span>
          </button>
          <button
            type="button"
            className="ve-reset-option is-danger"
            onClick={() => {
              setConfirmNew(false);
              void startNew();
            }}
          >
            <FilePlus2 size={18} aria-hidden="true" />
            <span>
              <strong>Start over</strong>
              <small>Removes everything, including the files saved in this browser. Export first if you want to keep this video. Can&apos;t be undone.</small>
            </span>
          </button>
        </div>
      </Modal>
    </div>
  );
}

export const VideoEditorPage: React.FC = () => <Editor />;
