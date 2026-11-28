import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useVideoEditorStore } from '../features/videoEditor/store';
import type { MediaItem } from '../features/videoEditor/model';
import { aspectFor } from '../features/videoEditor/fromCaptions';
import { contentClips, subtitleScript, untouchedSource } from '../features/videoEditor/toCaptions';
import { handOffToCaptions, peekCaptionHandoff, videoEditorPathFor } from '../features/handoff/captionHandoff';
import { CreateProjectPage } from '../pages/CreateProject/CreateProjectPage';
import { useAiKeyStore } from '../stores/aiKeyStore';

const video: MediaItem = { id: 'm-video', kind: 'video', name: 'vlog.mp4', url: 'blob:vlog', duration: 10, width: 1920, height: 1080 };
const store = () => useVideoEditorStore.getState();
const scene = () => ({ name: store().name, aspect: store().aspect, tracks: store().tracks, clips: store().clips, media: store().media });

describe('Video editor → Caption Studio', () => {
  beforeEach(() => {
    store().reset();
    store().setAspect('16:9');
    store().addMedia(video);
    store().addMediaClip(video.id, { start: 0 });
    store().setSubtitles([
      { start: 0, end: 2, text: 'ආයුබෝවන්' },
      { start: 2, end: 4, text: 'Toyota\nAqua' },
    ]);
  });

  it('sends the original file when the timeline is that video, whole and unchanged', () => {
    expect(untouchedSource(scene())?.id).toBe(video.id);
    // Subtitles stay behind: the studio makes its own.
    expect(contentClips(scene())).toHaveLength(1);
  });

  it('records the edit when the video was cut, trimmed or reframed', () => {
    store().setPlayhead(4);
    store().splitAtPlayhead();
    expect(untouchedSource(scene())).toBeNull();

    store().undo();
    expect(untouchedSource(scene())?.id).toBe(video.id);
    store().setAspect('9:16');
    expect(untouchedSource(scene())).toBeNull();
  });

  it('uses the editor’s subtitles as the script, one line each', () => {
    expect(subtitleScript(scene())).toBe('ආයුබෝවන්\nToyota Aqua');
  });

  it('fills in the New project page with the prepared video', () => {
    useAiKeyStore.setState({ aiKey: { configured: true, hint: 'abcd', status: 'valid', checked_at: null, required: true, can_caption: true, help_url: '' } });
    handOffToCaptions({ file: new File([new Uint8Array(2048)], 'My-trip.mp4', { type: 'video/mp4' }), name: 'My trip', script: 'ආයුබෝවන්' });
    render(<MemoryRouter><CreateProjectPage /></MemoryRouter>);

    expect(screen.getByText(/your edited video is ready/i)).toBeInTheDocument();
    expect(screen.getByDisplayValue('My trip')).toBeInTheDocument();
    expect(screen.getByLabelText(/your script or captions/i)).toHaveValue('ආයුබෝවන්');
    expect(peekCaptionHandoff()).toBeNull();
  });
});

describe('Caption Studio → video editor', () => {
  it('opens the editor with the project and the closest frame', () => {
    expect(videoEditorPathFor('abc-123')).toBe('/video-editor?captions=abc-123');
    expect(aspectFor(1920, 1080)).toBe('16:9');
    expect(aspectFor(1080, 1920)).toBe('9:16');
    expect(aspectFor(1080, 1350)).toBe('4:5');
    expect(aspectFor(720, 720)).toBe('1:1');
    expect(aspectFor()).toBe('16:9');
  });
});
