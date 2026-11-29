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
    expect(screen.getByRole('button', { name: 'Bottom centre' })).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(screen.getByRole('button', { name: 'Top left' }));
    expect(styles()).toEqual([
      expect.objectContaining({ y: 0.12, x: 0.06, align: 'left' }),
      expect.objectContaining({ y: 0.12, x: 0.06, align: 'left' }),
    ]);
    expect(screen.getByRole('button', { name: 'Top left' })).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(screen.getByRole('button', { name: 'Middle right' }));
    expect(styles().every((s) => s.y === 0.5 && s.x === 0.94 && s.align === 'right')).toBe(true);
  });

  it('fine-tunes the height of every line with the slider', () => {
    render(<MemoryRouter><SubtitlesPanel /></MemoryRouter>);
    fireEvent.change(screen.getByRole('slider', { name: 'Subtitle height' }), { target: { value: '70' } });
    expect(styles().every((s) => s.y === 0.7)).toBe(true);
  });
});
