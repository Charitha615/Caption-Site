import type { CaptionStyle } from '../model/types';

const EDGE_PUNCTUATION = /^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu;

/**
 * The key word a user picked for one caption: a word of its text, `false` for no key word, or
 * undefined to let Sinsub pick (the longest word). Saved with the caption (metadata.key_word).
 */
export type KeyWordChoice = string | false | undefined;

/** A word without the punctuation around it, for comparing (case ignored). */
export const keyWordOf = (word: string) => word.replace(EDGE_PUNCTUATION, '').toLocaleLowerCase();

/**
 * The caption's key word (index among its words), or -1 when the style has none. Mirrors
 * AssCaptionRenderer::keywordIndex() so preview and export pick the same word: the word the user
 * picked (its first match; punctuation and case ignored), else the longest word (in code points,
 * ignoring punctuation around it), the first one on a tie.
 */
export function keywordIndex(words: string[], style: Pick<CaptionStyle, 'emphasis' | 'animation'>, chosen?: KeyWordChoice): number {
  if (!style.emphasis || style.emphasis === 'none' || style.animation === 'typewriter') return -1;
  if (chosen === false) return -1;
  if (typeof chosen === 'string' && keyWordOf(chosen) !== '') {
    const want = keyWordOf(chosen);
    const found = words.findIndex((w) => keyWordOf(w) === want);
    if (found >= 0) return found;
  }
  let best = -1;
  let bestScore = 0;
  words.forEach((word, i) => {
    const score = [...word.replace(EDGE_PUNCTUATION, '')].length;
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  });
  return best;
}

/** The key word choice saved in a caption's metadata. */
export function keyWordFromMeta(meta: Record<string, unknown> | undefined | null): KeyWordChoice {
  const v = meta?.key_word;
  return v === false ? false : typeof v === 'string' && v.trim() !== '' ? v : undefined;
}

/** Whether a style shows a key word at all (so the key word picker is worth showing). */
export const hasKeyWord = (style: Pick<CaptionStyle, 'emphasis' | 'animation'>) =>
  !!style.emphasis && style.emphasis !== 'none' && style.animation !== 'typewriter';

/**
 * The key word picker's choices for a caption: each word once (without the punctuation around it),
 * which one is the key word now, and whether that is the automatic pick.
 */
export function keyWordChoices(words: string[], style: Pick<CaptionStyle, 'emphasis' | 'animation'>, chosen: KeyWordChoice) {
  const seen = new Set<string>();
  const options: string[] = [];
  for (const w of words) {
    const bare = w.replace(EDGE_PUNCTUATION, '');
    const k = keyWordOf(w);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    options.push(bare);
  }
  const index = keywordIndex(words, style, chosen);
  const current = index >= 0 ? keyWordOf(words[index]!) : null;
  const auto = chosen === undefined || (typeof chosen === 'string' && !words.some((w) => keyWordOf(w) === keyWordOf(chosen)));
  return { options, current, auto, none: chosen === false };
}
