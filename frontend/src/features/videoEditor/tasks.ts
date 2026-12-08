import { create } from 'zustand';
import { useToastStore } from '../../stores/toastStore';

/**
 * Video editor jobs (link downloads, subtitles, voice-overs, AI tools) and what they show, kept
 * outside React. A job keeps running, and its progress and results stay, when its panel is closed or
 * the user leaves the editor page; the panel picks them up again when it is shown.
 *
 * Kept small and free of editor imports: the app shell reads it to show the "still working" pill.
 */
interface EditorTasksState {
  /** Panel state by key (see useTaskState). */
  values: Record<string, unknown>;
  /** Jobs running now, by id, with a short label ("Downloading videos"). */
  running: Record<string, string>;
  /** Whether the editor page is open, so jobs that finish elsewhere can say so. */
  editorOpen: boolean;
}

export const useEditorTasks = create<EditorTasksState>(() => ({ values: {}, running: {}, editorOpen: false }));

export const EDITOR_PATH = '/video-editor';

type SetValue<T> = (value: T | ((prev: T) => T)) => void;

/** Sets a task value by key; a function gets the value as it is now, even after the panel closed. */
export function setTaskValue<T>(key: string, value: T | ((prev: T) => T), initial: T) {
  useEditorTasks.setState((s) => {
    const prev = (key in s.values ? s.values[key] : initial) as T;
    const next = typeof value === 'function' ? (value as (p: T) => T)(prev) : value;
    return { values: { ...s.values, [key]: next } };
  });
}

/** Like useState, but the value lives in the task store under `key`, so it outlives the component. */
export function useTaskState<T>(key: string, initial: T): [T, SetValue<T>] {
  const has = useEditorTasks((s) => key in s.values);
  const stored = useEditorTasks((s) => s.values[key]) as T;
  const set: SetValue<T> = (value) => setTaskValue(key, value, initial);
  return [has ? stored : initial, set];
}

export const hasRunningTasks = () => Object.keys(useEditorTasks.getState().running).length > 0;

let nextId = 0;

/**
 * Runs a job and counts it as running while it works: the editor session stays open until it ends.
 * When it finishes while the editor page is closed, a toast links back to it (`notify: false` for
 * jobs that toast their own result). Errors are left to the caller.
 */
export async function trackTask<T>(label: string, fn: () => Promise<T>, { notify = true } = {}): Promise<T> {
  const id = String(++nextId);
  useEditorTasks.setState((s) => ({ running: { ...s.running, [id]: label } }));
  try {
    const result = await fn();
    if (notify && !useEditorTasks.getState().editorOpen) {
      useToastStore.getState().addToast({ type: 'success', message: `${label}: done.`, action: EDITOR_LINK });
    }
    return result;
  } finally {
    useEditorTasks.setState((s) => {
      const running = { ...s.running };
      delete running[id];
      return { running };
    });
  }
}

/** A toast link back to the editor, for jobs that end while it is closed. */
export const EDITOR_LINK = { label: 'Open the video editor', href: EDITOR_PATH };

/** The toast `action` to add when the editor page is closed, so the user can go back to the result. */
export const awayAction = () => (useEditorTasks.getState().editorOpen ? undefined : EDITOR_LINK);

/** Forgets every panel's task state (when the editor session closes). Running jobs are kept. */
export function clearTaskValues() {
  useEditorTasks.setState({ values: {} });
}
