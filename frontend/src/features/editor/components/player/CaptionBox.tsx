import React, { memo, useCallback, useMemo } from 'react';
import { useVideoStore } from '../../../../stores/editor/videoStore';
import { getWordTimings } from '../../model/captionOps';
import type { CaptionAnimation, CaptionSegment, CaptionStyle } from '../../model/types';
import { captionBoxStyle } from '../../utils/captionStyle';
import { splitGraphemes, tokenizeWords } from '../../utils/unicode';
import { cascadeOpacity, cascadeWindows, revealWindows, type CascadeWindow } from '../../utils/cascade';
import { HookCaption } from './HookCaption';
import { keyWordFromMeta, keywordIndex, type KeyWordChoice } from '../../utils/keyword';

type CaptionLike = Pick<CaptionSegment, 'text' | 'start' | 'end' | 'words' | 'language' | 'meta'>;

const TIMED: CaptionAnimation[] = ['typewriter', 'karaoke', 'highlight'];

/**
 * Renders one caption exactly as it will look on video.
 *
 * Text is drawn twice: an outline layer (stroke + shadow) underneath and a fill
 * layer on top. `-webkit-text-stroke` alone strokes *inwards* and eats thin
 * Sinhala glyph strokes; layering gives a clean outside outline in every browser.
 * Both layers contain identical markup so they wrap identically.
 */
export const CaptionBox = memo(function CaptionBox(props: CaptionBoxProps) {
  return props.style.hook && props.style.hook !== 'none' ? <HookCaption {...props} /> : <PlainCaptionBox {...props} />;
});

interface CaptionBoxProps {
  caption: CaptionLike;
  style: CaptionStyle;
  scale: number;
  /** When false, render the final state (thumbnails, paused ghost previews). */
  animate?: boolean;
  /** Width of the video on screen in px, for hook layouts (default: a 1080 px wide frame). */
  frameWidth?: number;
}

function PlainCaptionBox({
  caption,
  style,
  scale,
  animate = true,
}: CaptionBoxProps) {
  const box = useMemo(() => captionBoxStyle(style, scale), [style, scale]);
  const timed = animate && TIMED.includes(style.animation);
  // Line transitions work per word; typewriter already reveals text its own way.
  const transition = animate && style.animation !== 'typewriter' && (style.lineTransition === 'cascade' || style.lineTransition === 'reveal')
    ? style.lineTransition
    : null;
  const lang = caption.language === 'en' ? 'en' : 'si';
  const emphasis = style.animation === 'typewriter' ? 'none' : style.emphasis ?? 'none';

  const content = timed || transition ? (
    <TimedText caption={caption} animation={timed ? style.animation : 'none'} transition={transition} style={style} />
  ) : emphasis !== 'none' ? (
    <Words words={tokenizeWords(caption.text)} style={style} keyWord={keyWordFromMeta(caption.meta)} />
  ) : (
    <StaticText text={caption.text} />
  );

  return (
    <div className="cap-box" style={box} lang={lang} data-anim={animate ? style.animation : 'none'} data-emphasis={emphasis}>
      <span className={`cap-text ${style.outlineWidth > 0 ? 'has-stroke' : ''}`}>
        <span className="cap-layer-stroke" aria-hidden>{content}</span>
        <span className="cap-layer-fill">{content}</span>
      </span>
    </div>
  );
}

function StaticText({ text }: { text: string }) {
  return <>{text || ' '}</>;
}

type Transition = 'cascade' | 'reveal' | null;
type WordStyle = Pick<CaptionStyle, 'emphasis' | 'animation'>;

/** Subscribes to the clock, but re-renders only when the active word / revealed length changes. */
function TimedText({ caption, animation, transition, style }: { caption: CaptionLike; animation: CaptionAnimation; transition: Transition; style: WordStyle }) {
  if (animation === 'typewriter') return <Typewriter caption={caption} />;
  const mode = animation === 'karaoke' ? 'karaoke' : animation === 'highlight' ? 'box' : 'none';
  return <WordHighlight caption={caption} mode={mode} transition={transition} style={style} />;
}

/**
 * The words of a caption as spans. The key word (if the style has one) is bigger and coloured;
 * with 'stack' it sits on a line of its own (a line break instead of the spaces around it, like
 * the export's \N). `active` / `opacities` come from the clock in WordHighlight.
 */
function Words({ words, style, keyWord, mode = 'none', active = -1, opacities = null }: {
  words: string[];
  style: WordStyle;
  /** The key word the user picked for this caption (undefined: the longest word). */
  keyWord?: KeyWordChoice;
  mode?: 'karaoke' | 'box' | 'none';
  active?: number;
  opacities?: number[] | null;
}) {
  if (words.length === 0) return <>{' '}</>;
  const key = keywordIndex(words, style, keyWord);
  const stack = key >= 0 && style.emphasis === 'stack';
  return (
    <>
      {words.map((text, i) => (
        <React.Fragment key={i}>
          <span
            className={`cap-word ${i === key ? 'is-key' : ''} ${mode !== 'none' && i === active ? `is-active is-${mode}` : ''} ${mode === 'karaoke' && i < active ? 'is-spoken' : ''}`}
            style={opacities ? { opacity: opacities[i] } : undefined}
          >
            {text}
          </span>
          {i < words.length - 1 ? (stack && (i === key || i + 1 === key) ? '\n' : ' ') : null}
        </React.Fragment>
      ))}
    </>
  );
}

function Typewriter({ caption }: { caption: CaptionLike }) {
  const graphemes = useMemo(() => splitGraphemes(caption.text), [caption.text]);
  const revealTime = Math.max(0.3, Math.min(caption.end - caption.start, graphemes.length * 0.06));
  const visible = useVideoStore(
    useCallback(
      (s: { currentTime: number }) => {
        const p = (s.currentTime - caption.start) / revealTime;
        return Math.max(0, Math.min(graphemes.length, Math.ceil(p * graphemes.length)));
      },
      [caption.start, revealTime, graphemes.length]
    )
  );
  return (
    <>
      {graphemes.slice(0, visible).join('')}
      {/* Hidden remainder keeps the box size stable while revealing. */}
      <span className="cap-hidden">{graphemes.slice(visible).join('')}</span>
    </>
  );
}

const OPACITY_STEPS = 12;

function WordHighlight({ caption, mode, transition, style }: { caption: CaptionLike; mode: 'karaoke' | 'box' | 'none'; transition: Transition; style: WordStyle }) {
  const words = useMemo(() => getWordTimings(caption as CaptionSegment), [caption]);
  const windows = useMemo<CascadeWindow[] | null>(
    () => (transition === 'cascade'
      ? cascadeWindows(words.length, caption.start, caption.end)
      : transition === 'reveal' ? revealWindows(words, caption.start, caption.end) : null),
    [transition, words, caption.start, caption.end]
  );
  const texts = useMemo(() => words.map((w) => w.text), [words]);
  // A string key (active word + quantised opacities) so React re-renders only when something visible changes.
  const frame = useVideoStore(
    useCallback(
      (s: { currentTime: number }) => {
        const t = s.currentTime;
        let active = -1;
        if (mode !== 'none') {
          active = t >= (words[words.length - 1]?.end ?? 0) ? words.length : -1;
          for (let i = 0; i < words.length; i++) if (t >= words[i].start && t < words[i].end) { active = i; break; }
        }
        const fades = windows ? windows.map((w) => Math.round(cascadeOpacity(w, t) * OPACITY_STEPS)).join(',') : '';
        return `${active}|${fades}`;
      },
      [words, windows, mode]
    )
  );
  const [activeKey, fadeKey] = frame.split('|');
  const opacities = fadeKey ? fadeKey.split(',').map((v) => Number(v) / OPACITY_STEPS) : null;
  return <Words words={texts} style={style} keyWord={keyWordFromMeta(caption.meta)} mode={mode} active={Number(activeKey)} opacities={opacities} />;
}
