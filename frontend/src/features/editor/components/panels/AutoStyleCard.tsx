import { Loader2, Sparkles } from 'lucide-react';
import { usePlan } from '../../../../hooks/usePlan';
import { useCaptionStore } from '../../../../stores/editor/captionStore';
import { useEditorProjectStore } from '../../../../stores/editor/editorProjectStore';
import { useVideoStore } from '../../../../stores/editor/videoStore';
import { useToastStore } from '../../../../stores/toastStore';
import { framesOfVideo } from '../../../../utils/videoFrames';
import { aiErrorMessage } from '../../../videoEditor/ai/aiService';
import { useTaskState } from '../../../videoEditor/tasks';
import { NO_PICTURE_NOTE, PHASE_LABELS, autoStyle, type AutoStylePhase } from '../../services/autoStyle';
import { autoStyleSummary } from '../../utils/autoStyle';
import { keyWordFromMeta } from '../../utils/keyword';

/** Whether the finished video is taller than wide. */
function isPortrait(): boolean {
  const { aspect } = useCaptionStore.getState().canvas;
  const { videoWidth, videoHeight } = useVideoStore.getState();
  const [w, h] = aspect === 'source' ? [videoWidth, videoHeight] : (aspect.split(':').map(Number) as [number, number]);
  return h > w;
}

/** One click: AI reviews the captions and the picture, and styles every caption (one undo step). */
export function AutoStyleCard() {
  const plan = usePlan();
  const isDemo = useEditorProjectStore((s) => s.isDemo);
  const hasText = useCaptionStore((s) => s.captions.some((c) => c.text.trim()));
  // Kept outside the panel, so switching tabs while it runs doesn't lose it.
  const [phase, setPhase] = useTaskState<AutoStylePhase | null>('studio.autostyle', null);
  const locked = plan.known && !(plan.features.editor_ai && plan.features.premium_styles);

  const start = async () => {
    const { addToast } = useToastStore.getState();
    const { videoUrl } = useVideoStore.getState();
    try {
      const result = await autoStyle({
        lines: useCaptionStore.getState().captions.map((c) => ({ id: c.id, start: c.start, end: c.end, text: c.text, keyWord: keyWordFromMeta(c.meta) })),
        portrait: isPortrait(),
        grab: async (times) => (videoUrl ? framesOfVideo(videoUrl, times) : []),
        onPhase: setPhase,
      });
      if (!useCaptionStore.getState().applyAutoStyle(result)) {
        addToast({ type: 'info', message: 'These captions are no longer open, so nothing was styled.' });
        return;
      }
      addToast({
        type: result.sawVideo ? 'success' : 'warning',
        title: 'Video styled',
        message: `${autoStyleSummary(result)} ${result.sawVideo ? '' : `${NO_PICTURE_NOTE} `}Play it to check, then Export. Undo with Ctrl+Z.`,
        duration: 10_000,
      });
    } catch (err) {
      addToast({ type: 'error', message: await aiErrorMessage(err) });
    } finally {
      setPhase(null);
    }
  };

  return (
    <div className="ed-inspector-block">
      <button
        type="button"
        className="ed-btn is-primary"
        disabled={phase !== null || locked || isDemo || !hasText}
        title={locked ? 'Auto-style is part of Pro' : isDemo ? 'Not available in demo mode' : 'Styles every caption to suit the video'}
        onClick={() => void start()}
      >
        {phase ? <Loader2 size={15} className="ed-spin" aria-hidden="true" /> : <Sparkles size={15} aria-hidden="true" />} Auto-style video
        {locked && <span className="ed-pro-badge">Pro</span>}
      </button>
      <p className="ed-help" aria-live="polite">
        {phase
          ? PHASE_LABELS[phase]
          : 'Correct the words first. AI then reads the captions and a few small pictures of your video, picks matching styles and highlights prices, names and other key details.'}
      </p>
    </div>
  );
}
