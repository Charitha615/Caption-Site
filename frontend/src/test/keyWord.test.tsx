import { describe, expect, it, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { CaptionBox } from '../features/editor/components/player/CaptionBox';
import { KeyWordPicker } from '../features/editor/components/inspector/KeyWordPicker';
import { keyWordChoices, keywordIndex } from '../features/editor/utils/keyword';
import { deserializeCaptions, serializeCaptions } from '../features/editor/services/serialization';
import { DEFAULT_STYLE } from '../features/editor/model/presets';
import { EMPTY_DOCUMENT, useCaptionStore } from '../stores/editor/captionStore';
import { useVideoEditorStore } from '../features/videoEditor/store';
import { SubtitlesPanel } from '../features/videoEditor/components/SubtitlesPanel';
import { drawLookText } from '../features/videoEditor/captionCanvas';
import { lookOf, presetStyle } from '../features/videoEditor/subtitleLook';
import { DEFAULT_TEXT_STYLE, type Clip } from '../features/videoEditor/model';
import type { Caption } from '../types/project';

const on = { emphasis: 'keyword', animation: 'none' } as const;
const keyStyle = { ...DEFAULT_STYLE, animation: 'none' as const, lineTransition: 'none' as const, emphasis: 'keyword' as const };

describe('Picking the key word of a caption', () => {
  it('uses the picked word (punctuation and case ignored), falls back to the longest, or shows none', () => {
    const words = ['අනේ', 'බං', 'මේ', 'bundle,', 'එක'];
    expect(keywordIndex(words, on, 'බං')).toBe(1);
    expect(keywordIndex(words, on, 'BUNDLE')).toBe(3);
    expect(keywordIndex(words, on, 'gone')).toBe(3);
    expect(keywordIndex(words, on, false)).toBe(-1);
    expect(keywordIndex(words, { emphasis: 'none', animation: 'none' }, 'බං')).toBe(-1);
    expect(keyWordChoices(['Hello', 'hello!', 'world'], on, undefined)).toEqual({ options: ['Hello', 'world'], current: 'hello', auto: true, none: false });
  });

  it('Caption Studio: picks a word in the caption panel, shows it in the preview and saves it with the caption', async () => {
    const caption = { id: 'c1', start: 0, end: 2, text: 'මේ skin bundle එක', language: 'mixed' as const };
    useCaptionStore.getState().load({ ...EMPTY_DOCUMENT, captions: [caption], style: keyStyle });
    const Panel = () => {
      const c = useCaptionStore((s) => s.captions[0]!);
      return <KeyWordPicker caption={c} style={keyStyle} />;
    };
    render(<Panel />);
    const group = screen.getByRole('radiogroup', { name: 'Key word' });
    expect(within(group).getByRole('radio', { name: 'Auto' })).toHaveAttribute('aria-checked', 'true');

    await userEvent.click(within(group).getByRole('radio', { name: 'skin' }));
    const saved = useCaptionStore.getState().captions[0]!;
    expect(within(group).getByRole('radio', { name: 'skin' })).toHaveAttribute('aria-checked', 'true');
    const { container } = render(<CaptionBox caption={saved} style={keyStyle} scale={0.5} animate={false} />);
    expect(container.querySelector('.cap-layer-fill .cap-word.is-key')?.textContent).toBe('skin');

    // Saved in the caption's metadata, and read back.
    const [api] = serializeCaptions([saved]);
    expect(api!.metadata).toMatchObject({ key_word: 'skin' });
    expect(deserializeCaptions([{ ...api, id: 1, project_id: 1 } as unknown as Caption])[0]!.meta).toMatchObject({ key_word: 'skin' });

    await userEvent.click(within(group).getByRole('radio', { name: 'None' }));
    expect(useCaptionStore.getState().captions[0]!.meta).toEqual({ key_word: false });
    useCaptionStore.getState().undo();
    expect(useCaptionStore.getState().captions[0]!.meta).toEqual({ key_word: 'skin' });
    await userEvent.click(within(group).getByRole('radio', { name: 'Auto' }));
    expect(useCaptionStore.getState().captions[0]!.meta).toBeUndefined();
  });
});

describe('Video editor: key word per subtitle line', () => {
  const store = () => useVideoEditorStore.getState();
  beforeEach(() => {
    store().reset();
    store().setSubtitles([{ start: 0, end: 2, text: 'මේ skin bundle එක', style: { look: lookOf(presetStyle('keypop')) } }]);
  });

  it('picks the word in the caption details, and the preview draws that word bigger', async () => {
    render(<MemoryRouter><SubtitlesPanel /></MemoryRouter>);
    await userEvent.click(screen.getByLabelText(/^Subtitle 1 at/));
    const group = screen.getByRole('radiogroup', { name: 'Key word' });
    await userEvent.click(within(group).getByRole('radio', { name: 'skin' }));
    const clip = store().clips.find((c) => c.kind === 'text')!;
    expect(clip.keyWord).toBe('skin');

    const sizes: Record<string, number> = {};
    let font = '';
    const ctx = new Proxy({ measureText: (t: string) => ({ width: t.length * 10 }) } as Record<string, unknown>, {
      get(target, prop: string) {
        if (prop === 'fillText') return (text: string) => { sizes[text] = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1]); };
        if (prop === 'font') return font;
        if (prop in target) return target[prop];
        return () => undefined;
      },
      set(target, prop: string, value) {
        if (prop === 'font') font = value;
        else target[prop] = value;
        return true;
      },
    });
    drawLookText(ctx as unknown as CanvasRenderingContext2D, clip as Clip, { ...DEFAULT_TEXT_STYLE, ...clip.style! }, clip.style!.look!, { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 } as never, 1, 1080, 1920, 1);
    expect(sizes.skin).toBeGreaterThan(sizes.bundle!);
  });
});

