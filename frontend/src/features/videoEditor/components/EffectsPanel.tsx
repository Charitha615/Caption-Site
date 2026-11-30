import { DEFAULT_JOIN, JOINS, MOTION_PRESETS, joinPartner, type Clip, type JoinType, type MotionPreset } from '../model';
import { useVideoEditorStore } from '../store';

/** Default length of the one-click fades. */
const QUICK_FADE = 0.8;

const FADES: { id: 'in' | 'out' | 'both' | 'none'; label: string }[] = [
  { id: 'in', label: 'Fade in' },
  { id: 'out', label: 'Fade out' },
  { id: 'both', label: 'Fade in & out' },
  { id: 'none', label: 'No fade' },
];

/** A small looping picture of the effect (plays on hover), using the clip's own frame when there is one. */
function EffectArt({ kind, effect, from, to }: { kind: 'motion' | 'fade' | 'join'; effect: string; from?: string; to?: string }) {
  const layer = (src: string | undefined, fallback: string) =>
    src ? <img src={src} alt="" /> : <span className={`ve-fx-fallback ${fallback}`} />;
  return (
    <span className={`ve-tile-art ve-fx-art is-${kind} fx-${effect}`} aria-hidden="true">
      {kind === 'join' ? (
        <>
          <span className="ve-fx-a">{layer(from, 'is-a')}</span>
          <span className="ve-fx-b">{layer(to, 'is-b')}</span>
          <span className="ve-fx-dip" />
        </>
      ) : (
        <span className="ve-fx-a">{layer(to, 'is-a')}</span>
      )}
    </span>
  );
}

/** One-click motion, fades and transitions between clips for the selected clip. */
export function EffectsPanel() {
  const clip = useVideoEditorStore((s) => s.clips.find((c) => c.id === s.selectedId));
  const from = useVideoEditorStore((s) => {
    const selected = s.clips.find((c) => c.id === s.selectedId);
    return selected ? joinPartner(s.clips, selected) : undefined;
  });
  const media = useVideoEditorStore((s) => s.media);
  const { addMotion, updateClip, setJoin, setJoinEverywhere } = useVideoEditorStore.getState();
  const thumbOf = (c: Clip | undefined) => (c?.mediaId ? media.find((m) => m.id === c.mediaId)?.thumb ?? (c.kind === 'image' ? media.find((m) => m.id === c.mediaId)?.url : undefined) : undefined);

  const isPicture = clip && (clip.kind === 'video' || clip.kind === 'image');
  const isVisual = clip && clip.kind !== 'audio';
  const thumb = thumbOf(clip);
  const fadeLength = clip ? Math.min(QUICK_FADE, clip.duration / 2) : QUICK_FADE;
  const fadeNow = clip ? (clip.fadeIn > 0 && clip.fadeOut > 0 ? 'both' : clip.fadeIn > 0 ? 'in' : clip.fadeOut > 0 ? 'out' : 'none') : null;
  const applyFade = (id: (typeof FADES)[number]['id']) => {
    if (!clip) return;
    updateClip(clip.id, {
      fadeIn: id === 'in' || id === 'both' ? fadeLength : 0,
      fadeOut: id === 'out' || id === 'both' ? fadeLength : 0,
    });
  };
  const pickJoin = (type: JoinType) => {
    if (!clip || !from) return;
    if (clip.join?.type === type) setJoin(clip.id, null);
    else setJoin(clip.id, { ...(clip.join ?? DEFAULT_JOIN), type });
  };

  return (
    <div className="ve-panel">
      <h2 className="ve-panel-title">Effects</h2>
      {!clip && <p className="ve-panel-hint">Select a clip on the timeline, then pick an effect. Hover a tile to see it move.</p>}

      <h3 className="ve-panel-subtitle">Zoom &amp; motion</h3>
      {!isPicture ? (
        <p className="ve-panel-hint">For video and image clips: slow zooms and pans across the whole clip.</p>
      ) : (
        <div className="ve-tile-grid">
          {MOTION_PRESETS.map((m) => (
            <button key={m.id} type="button" className="ve-tile" title={m.hint} onClick={() => addMotion(clip.id, m.id as MotionPreset)}>
              <EffectArt kind="motion" effect={m.id} to={thumb} />
              <span className="ve-tile-label">{m.label}</span>
            </button>
          ))}
        </div>
      )}

      <h3 className="ve-panel-subtitle">Fade</h3>
      {!clip ? (
        <p className="ve-panel-hint">Fades the picture (and sound) in from black or out to black.</p>
      ) : (
        <div className="ve-tile-grid">
          {FADES.map((f) => (
            <button key={f.id} type="button" className={`ve-tile ${fadeNow === f.id ? 'is-on' : ''}`} aria-pressed={fadeNow === f.id} onClick={() => applyFade(f.id)}>
              <EffectArt kind="fade" effect={`fade-${f.id}`} to={thumb} />
              <span className="ve-tile-label">{f.label}</span>
            </button>
          ))}
        </div>
      )}
      {clip && <p className="ve-panel-hint">Fine-tune the fade lengths under Fade on the right.</p>}

      <h3 className="ve-panel-subtitle">Transitions between clips</h3>
      {!clip || !isVisual ? (
        <p className="ve-panel-hint">Put two clips side by side on the same track, select the second one, then pick a transition. Or click ◇ where they meet on the timeline.</p>
      ) : !from ? (
        <p className="ve-panel-hint">This clip doesn’t start right where another clip ends. Drag it against the clip before (or close the gap) to add a transition.</p>
      ) : (
        <>
          <div className="ve-tile-grid">
            {JOINS.map((j) => (
              <button
                key={j.id}
                type="button"
                className={`ve-tile ${clip.join?.type === j.id ? 'is-on' : ''}`}
                aria-pressed={clip.join?.type === j.id}
                title={clip.join?.type === j.id ? 'Click again to remove' : undefined}
                onClick={() => pickJoin(j.id)}
              >
                <EffectArt kind="join" effect={j.id} from={thumbOf(from)} to={thumb} />
                <span className="ve-tile-label">{j.label}</span>
              </button>
            ))}
          </div>
          {clip.join && (
            <button type="button" className="ve-secondary-btn" onClick={() => setJoinEverywhere(clip.join!)}>
              Use “{JOINS.find((j) => j.id === clip.join!.type)?.label}” between every clip
            </button>
          )}
        </>
      )}
      {clip?.join && (
        <button type="button" className="ve-secondary-btn" onClick={() => setJoinEverywhere(null)}>Remove every transition between clips</button>
      )}
    </div>
  );
}
