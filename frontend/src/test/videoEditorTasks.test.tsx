import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { clearTaskValues, trackTask, useEditorTasks, useTaskState } from '../features/videoEditor/tasks';
import { useVideoEditorStore } from '../features/videoEditor/store';
import { useToastStore } from '../stores/toastStore';
import { EditorTasksPill } from '../components/EditorTasks/EditorTasksPill';
import { VideoEditorPage } from '../pages/VideoEditor/VideoEditorPage';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

function Progress() {
  const [done] = useTaskState('test.done', 0);
  return <p data-testid="done">{done}</p>;
}

beforeEach(() => {
  clearTaskValues();
  useEditorTasks.setState({ running: {}, editorOpen: false });
  useToastStore.getState().clearAll();
  useVideoEditorStore.getState().reset();
});

describe('Editor background tasks', () => {
  it('keeps a job and its progress when the panel showing it closes', async () => {
    const job = deferred();
    const { unmount } = render(<Progress />);
    let finished!: Promise<void>;
    act(() => {
      finished = trackTask('Downloading a video', async () => {
        await job.promise;
        useEditorTasks.setState((s) => ({ values: { ...s.values, 'test.done': 3 } }));
      });
    });
    expect(Object.values(useEditorTasks.getState().running)).toEqual(['Downloading a video']);

    unmount();
    await act(async () => {
      job.resolve();
      await finished;
    });
    expect(useEditorTasks.getState().running).toEqual({});

    render(<Progress />);
    expect(screen.getByTestId('done')).toHaveTextContent('3');
    // Finished while the editor was closed: the toast links back to it.
    expect(useToastStore.getState().toasts[0]).toMatchObject({ type: 'success', action: { href: '/video-editor' } });
  });

  it('shows running jobs on other pages, not in the editor', () => {
    useEditorTasks.setState({ running: { 1: 'Generating subtitles' } });
    const { unmount } = render(<MemoryRouter initialEntries={['/dashboard']}><EditorTasksPill /></MemoryRouter>);
    expect(screen.getByRole('status')).toHaveTextContent('Generating subtitles');
    unmount();
    render(<MemoryRouter initialEntries={['/video-editor']}><EditorTasksPill /></MemoryRouter>);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('keeps the video open after leaving the editor while a job runs, and closes it once none do', async () => {
    const job = deferred();
    const first = render(<MemoryRouter><VideoEditorPage /></MemoryRouter>);
    useVideoEditorStore.getState().addTextClip('Hello');
    let finished!: Promise<void>;
    act(() => {
      finished = trackTask('Making a voice-over', () => job.promise);
    });

    first.unmount();
    expect(useEditorTasks.getState().editorOpen).toBe(false);
    expect(useVideoEditorStore.getState().clips).toHaveLength(1);

    await act(async () => {
      job.resolve();
      await finished;
    });
    // Coming back carries on with the same video.
    const second = render(<MemoryRouter><VideoEditorPage /></MemoryRouter>);
    expect(useVideoEditorStore.getState().clips).toHaveLength(1);

    // Leaving with nothing running closes it as before.
    second.unmount();
    expect(useVideoEditorStore.getState().clips).toHaveLength(0);
  });
});
