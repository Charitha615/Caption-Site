import { aiService } from '../../videoEditor/ai/aiService';
import type { StillFrame } from '../../../utils/videoFrames';
import { frameTimes, planAutoStyle, type AutoStyleLine, type AutoStylePlan } from '../utils/autoStyle';

export type AutoStylePhase = 'looking' | 'choosing';

export const PHASE_LABELS: Record<AutoStylePhase, string> = {
  looking: 'Looking at the video…',
  choosing: 'Reading the captions and choosing styles…',
};

/** Shown when the video's picture could not be read, so only the words were judged. */
export const NO_PICTURE_NOTE = 'The picture could not be read, so styles were chosen from the words only: check that no caption covers a face.';

/**
 * Reviews the captions with a few stills of the video and returns a style for every one. Still works
 * from the words alone when the picture can't be read (`sawVideo` false). Lines without text are left out.
 */
export async function autoStyle(opts: {
  lines: AutoStyleLine[];
  portrait: boolean;
  grab: (times: number[]) => Promise<StillFrame[]>;
  onPhase: (phase: AutoStylePhase) => void;
}): Promise<AutoStylePlan & { sawVideo: boolean }> {
  const lines = opts.lines.filter((l) => l.text.trim()).sort((a, b) => a.start - b.start);
  opts.onPhase('looking');
  let frames: StillFrame[] = [];
  try {
    frames = (await opts.grab(frameTimes(lines))).filter((f) => f.image);
  } catch {
    frames = [];
  }
  opts.onPhase('choosing');
  const review = await aiService.autoStyle(lines.map(({ start, end, text }) => ({ start, end, text })), frames);
  return { ...planAutoStyle(lines, review, frames.map((f) => f.time), { portrait: opts.portrait }), sawVideo: frames.length > 0 };
}
