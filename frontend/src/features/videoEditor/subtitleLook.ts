/**
 * Subtitles in the video editor use the same styles as Caption Studio: the same presets (from
 * presets.json), the same account templates and the same Pro rules. A subtitle clip keeps the
 * studio "look" in `style.look`; its size, place and depth stay in the editor's own `TextStyle`
 * fields so the preview's drag and resize handles keep working.
 */
import { usesProStyle } from '../../config/pricing';
import { ALIGN_POSITIONS, BUILT_IN_PRESETS, DEFAULT_STYLE, PRESETS_BY_KEY, applyPresetLook } from '../editor/model/presets';
import { LATIN_FONTS } from '../editor/model/fonts';
import type { AlignMatrix, CaptionStyle } from '../editor/model/types';
import type { SubtitleLook, TextStyle } from './model';

/** The look part of a full studio style. */
export function lookOf(style: CaptionStyle): SubtitleLook {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { fontSize, positionX, positionY, alignMatrix, textAlign, behindSubject, ...look } = style;
  return look;
}

/** Size and place of a studio style, in the editor's terms: the same anchor, position (%) and text alignment. */
export function placeOf(style: Partial<CaptionStyle>): Partial<TextStyle> {
  const patch: Partial<TextStyle> = {};
  if (style.fontSize !== undefined) patch.fontSize = style.fontSize;
  if (style.alignMatrix) {
    const at = ALIGN_POSITIONS[style.alignMatrix];
    patch.anchor = style.alignMatrix;
    patch.x = (style.positionX ?? at.x) / 100;
    patch.y = (style.positionY ?? at.y) / 100;
  } else {
    if (style.positionX !== undefined) patch.x = style.positionX / 100;
    if (style.positionY !== undefined) patch.y = style.positionY / 100;
  }
  if (style.textAlign) patch.align = style.textAlign;
  return patch;
}

/** The box anchor of a line: its own, or for older lines the one that keeps them where they are (text middle at x, y). */
export function anchorOf(style: TextStyle): AlignMatrix {
  if (style.anchor) return style.anchor;
  const align = style.align ?? 'center';
  return align === 'left' ? 'mid-left' : align === 'right' ? 'mid-right' : 'center';
}

/** What a line needs to be styled like Caption Studio, without moving or changing how it looks today. */
export const studioBase = (style: TextStyle): Partial<TextStyle> => ({ look: lookFor(style), anchor: anchorOf(style) });

/** A whole studio style as a patch for subtitle lines: look, size and (when it has one) place. */
export function textPatchOf(style: CaptionStyle, opts: { keepPlace?: boolean } = {}): Partial<TextStyle> {
  return {
    ...(opts.keepPlace ? { fontSize: style.fontSize } : placeOf(style)),
    look: lookOf(style),
    ...(style.behindSubject !== undefined ? { behindSubject: style.behindSubject } : {}),
  };
}

/** A built-in preset as a full studio style. Presets with their own layout (Hormozi: centred) bring it along. */
export function presetStyle(key: string, base: CaptionStyle = DEFAULT_STYLE): CaptionStyle {
  const preset = PRESETS_BY_KEY[key];
  return preset ? applyPresetLook(base, key, preset.look, preset.layout) : base;
}

export { BUILT_IN_PRESETS };

const LEGACY_FONTS: Record<string, string> = {
  sans: '"Inter", sans-serif',
  rounded: '"Poppins", sans-serif',
  serif: '"Merriweather", serif',
  impact: '"Montserrat", sans-serif',
  mono: '"Courier New", monospace',
};

const LEGACY_ANIMATIONS: Record<string, CaptionStyle['animation']> = {
  none: 'none', fade: 'fade', pop: 'pop', slide: 'slide', typewriter: 'typewriter', zoom: 'zoom', blur: 'fade', bounce: 'bounce',
};

/** "#00000099" / "rgba(0,0,0,.6)" → colour + opacity %. */
function splitColor(color: string): { color: string; opacity: number } {
  const hex = color.match(/^#([0-9a-f]{6})([0-9a-f]{2})?$/i);
  if (hex) return { color: `#${hex[1]}`, opacity: hex[2] ? Math.round((parseInt(hex[2], 16) / 255) * 100) : 100 };
  const rgba = color.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+))?\s*\)$/i);
  if (rgba) {
    const toHex = (n: string) => Number(n).toString(16).padStart(2, '0');
    return { color: `#${toHex(rgba[1]!)}${toHex(rgba[2]!)}${toHex(rgba[3]!)}`, opacity: Math.round(Number(rgba[4] ?? 1) * 100) };
  }
  return { color: '#000000', opacity: 70 };
}

/** The closest studio look for a line styled with the editor's older, simpler subtitle styles. */
export function lookFromLegacy(style: TextStyle): SubtitleLook {
  const bg = style.background ? splitColor(style.background) : null;
  const english = LEGACY_FONTS[style.font] ?? (LATIN_FONTS.some((f) => f.value === style.font) ? style.font : DEFAULT_STYLE.englishFontFamily);
  return lookOf({
    ...DEFAULT_STYLE,
    preset: 'custom',
    englishFontFamily: english,
    fontFamily: style.font === 'serif' ? '"Noto Serif Sinhala", serif' : DEFAULT_STYLE.fontFamily,
    fontWeight: style.bold ? 800 : 500,
    textColor: style.color,
    highlightColor: style.highlight ?? DEFAULT_STYLE.highlightColor,
    outlineWidth: style.outline ? 4 : 0,
    shadowOpacity: style.outline || bg ? 0 : 55,
    backgroundColor: bg?.color ?? '#000000',
    backgroundOpacity: bg?.opacity ?? 0,
    animation: style.captionMode === 'karaoke' ? 'karaoke' : LEGACY_ANIMATIONS[style.animation] ?? 'none',
    lineTransition: 'none',
  });
}

/** The studio look of a subtitle line, whether it already has one or still uses the older styles. */
export const lookFor = (style: TextStyle): SubtitleLook => style.look ?? lookFromLegacy(style);

/** A subtitle line's style as a full studio style (to save as a template, or to check for Pro). */
export function captionStyleOf(style: TextStyle): CaptionStyle {
  return {
    ...lookFor(style),
    fontSize: style.fontSize,
    alignMatrix: anchorOf(style),
    positionX: Math.round((style.x ?? 0.5) * 1000) / 10,
    positionY: Math.round(style.y * 1000) / 10,
    textAlign: style.align ?? 'center',
    behindSubject: !!style.behindSubject,
  };
}

/** Whether exporting this text needs Pro: the same rules as Caption Studio. */
export function needsPro(style: TextStyle | undefined): boolean {
  if (!style) return false;
  if (style.behindSubject) return true;
  if (style.look) return usesProStyle(style.look);
  // The older word-by-word karaoke is a Pro feature too.
  return style.captionMode === 'karaoke';
}

/** Names of the Pro features a style uses, for messages ("Karaoke, Behind the person"). */
export function proFeaturesOf(style: TextStyle | undefined): string[] {
  if (!style) return [];
  const out: string[] = [];
  const look = style.look;
  if (style.behindSubject) out.push('Behind the person');
  if (look) {
    const preset = BUILT_IN_PRESETS.find((p) => p.key === look.preset);
    if (preset && usesProStyle({ preset: preset.key })) out.push(`${preset.label} style`);
    if (look.animation === 'karaoke') out.push('Karaoke');
    if (look.animation === 'highlight') out.push('Word box');
    if (look.animation === 'tilt') out.push('Tilt motion');
    if (look.animation === 'wipe') out.push('Wipe motion');
    if (look.emphasis === 'keyword') out.push('Bigger key word');
    if (look.emphasis === 'stack') out.push('Stacked key word');
    if (look.lineTransition === 'reveal') out.push('Word reveal');
    if (look.hook && look.hook !== 'none') out.push('Hook layout');
  } else if (style.captionMode === 'karaoke') {
    out.push('Karaoke');
  }
  return out;
}

/**
 * The same style with every Pro feature swapped for the closest free one, so a Free plan can
 * export: karaoke / word box → fade, Pro motions → fade, key word off, word reveal → word fade,
 * behind the person off. A Pro preset's look stays, under its own name no longer.
 */
export function withoutPro(style: TextStyle): TextStyle {
  const next: TextStyle = { ...style, behindSubject: false };
  if (style.captionMode === 'karaoke') next.captionMode = 'line';
  if (style.look) {
    const look = { ...style.look };
    if (usesProStyle({ preset: look.preset })) look.preset = 'custom';
    if (usesProStyle({ animation: look.animation })) look.animation = 'fade';
    if (look.emphasis !== 'none') look.emphasis = 'none';
    if (look.lineTransition === 'reveal') look.lineTransition = 'cascade';
    if (look.hook && look.hook !== 'none') look.hook = 'none';
    next.look = look;
  }
  return next;
}
