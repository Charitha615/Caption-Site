import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { TrimWaveform } from '../pages/AudioTools/TrimWaveform';

const setup = (trim = { start: 10, end: 60 }) => {
  const onTrim = vi.fn();
  render(<TrimWaveform peaks={[10, 50, 90, 40]} duration={120} trim={trim} onTrim={onTrim} />);
  return onTrim;
};

describe('Audio editor trim waveform', () => {
  it('moves a handle with the arrow keys, 5 seconds with shift', () => {
    const onTrim = setup();
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Trim start' }), { key: 'ArrowRight' });
    expect(onTrim).toHaveBeenLastCalledWith({ start: 11, end: 60 });
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Trim end' }), { key: 'ArrowLeft', shiftKey: true });
    expect(onTrim).toHaveBeenLastCalledWith({ start: 10, end: 55 });
  });

  it('keeps at least a second and stays inside the song', () => {
    const onTrim = setup({ start: 10, end: 10.5 });
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Trim end' }), { key: 'Home' });
    expect(onTrim).toHaveBeenLastCalledWith({ start: 10, end: 11 });
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Trim start' }), { key: 'Home' });
    expect(onTrim).toHaveBeenLastCalledWith({ start: 0, end: 10.5 });
  });

  it('shows the kept part and offers going back to the whole song', () => {
    const onTrim = setup();
    expect(screen.getByText(/Keep/)).toHaveTextContent('Keep 0:10 – 1:00 · 0:50');
    fireEvent.click(screen.getByRole('button', { name: /Whole song/ }));
    expect(onTrim).toHaveBeenLastCalledWith({ start: 0, end: 120 });
  });
});
