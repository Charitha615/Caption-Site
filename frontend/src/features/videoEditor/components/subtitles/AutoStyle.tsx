import { Sparkles } from 'lucide-react';
import { usePlan } from '../../../../hooks/usePlan';
import { useToastStore } from '../../../../stores/toastStore';
import { NO_PICTURE_NOTE, PHASE_LABELS, autoStyle, type AutoStylePhase } from '../../../editor/services/autoStyle';
import { autoStyleSummary } from '../../../editor/utils/autoStyle';
import { ensureEditorFonts } from '../../../editor/model/fonts';
import { framesOfTimeline } from '../../ai/timelineFrames';
import { ASPECTS, clipEnd, type Clip } from '../../model';
import { useVideoEditorStore } from '../../store';
import { textPatchOf } from '../../subtitleLook';
import { awayAction, useTaskState } from '../../tasks';
import { Spin, useTask } from '../aiToolsShared';

/** One click: AI reviews the captions and the picture, and styles every line of the track (one undo step). */
export function AutoStyle({ lines }: { lines: Clip[] }) {
  const plan = usePlan();
  const { busy, run } = useTask('subs.autostyle');
  const [phase, setPhase] = useTaskState<AutoStylePhase>('subs.autostyle.phase', 'looking');
  const addToast = useToastStore((s) => s.addToast);
  const locked = plan.known && !(plan.features.editor_ai && plan.features.premium_styles);

  const start = () => run('autoStyle', async () => {
    const s = useVideoEditorStore.getState();
    s.setPlaying(false);
    ensureEditorFonts();
    const result = await autoStyle({
      lines: lines.map((c) => ({ id: c.id, start: c.start, end: clipEnd(c), text: c.text ?? '', keyWord: c.keyWord })),
      portrait: (ASPECTS.find((a) => a.value === s.aspect)?.ratio ?? 1) < 1,
      grab: (times) => framesOfTimeline(s, times),
      onPhase: setPhase,
    });
    const changed = useVideoEditorStore.getState().styleEachLine(result.lines.map((l) => ({ id: l.id, style: textPatchOf(l.style), keyWord: l.keyWord })));
    if (!changed) {
      addToast({ type: 'info', message: 'These subtitles are no longer on the timeline, so nothing was styled.', action: awayAction() });
      return;
    }
    addToast({
      type: result.sawVideo ? 'success' : 'warning',
      title: 'Video styled',
      message: `${autoStyleSummary(result)} ${result.sawVideo ? '' : `${NO_PICTURE_NOTE} `}Play it to check, then Export. Undo with Ctrl+Z.`,
      duration: 10_000,
      action: awayAction(),
    });
  });

  return (
    <div className="ve-autostyle">
      <button
        type="button"
        className="ve-export"
        disabled={busy !== null || locked || !lines.some((c) => c.text?.trim())}
        title={locked ? 'Auto-style is part of Pro' : 'Styles every line to suit the video'}
        onClick={() => void start()}
      >
        <Spin on={busy !== null} icon={<Sparkles size={16} aria-hidden="true" />} /> Auto-style
        {locked && <span className="ve-pro-badge">Pro</span>}
      </button>
      <p className="ve-panel-hint" aria-live="polite">
        {busy !== null
          ? PHASE_LABELS[phase]
          : 'Correct the words first. AI then reads the lines and a few small pictures of your video, picks matching styles and highlights prices, names and other key details.'}
      </p>
    </div>
  );
}
