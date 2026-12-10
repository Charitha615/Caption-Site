import { useMemo } from 'react';
import { useCaptionStore } from '../../../../stores/editor/captionStore';
import type { CaptionSegment, CaptionStyle } from '../../model/types';
import { hasKeyWord, keyWordChoices, keyWordFromMeta, keyWordOf } from '../../utils/keyword';
import { tokenizeWords } from '../../utils/unicode';

/**
 * Which word of this caption is the key word (bigger and coloured, or on its own line with
 * "Stack"). Shown only when the caption's style has a key word. "Auto" picks the longest word.
 */
export function KeyWordPicker({ caption, style }: { caption: CaptionSegment; style: CaptionStyle }) {
  const chosen = keyWordFromMeta(caption.meta);
  const words = useMemo(() => tokenizeWords(caption.text), [caption.text]);
  const { options, current, auto, none } = useMemo(() => keyWordChoices(words, style, chosen), [words, style, chosen]);
  if (!hasKeyWord(style) || options.length === 0) return null;
  const set = useCaptionStore.getState().setKeyWord;

  return (
    <div className="ed-inspector-block">
      <div className="ed-field-label-row">
        <span className="ed-field-label">Key word</span>
        <span className="ed-field-hint">{none ? 'No key word' : auto ? 'Auto: the longest word' : 'Picked by you'}</span>
      </div>
      <div className="ed-keyword-chips" role="radiogroup" aria-label="Key word">
        <button type="button" role="radio" aria-checked={auto && !none} className={auto && !none ? 'is-active' : ''} onClick={() => set(caption.id, undefined)} data-tip="Sinsub picks the longest word">
          Auto
        </button>
        {options.map((w) => {
          const on = !auto && !none && current === keyWordOf(w);
          return (
            <button key={keyWordOf(w)} type="button" role="radio" aria-checked={on} className={`${on ? 'is-active' : ''} ${auto && current === keyWordOf(w) ? 'is-auto' : ''}`} dir="auto" onClick={() => set(caption.id, w)}>
              {w}
            </button>
          );
        })}
        <button type="button" role="radio" aria-checked={none} className={none ? 'is-active' : ''} onClick={() => set(caption.id, false)} data-tip="No bigger word in this caption">
          None
        </button>
      </div>
    </div>
  );
}
