/**
 * "Cascade" line transition: words fade in one after another (first → last) when a
 * caption appears, and fade out in reverse (last → first) before it disappears.
 *
 * Mirrored exactly by AssCaptionRenderer::cascadeWindows() so preview and export match.
 */
export const CASCADE_MAX_FADE = 0.22;
export const CASCADE_MAX_STAGGER = 0.06;

export interface CascadeWindow {
  inStart: number;
  inEnd: number;
  outStart: number;
  outEnd: number;
}

export function cascadeWindows(count: number, start: number, end: number): CascadeWindow[] {
  const duration = Math.max(0, end - start);
  // Fade + stagger together never use more than ~30% of the caption for each direction.
  const fade = Math.min(CASCADE_MAX_FADE, duration * 0.15);
  const stagger = count > 1 ? Math.max(0, Math.min(CASCADE_MAX_STAGGER, (duration * 0.3 - fade) / (count - 1))) : 0;
  return Array.from({ length: count }, (_, i) => ({
    inStart: start + i * stagger,
    inEnd: start + i * stagger + fade,
    outStart: end - i * stagger - fade,
    outEnd: end - i * stagger,
  }));
}

/** Reveal line transition: seconds each word takes to fade in — keep equal to AssCaptionRenderer::REVEAL_FADE. */
export const REVEAL_FADE = 0.12;

/**
 * "Reveal" line transition: each word fades in as it is spoken and stays until the caption ends.
 * Mirrored by AssCaptionRenderer::revealWindows(). outEnd is one fade past the end, so
 * cascadeOpacity() keeps the word fully visible right up to the end.
 */
export function revealWindows(words: Array<{ start: number }>, start: number, end: number): CascadeWindow[] {
  return words.map((w) => {
    const at = Math.max(start, Math.min(end, w.start));
    return { inStart: at, inEnd: at + REVEAL_FADE, outStart: end, outEnd: end + REVEAL_FADE };
  });
}

/** Opacity 0–1 of one word at time t. */
export function cascadeOpacity(w: CascadeWindow, t: number): number {
  const span = w.inEnd - w.inStart;
  if (span <= 0) return t >= w.inStart && t < w.outEnd ? 1 : 0;
  const fadeIn = (t - w.inStart) / span;
  const fadeOut = (w.outEnd - t) / span;
  return Math.max(0, Math.min(1, fadeIn, fadeOut));
}
