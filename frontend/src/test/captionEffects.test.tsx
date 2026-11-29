import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { CaptionBox } from '../features/editor/components/player/CaptionBox';
import { keywordIndex } from '../features/editor/utils/keyword';
import { cascadeOpacity, revealWindows } from '../features/editor/utils/cascade';
import { sanitizeStyle } from '../features/editor/utils/captionStyle';
import { BUILT_IN_PRESETS, DEFAULT_STYLE, PRESETS_BY_KEY } from '../features/editor/model/presets';
import { PRO_PRESETS, usesProStyle } from '../config/pricing';
import { useVideoStore } from '../stores/editor/videoStore';

describe('Key word, word reveal and the new caption styles', () => {
  it('picks the same key word as the export: the longest word, ignoring punctuation, first on a tie', () => {
    const on = { emphasis: 'keyword', animation: 'none' } as const;
    expect(keywordIndex(['අනේ', 'බං', 'මේ', 'bundle', 'එක'], on)).toBe(3);
    expect(keywordIndex(['Hello', 'hello!!!'], on)).toBe(0);
    expect(keywordIndex(['අනේ', 'බං'], { emphasis: 'none', animation: 'none' })).toBe(-1);
    expect(keywordIndex(['අනේ', 'බං'], { emphasis: 'keyword', animation: 'typewriter' })).toBe(-1);
  });

  it('stacks the key word on its own line, bigger and coloured, even in style thumbnails', () => {
    const style = { ...DEFAULT_STYLE, animation: 'none' as const, lineTransition: 'none' as const, emphasis: 'stack' as const, emphasisScale: 200, emphasisColor: '#00FF00' };
    const { container } = render(<CaptionBox caption={{ start: 0, end: 2, text: 'මේ skin bundle එක', language: 'si' }} style={style} scale={0.5} animate={false} />);

    const fill = container.querySelector('.cap-layer-fill')!;
    expect(fill.textContent).toBe('මේ skin\nbundle\nඑක');
    expect(fill.querySelector('.cap-word.is-key')?.textContent).toBe('bundle');
    const box = container.querySelector('.cap-box') as HTMLElement;
    expect(box.dataset.emphasis).toBe('stack');
    expect(box.style.getPropertyValue('--cap-key-scale')).toBe('2');
    expect(box.style.getPropertyValue('--cap-key-color')).toBe('#00FF00');
  });

  it('reveals each word as it is spoken and keeps it until the caption ends', () => {
    const [first, second] = revealWindows([{ start: 10 }, { start: 11 }], 10, 13);
    expect(cascadeOpacity(second!, 10.9)).toBe(0);
    expect(cascadeOpacity(second!, 11.06)).toBeCloseTo(0.5);
    expect(cascadeOpacity(first!, 12.99)).toBe(1);

    const caption = { start: 10, end: 13, text: 'one two six', language: 'en' as const };
    act(() => useVideoStore.getState()._set({ currentTime: 10.5 }));
    const { container } = render(<CaptionBox caption={caption} style={{ ...DEFAULT_STYLE, animation: 'none', lineTransition: 'reveal' }} scale={0.5} />);
    const opacities = [...container.querySelectorAll('.cap-layer-fill .cap-word')].map((el) => Number((el as HTMLElement).style.opacity));
    expect(opacities[0]).toBe(1);
    expect(opacities[2]).toBe(0);
  });

  it('cleans the new style fields like the server does', () => {
    expect(sanitizeStyle({ emphasis: 'stack', emphasisColor: '#b6ff3b', emphasisScale: 999, lineTransition: 'reveal', animation: 'wipe' }, true))
      .toEqual({ emphasis: 'stack', emphasisColor: '#b6ff3b', emphasisScale: 250, lineTransition: 'reveal', animation: 'wipe' });
    expect(sanitizeStyle({ emphasis: 'huge', animation: 'spin' }, true)).toEqual({});
    expect(sanitizeStyle({}).emphasis).toBe('none');
  });

  it('marks key words, word reveal, tilt, wipe and the advanced presets as Pro, and keeps glows free', () => {
    expect(usesProStyle({ emphasis: 'keyword' })).toBe(true);
    expect(usesProStyle({ lineTransition: 'reveal' })).toBe(true);
    expect(usesProStyle({ animation: 'wipe' })).toBe(true);
    expect(usesProStyle({ ...PRESETS_BY_KEY.neon!.look, preset: 'neon' })).toBe(false);
    expect(usesProStyle({ ...PRESETS_BY_KEY.nightpill!.look, preset: 'nightpill' })).toBe(false);

    const pro = BUILT_IN_PRESETS.filter((p) => usesProStyle({ ...p.look, preset: p.key })).map((p) => p.key);
    expect(pro).toEqual(expect.arrayContaining(['keystack', 'keypop', 'wordrise', 'sunsetwipe', 'cherrytilt', 'voltburst']));
    // Every preset that uses a Pro effect is listed as a Pro preset too (the server checks the list).
    pro.forEach((key) => expect(PRO_PRESETS).toContain(key));
    expect(PRESETS_BY_KEY.keystack!.layout).toMatchObject({ alignMatrix: 'center' });
  });
});
