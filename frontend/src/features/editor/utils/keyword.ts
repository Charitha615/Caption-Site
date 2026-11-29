import type { CaptionStyle } from '../model/types';

const EDGE_PUNCTUATION = /^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu;

/**
 * The caption's key word (index among its words), or -1 when the style has none. Mirrors
 * AssCaptionRenderer::keywordIndex() so preview and export pick the same word: the longest word
 * (in code points, ignoring punctuation around it); the first one on a tie.
 */
export function keywordIndex(words: string[], style: Pick<CaptionStyle, 'emphasis' | 'animation'>): number {
  if (!style.emphasis || style.emphasis === 'none' || style.animation === 'typewriter') return -1;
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
