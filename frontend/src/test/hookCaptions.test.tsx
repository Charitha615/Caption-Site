import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { CaptionBox } from '../features/editor/components/player/CaptionBox';
import { HOOKS, hookCounts, hookOffFor } from '../features/editor/utils/hook';
import { sanitizeStyle } from '../features/editor/utils/captionStyle';
import { BUILT_IN_PRESETS, DEFAULT_STYLE, applyPresetLook } from '../features/editor/model/presets';
import { PRO_EFFECTS, usesProStyle } from '../config/pricing';
import { needsPro, textPatchOf, withoutPro } from '../features/videoEditor/subtitleLook';
import type { TextStyle } from '../features/videoEditor/model';
import { useVideoStore } from '../stores/editor/videoStore';

const hookPresets = BUILT_IN_PRESETS.filter((p) => p.look.hook && p.look.hook !== 'none');
const caption = {
  start: 10, end: 14, text: 'එක දෙක තුන', language: 'si' as const,
  words: [{ text: 'එක', start: 10, end: 11 }, { text: 'දෙක', start: 11, end: 12 }, { text: 'තුන', start: 12, end: 14 }],
};

describe('Hook captions', () => {
  it('shares the words between the rows exactly like the export (see HookLayoutTest)', () => {
    const poster = HOOKS.find((h) => h.key === 'poster')!.rows;
    expect(hookCounts(poster, 1)).toEqual([0, 0, 0, 0, 1]);
    expect(hookCounts(poster, 2)).toEqual([0, 1, 0, 0, 1]);
    expect(hookCounts(poster, 6)).toEqual([1, 1, 2, 1, 1]);
  });

  it('has a Pro preset for every hook, and shows all its words in the thumbnail', () => {
    expect(hookPresets.map((p) => p.look.hook)).toEqual(HOOKS.map((h) => h.key));
    expect(PRO_EFFECTS.hook).toEqual(HOOKS.map((h) => h.key));
    for (const p of hookPresets) {
      expect(usesProStyle(p.look)).toBe(true);
      const { container, unmount } = render(<CaptionBox caption={caption} style={applyPresetLook(DEFAULT_STYLE, p.key, p.look)} scale={0.3} animate={false} />);
      expect([...container.querySelectorAll('text')].map((t) => t.textContent).join(' ')).toBe(caption.text);
      unmount();
    }
  });

  it('shows each row when it is spoken', () => {
    act(() => useVideoStore.getState()._set({ currentTime: 11.5 }));
    const { container } = render(<CaptionBox caption={caption} style={{ ...DEFAULT_STYLE, hook: 'poster' }} scale={0.5} frameWidth={540} />);
    const rows = () => [...container.querySelectorAll('svg > g')].map((g) => Number(g.getAttribute('opacity')));
    expect(rows()).toEqual([1, 1, 0]);
    act(() => useVideoStore.getState()._set({ currentTime: 13 }));
    expect(rows()).toEqual([1, 1, 1]);
  });

  it('is turned off by a motion, another preset, or going without Pro', () => {
    expect(hookOffFor('animation')).toEqual({ hook: 'none' });
    expect(hookOffFor('textColor')).toEqual({});
    const on = applyPresetLook(DEFAULT_STYLE, hookPresets[0]!.key, hookPresets[0]!.look);
    const bold = BUILT_IN_PRESETS.find((p) => p.key === 'bold')!;
    expect(applyPresetLook(on, 'bold', bold.look).hook).toBe('none');
    const line = textPatchOf(on) as TextStyle;
    expect(needsPro(line)).toBe(true);
    expect(needsPro(withoutPro(line))).toBe(false);
    expect(sanitizeStyle({ hook: 'spiral' }, true)).toEqual({});
    expect(sanitizeStyle({}).hook).toBe('none');
  });
});
