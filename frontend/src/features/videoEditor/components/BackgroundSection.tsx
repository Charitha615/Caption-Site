import { Wand2 } from 'lucide-react';
import { ASPECTS, DEFAULT_BLUR_BACKDROP, mismatchesFrame, type Backdrop, type Clip, type MediaItem } from '../model';
import { matchingColourBackdrop } from '../backdrop';
import { useVideoEditorStore, type ClipPatch } from '../store';
import { Section, Slider } from './ui';

const pct = (v: number) => `${Math.round(v * 100)}%`;

const KINDS: { id: Backdrop['kind'] | 'none'; label: string; title: string }[] = [
  { id: 'none', label: 'None', title: 'Black bars' },
  { id: 'blur', label: 'Blur', title: 'A blurred, darker copy of this clip fills the bars (auto)' },
  { id: 'color', label: 'Colour', title: 'A colour or gradient, picked to match the video or your own' },
  { id: 'image', label: 'Picture', title: 'A picture from your media' },
];

/**
 * What fills the bars around a video or picture that doesn't cover the frame (a 9:16 phone video in a
 * 16:9 project, say): nothing, a blurred copy of itself, a colour or gradient, or a picture.
 */
export function BackgroundSection({ clip, item, media, set }: { clip: Clip; item: MediaItem | undefined; media: MediaItem[]; set: (patch: ClipPatch) => void }) {
  const aspect = useVideoEditorStore((s) => s.aspect);
  const frameRatio = ASPECTS.find((a) => a.value === aspect)!.ratio;
  const backdrop = clip.backdrop;
  const showsBars = clip.transform.fit === 'contain' && mismatchesFrame(clip, item, frameRatio);
  const covered = !showsBars && clip.transform.scale >= 1 && (clip.transform.fit === 'cover' || !mismatchesFrame(clip, item, frameRatio));
  const pictures = media.filter((m) => m.kind === 'image' && m.id !== clip.mediaId);

  const choose = (kind: Backdrop['kind'] | 'none') => {
    if (kind === (backdrop?.kind ?? 'none')) return;
    if (kind === 'none') set({ backdrop: null });
    else if (kind === 'blur') set({ backdrop: { ...DEFAULT_BLUR_BACKDROP } });
    else if (kind === 'color') set({ backdrop: matchingColourBackdrop(clip, item, frameRatio) });
    else set({ backdrop: { kind: 'image', mediaId: pictures[0]?.id ?? '', blur: 0, dim: 0.15 } });
  };

  return (
    <Section title="Background" defaultOpen={!!backdrop || showsBars} onReset={backdrop ? () => set({ backdrop: null }) : undefined}>
      <div className="ve-chips" role="radiogroup" aria-label="Background">
        {KINDS.map((k) => {
          const on = (backdrop?.kind ?? 'none') === k.id;
          return (
            <button key={k.id} type="button" role="radio" aria-checked={on} className={on ? 'is-on' : ''} title={k.title} onClick={() => choose(k.id)}>
              {k.label}
            </button>
          );
        })}
      </div>

      {backdrop?.kind === 'blur' && (
        <>
          <Slider label="Blur" value={backdrop.blur} min={0.1} max={1} step={0.05} format={pct} onChange={(v) => set({ backdrop: { ...backdrop, blur: v } })} />
          <Slider label="Darken" value={backdrop.dim} min={0} max={0.8} step={0.05} format={pct} onChange={(v) => set({ backdrop: { ...backdrop, dim: v } })} />
        </>
      )}

      {backdrop?.kind === 'color' && (
        <>
          <div className="ve-field-row">
            <label className="ve-field is-inline">
              <span>{backdrop.fill.to ? 'From' : 'Colour'}</span>
              <input type="color" value={backdrop.fill.from} onChange={(e) => set({ backdrop: { ...backdrop, fill: { ...backdrop.fill, from: e.target.value } } })} />
            </label>
            {backdrop.fill.to && (
              <label className="ve-field is-inline">
                <span>To</span>
                <input type="color" value={backdrop.fill.to} onChange={(e) => set({ backdrop: { ...backdrop, fill: { ...backdrop.fill, to: e.target.value } } })} />
              </label>
            )}
            <label className="ve-field is-inline">
              <input type="checkbox" checked={!!backdrop.fill.to} onChange={(e) => set({ backdrop: { ...backdrop, fill: { ...backdrop.fill, to: e.target.checked ? '#0b0f19' : null } } })} />
              <span>Gradient</span>
            </label>
          </div>
          <button type="button" className="ve-secondary-btn" onClick={() => set({ backdrop: matchingColourBackdrop(clip, item, frameRatio) })} title="Pick colours from the edges of the frame under the playhead">
            <Wand2 size={14} aria-hidden="true" /> Match video
          </button>
        </>
      )}

      {backdrop?.kind === 'image' && (
        pictures.length === 0 ? (
          <p className="ve-panel-hint">Add a picture in Media first, then pick it here.</p>
        ) : (
          <>
            <label className="ve-field">
              <span>Picture</span>
              <select className="ve-select" value={backdrop.mediaId} onChange={(e) => set({ backdrop: { ...backdrop, mediaId: e.target.value } })}>
                {!pictures.some((p) => p.id === backdrop.mediaId) && <option value="">Choose a picture…</option>}
                {pictures.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <Slider label="Blur" value={backdrop.blur} min={0} max={1} step={0.05} format={(v) => (v === 0 ? 'Sharp' : pct(v))} onChange={(v) => set({ backdrop: { ...backdrop, blur: v } })} />
            <Slider label="Darken" value={backdrop.dim} min={0} max={0.8} step={0.05} format={pct} onChange={(v) => set({ backdrop: { ...backdrop, dim: v } })} />
          </>
        )
      )}

      <p className="ve-panel-hint">
        {covered
          ? 'This clip fills the whole frame, so the background is hidden. It shows when the clip has bars (Fit) or is made smaller.'
          : 'Fills the bars around the clip, so a 9:16 phone video looks good in a 16:9 frame (and the other way round). Changing the frame shape adds a blurred background automatically.'}
      </p>
    </Section>
  );
}
