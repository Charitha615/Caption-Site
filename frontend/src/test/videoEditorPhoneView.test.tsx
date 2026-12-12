import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useVideoEditorStore } from '../features/videoEditor/store';
import { PhoneViewOverlay, hiddenTexts, usePhoneView, zoneOf } from '../features/videoEditor/components/PhoneView';

const store = () => useVideoEditorStore.getState();

describe('Phone view', () => {
  beforeEach(() => {
    store().reset();
    usePhoneView.getState().show(null);
  });

  it('finds text under the app buttons', () => {
    store().addTextClip('low');
    const id = store().clips[0]!.id;
    store().updateClip(id, { style: { y: 0.9 } });
    expect(hiddenTexts(store().clips, new Set(), 0.5, zoneOf('reels')).map((c) => c.id)).toEqual([id]);
    store().updateClip(id, { style: { y: 0.6 } });
    expect(hiddenTexts(store().clips, new Set(), 0.5, zoneOf('reels'))).toHaveLength(0);
  });

  it('shows only for 9:16, and moves covered text into the safe area', async () => {
    store().addTextClip('low');
    const id = store().clips[0]!.id;
    store().updateClip(id, { style: { y: 0.9 } });
    usePhoneView.getState().show('tiktok');
    const { rerender } = render(<PhoneViewOverlay width={300} height={533} />);
    expect(screen.queryByRole('group', { name: 'Phone view' })).toBeNull();

    store().setAspect('9:16');
    rerender(<PhoneViewOverlay width={300} height={533} />);
    await userEvent.click(screen.getByRole('button', { name: 'Shorts' }));
    expect(usePhoneView.getState().platform).toBe('shorts');
    await userEvent.click(screen.getByRole('button', { name: 'Move into safe area' }));
    expect(store().clips[0]!.style!.y).toBeLessThan(1 - zoneOf('shorts').bottom);
    expect(screen.queryByText(/under the app’s buttons/)).toBeNull();
  });
});
