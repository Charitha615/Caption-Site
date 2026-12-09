import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { useVideoEditorStore } from '../features/videoEditor/store';
import { SubtitlesPanel } from '../features/videoEditor/components/SubtitlesPanel';

const store = () => useVideoEditorStore.getState();
const styles = () => store().clips.filter((c) => c.text).map((c) => c.style!);

describe('Auto subtitles: position for all lines', () => {
  beforeEach(() => {
    store().reset();
    store().setSubtitles([
      { start: 0, end: 1, text: 'ආයුබෝවන්' },
      { start: 1, end: 2, text: 'Hello' },
    ]);
  });

  it('moves every line to the picked corner, aligned to that side', async () => {
    render(<MemoryRouter><SubtitlesPanel /></MemoryRouter>);
    await userEvent.click(screen.getByRole('tab', { name: 'Style' }));
    // The same nine anchors as Caption Studio, with its positions.
    expect(screen.getByRole('radio', { name: 'Bottom center' })).toHaveAttribute('aria-checked', 'true');

    await userEvent.click(screen.getByRole('radio', { name: 'Top left' }));
    expect(styles()).toEqual([
      expect.objectContaining({ y: 0.07, x: 0.06, align: 'left', anchor: 'top-left' }),
      expect.objectContaining({ y: 0.07, x: 0.06, align: 'left', anchor: 'top-left' }),
    ]);
    expect(screen.getByRole('radio', { name: 'Top left' })).toHaveAttribute('aria-checked', 'true');

    await userEvent.click(screen.getByRole('radio', { name: 'Middle right' }));
    expect(styles().every((s) => s.y === 0.5 && s.x === 0.94 && s.align === 'right' && s.anchor === 'mid-right')).toBe(true);
  });

  it('fine-tunes the height of every line with the slider', async () => {
    render(<MemoryRouter><SubtitlesPanel /></MemoryRouter>);
    await userEvent.click(screen.getByRole('tab', { name: 'Style' }));
    fireEvent.change(screen.getByRole('slider', { name: /^Position Y/ }), { target: { value: '70' } });
    expect(styles().every((s) => s.y === 0.7)).toBe(true);
  });
});
