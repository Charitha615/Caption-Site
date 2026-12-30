import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { useVideoStore } from '../../../../stores/editor/videoStore';
import { buildFontStack } from '../../model/fonts';
import { getWordTimings } from '../../model/captionOps';
import type { CaptionSegment, CaptionStyle } from '../../model/types';
import { withOpacity } from '../../utils/captionStyle';
import { HOOK_BASELINE, hookLayout, hookProgress, measureEm, polygonPath } from '../../utils/hook';

const STEPS = 24;
const DONE = { opacity: 1, wipe: 1, scale: 1, decor: 1 };

/** A caption in a hook layout (words stacked like a poster), as it will look on video. */
export function HookCaption({ caption, style, scale, animate = true, frameWidth }: {
  caption: Pick<CaptionSegment, 'text' | 'start' | 'end' | 'words' | 'language'>;
  style: CaptionStyle;
  scale: number;
  animate?: boolean;
  frameWidth?: number;
}) {
  const id = useId();
  const fonts = useFontsVersion();
  const maxWidth = (style.maxWidth / 100) * (frameWidth && scale > 0 ? frameWidth / scale : 1080);
  const layout = useMemo(
    () => hookLayout(getWordTimings(caption as CaptionSegment), caption.start, caption.end, style, maxWidth, measureEm(style)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `fonts`: measure again once the fonts have loaded
    [caption, style, maxWidth, fonts],
  );
  // A string key of the rounded progress, so React re-renders only while something moves.
  const frame = useVideoStore(
    useCallback(
      (s: { currentTime: number }) => {
        if (!animate || !layout) return '';
        return layout.rows.map((r) => {
          const p = hookProgress(r, layout, s.currentTime);
          return [p.opacity, p.wipe, p.scale, p.decor].map((v) => Math.round(v * STEPS * 4) / (STEPS * 4)).join(',');
        }).join('|');
      },
      [animate, layout],
    ),
  );
  if (!layout) return null;
  const progress = frame ? frame.split('|').map((row) => {
    const [opacity, wipe, size, decor] = row.split(',').map(Number) as [number, number, number, number];
    return { opacity, wipe, scale: size, decor };
  }) : layout.rows.map(() => DONE);

  const shadow = style.shadowOpacity > 0
    ? `drop-shadow(${style.shadowOffsetX}px ${style.shadowOffsetY}px ${style.shadowBlur / 2}px ${withOpacity(style.shadowColor, style.shadowOpacity)})`
    : '';
  return (
    <svg
      className="cap-hook"
      data-hook={style.hook}
      role="img"
      aria-label={caption.text}
      width={layout.width * scale}
      height={layout.height * scale}
      viewBox={`${-layout.width / 2} 0 ${layout.width} ${layout.height}`}
      style={{ display: 'block', overflow: 'visible', fontFamily: buildFontStack(style.englishFontFamily, style.fontFamily), fontWeight: style.fontWeight, fontStyle: style.fontStyle, fontSynthesis: 'style' }}
    >
      {layout.rows.map((r, i) => {
        const p = progress[i]!;
        const filter = r.box ? undefined : [r.glow ? `drop-shadow(0 0 ${r.glow / 2}px ${r.color})` : '', shadow].filter(Boolean).join(' ') || undefined;
        return (
          <g key={i} opacity={p.opacity}>
            {r.box && p.wipe < 1 && (
              <clipPath id={`${id}b${i}`}><rect x={r.left} y={r.top} width={(r.right - r.left) * p.wipe} height={r.bottom - r.top} /></clipPath>
            )}
            <g clipPath={r.box && p.wipe < 1 ? `url(#${id}b${i})` : undefined}>
              <g transform={`translate(${r.cx} ${r.cy}) rotate(${r.rot})`} style={{ filter }}>
                {r.box && <rect x={-r.w / 2} y={-r.h / 2} width={r.w} height={r.h} rx={r.box.radius} fill={r.box.color} />}
                {r.lines.map((l, n) => (
                  <text
                    key={n}
                    transform={`translate(0 ${l.dy}) scale(${p.scale})`}
                    y={r.size * HOOK_BASELINE}
                    textAnchor="middle"
                    fontSize={r.size}
                    fill={r.color}
                    {...(!r.box && style.outlineWidth > 0 ? { stroke: style.outlineColor, strokeWidth: style.outlineWidth * 2, strokeLinejoin: 'round' as const, paintOrder: 'stroke' } : {})}
                  >
                    {l.text}
                  </text>
                ))}
              </g>
            </g>
            {r.decor && p.decor > 0 && (
              <>
                {p.decor < 1 && <clipPath id={`${id}d${i}`}><rect x={r.decor.left} y={r.decor.top} width={(r.decor.right - r.decor.left) * p.decor} height={r.decor.bottom - r.decor.top} /></clipPath>}
                <g fill={r.decor.color} clipPath={p.decor < 1 ? `url(#${id}d${i})` : undefined}>
                  {r.decor.polygons.map((poly, n) => <path key={n} d={polygonPath(poly)} />)}
                </g>
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}

/** Counts up when web fonts finish loading, so widths are measured again with the real font. */
function useFontsVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const fonts = typeof document === 'undefined' ? undefined : document.fonts;
    if (!fonts?.addEventListener) return;
    const bump = () => setVersion((v) => v + 1);
    fonts.addEventListener('loadingdone', bump);
    return () => fonts.removeEventListener('loadingdone', bump);
  }, []);
  return version;
}
