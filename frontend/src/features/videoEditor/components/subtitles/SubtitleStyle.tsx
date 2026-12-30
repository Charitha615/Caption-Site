import { useEffect, useMemo, useState } from 'react';
import { AlignCenter, AlignLeft, AlignRight, Check, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { usePlan } from '../../../../hooks/usePlan';
import { PRO_ANIMATIONS, usesProStyle } from '../../../../config/pricing';
import { useTemplateStore } from '../../../../stores/editor/templateStore';
import { useToastStore } from '../../../../stores/toastStore';
import { apiErrorMessage } from '../../../../services/exportService';
import { loadSubjectSegmenter } from '../../../../utils/subjectMask';
import { CaptionBox } from '../../../editor/components/player/CaptionBox';
import { FONT_WEIGHTS, LATIN_FONTS, SINHALA_FONTS, ensureEditorFonts } from '../../../editor/model/fonts';
import { ALIGN_POSITIONS, ANIMATIONS, LAYOUT_TEMPLATES, applyPresetLook } from '../../../editor/model/presets';
import { HOOKS, hookOffFor } from '../../../editor/utils/hook';
import { sanitizeStyle, toHex } from '../../../editor/utils/captionStyle';
import type { AlignMatrix, CaptionStyle } from '../../../editor/model/types';
import type { Clip, SubtitleLook, TextStyle } from '../../model';
import { useVideoEditorStore, type StylePatch } from '../../store';
import { BUILT_IN_PRESETS, anchorOf, captionStyleOf, lookFor, placeOf, presetStyle, studioBase, textPatchOf } from '../../subtitleLook';
import { Section, Slider } from '../ui';

const MATRIX: AlignMatrix[] = ['top-left', 'top-center', 'top-right', 'mid-left', 'center', 'mid-right', 'bottom-left', 'bottom-center', 'bottom-right'];

/** The look "behind the person" switches on: big, heavy, outlined and bright, around head height (as in Caption Studio). */
const BEHIND_LOOK: Partial<CaptionStyle> = {
  fontSize: 120, fontWeight: 900, textColor: '#FACC15', outlineColor: '#000000', outlineWidth: 6, textTransform: 'uppercase',
  backgroundOpacity: 0, alignMatrix: 'center', positionX: 50, positionY: 30, maxWidth: 92, textAlign: 'center',
};

/** Thumbnails show text at ~15 px so long samples fit, keeping each preset's look. */
const previewScale = (style: CaptionStyle) => Math.min(0.3, 15 / Math.max(1, style.fontSize)) * (style.hook && style.hook !== 'none' ? 0.55 : style.emphasis === 'stack' ? 0.7 : 1);

function PresetTile({ label, description, sample, style, selected, pro, onApply, onDelete }: {
  label: string; description: string; sample: string; style: CaptionStyle; selected: boolean; pro: boolean; onApply: () => void; onDelete?: () => void;
}) {
  return (
    <div className={`ve-preset ${selected ? 'is-on' : ''}`}>
      <button type="button" className="ve-tile" aria-pressed={selected} onClick={onApply} title={pro ? `${description} Exporting this style needs Pro.` : description}>
        <span className="ve-tile-art ve-preset-art" aria-hidden="true">
          <CaptionBox caption={{ text: sample, start: 0, end: 1, language: 'mixed' }} style={{ ...style, maxWidth: 100, animation: 'none' }} scale={previewScale(style)} animate={false} />
        </span>
        <span className="ve-tile-label">
          {label}
          {pro && <span className="ve-pro-badge">Pro</span>}
          {selected && <Check size={12} aria-hidden="true" />}
        </span>
        <span className="ve-tile-desc">{description}</span>
      </button>
      {onDelete && (
        <button type="button" className="ve-icon-btn ve-preset-delete" onClick={onDelete} aria-label={`Delete ${label}`} title="Delete preset">
          <Trash2 size={12} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

function Colour({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="ve-field is-inline ve-colour">
      <input type="color" value={toHex(value)} onChange={(e) => onChange(e.target.value)} aria-label={label} />
      <span>{label}</span>
    </label>
  );
}

function Chips<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: Array<{ value: T; label: React.ReactNode; hint?: string; pro?: boolean; aria?: string }>; onChange: (v: T) => void;
}) {
  return (
    <div className="ve-chips" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" className={value === o.value ? 'is-on' : ''} aria-pressed={value === o.value} aria-label={o.aria} title={o.hint} onClick={() => onChange(o.value)}>
          {o.label}{o.pro && <span className="ve-pro-badge">Pro</span>}
        </button>
      ))}
    </div>
  );
}

/** The style most captions of the track share (the "project style"; captions that differ have their own). */
function trackStyle(lines: Clip[]): TextStyle {
  const counts = new Map<string, { n: number; style: TextStyle }>();
  for (const c of lines) {
    const key = JSON.stringify(captionStyleOf(c.style!));
    const hit = counts.get(key) ?? { n: 0, style: c.style! };
    hit.n++;
    counts.set(key, hit);
  }
  return [...counts.values()].sort((a, b) => b.n - a.n)[0]!.style;
}

/** How many style properties a caption has of its own (compared with the track's style). */
function ownProperties(line: TextStyle, track: TextStyle): number {
  const a = captionStyleOf(line) as unknown as Record<string, unknown>;
  const b = captionStyleOf(track) as unknown as Record<string, unknown>;
  return Object.keys(a).filter((k) => a[k] !== b[k]).length;
}

/**
 * Subtitle styles, one to one with Caption Studio: Styles (presets, behind the person, your
 * templates), Templates (motion and layout) and every style control in the same order with the
 * same names. Applies to all captions of the track or to the selected caption. Free plans can try
 * Pro styles; exporting them needs Pro (the export says so).
 */
export function SubtitleStyle({ trackId, lines }: { trackId: string; lines: Clip[] }) {
  const selectedId = useVideoEditorStore((s) => s.selectedId);
  const selected = lines.find((c) => c.id === selectedId) ?? null;
  const [scope, setScope] = useState<'all' | 'caption'>('all');
  const target = scope === 'caption' && selected ? selected : null;
  const shared = useMemo(() => trackStyle(lines), [lines]);
  const current = target ? target.style! : shared;
  const value = captionStyleOf(current);
  const plan = usePlan();
  const proLocked = plan.known && !plan.features.premium_styles;
  const addToast = useToastStore((s) => s.addToast);
  const templates = useTemplateStore((s) => s.templates);
  const templatesStatus = useTemplateStore((s) => s.status);
  const templatesError = useTemplateStore((s) => s.error);
  const myTemplates = useMemo(() => templates.filter((t) => !t.is_system), [templates]);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const overrides = selected ? ownProperties(selected.style!, shared) : 0;

  useEffect(() => {
    ensureEditorFonts();
    void useTemplateStore.getState().load();
  }, []);

  /** Changes the chosen captions (each keeps the rest of its own style); `key` merges a slider drag into one undo step. */
  const apply = (patch: StylePatch, key?: string) => {
    const withBase: StylePatch = (s) => ({ ...studioBase(s), ...(typeof patch === 'function' ? patch(s) : patch) });
    const store = useVideoEditorStore.getState();
    if (target) store.styleLines([target.id], withBase, key);
    else store.styleSubtitles(withBase, trackId, key);
  };
  /** One studio style property, as the studio's controls set it. */
  const set = <K extends keyof CaptionStyle>(k: K, v: CaptionStyle[K]) => {
    if (k === 'fontSize' || k === 'positionX' || k === 'positionY' || k === 'textAlign' || k === 'alignMatrix') {
      apply(placeOf({ [k]: v } as Partial<CaptionStyle>), k);
    } else if (k === 'behindSubject') {
      apply({ behindSubject: v as boolean });
    } else {
      apply((s) => ({ look: { ...lookFor(s), [k]: v, ...hookOffFor(k) } as SubtitleLook }), k);
    }
  };
  /** Several studio properties at once (layouts, the position matrix). */
  const setMany = (patch: Partial<CaptionStyle>) => apply((s) => textPatchOf({ ...captionStyleOf(s), ...patch }));

  const applyPreset = (key: string) => {
    const preset = BUILT_IN_PRESETS.find((p) => p.key === key);
    apply((s) => textPatchOf(presetStyle(key, captionStyleOf(s)), { keepPlace: !preset?.layout }));
  };

  const setBehind = (on: boolean) => {
    if (on) {
      void loadSubjectSegmenter().catch(() => addToast({ type: 'error', message: 'Could not load person detection in this browser. Try Chrome or Edge.' }));
      setMany({ ...BEHIND_LOOK, behindSubject: true });
    } else {
      apply({ behindSubject: false });
    }
  };

  const saveTemplate = async () => {
    setSaving(true);
    try {
      const t = await useTemplateStore.getState().save(name.trim() || `My style ${myTemplates.length + 1}`, { ...captionStyleOf(shared) });
      useVideoEditorStore.getState().styleSubtitles((s) => ({ look: { ...lookFor(s), preset: `template:${t.uuid}` } }), trackId);
      setName('');
    } catch (err) {
      addToast({ type: 'error', message: apiErrorMessage(err, 'Could not save template.') });
    } finally {
      setSaving(false);
    }
  };

  const proBadge = proLocked ? <span className="ve-pro-badge" title="Exporting this needs Pro">Pro</span> : null;
  const animation = value.animation;
  const hookOn = !!value.hook && value.hook !== 'none';

  return (
    <>
      {/* ——— Styles (Caption Studio: Styles tab) ——— */}
      <div className="ve-field">
        <span>Apply presets to</span>
        <Chips<'all' | 'caption'>
          label="Preset scope"
          value={scope}
          onChange={setScope}
          options={[{ value: 'all', label: 'All captions' }, { value: 'caption', label: 'Selected caption' }]}
        />
        {scope === 'caption' && !selected && <p className="ve-panel-hint">Select a caption first — until then presets apply to all.</p>}
        {selected && overrides > 0 && (
          <div className="ve-sub-override">
            <span>
              Caption {lines.indexOf(selected) + 1} has {overrides} custom style {overrides === 1 ? 'property' : 'properties'}
              {scope === 'all' ? ' that override the project style.' : '.'}
            </span>
            <button type="button" className="ve-link-btn" onClick={() => useVideoEditorStore.getState().styleLines([selected.id], { ...shared })}>
              <RotateCcw size={12} aria-hidden="true" /> Reset
            </button>
          </div>
        )}
      </div>

      <label className="ve-behind" title={proLocked ? 'Exporting this needs Pro' : 'Captions go behind the person in the video'}>
        <input type="checkbox" checked={!!current.behindSubject} onChange={(e) => setBehind(e.target.checked)} />
        <span>
          <b>Behind the person</b> {proBadge}
          <small>Big outlined captions that sit behind you. Works best with one person in the shot.</small>
        </span>
      </label>

      <div className="ve-tile-grid">
        {BUILT_IN_PRESETS.map((p) => (
          <PresetTile
            key={p.key}
            label={p.label}
            description={p.description}
            sample={p.sample}
            style={applyPresetLook(value, p.key, p.look)}
            selected={value.preset === p.key}
            pro={proLocked && usesProStyle({ ...p.look, preset: p.key })}
            onApply={() => applyPreset(p.key)}
          />
        ))}
      </div>

      <div className="ve-field">
        <span>My templates</span>
        <p className="ve-panel-hint">Saved to your account — reuse them in any project and when exporting.</p>
        {templatesStatus === 'error' ? (
          <p className="ve-panel-hint">{templatesError}</p>
        ) : myTemplates.length > 0 && (
          <div className="ve-tile-grid">
            {myTemplates.map((t) => {
              const style = sanitizeStyle(t.style);
              return (
                <PresetTile
                  key={t.uuid}
                  label={t.name}
                  description={t.description ?? 'Custom template'}
                  sample={t.preview_text || 'මගේ style · My style'}
                  style={style}
                  selected={value.preset === `template:${t.uuid}`}
                  pro={false}
                  onApply={() => apply(() => textPatchOf({ ...style, preset: `template:${t.uuid}` }))}
                  onDelete={() => {
                    if (window.confirm(`Delete template “${t.name}”?`)) {
                      void useTemplateStore.getState().remove(t.uuid).catch((err) => addToast({ type: 'error', message: apiErrorMessage(err) }));
                    }
                  }}
                />
              );
            })}
          </div>
        )}
        <form
          className="ve-field-row"
          onSubmit={(e) => {
            e.preventDefault();
            void saveTemplate();
          }}
        >
          <input className="ve-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Save project style as template…" aria-label="New template name" maxLength={120} />
          <button type="submit" className="ve-secondary-btn is-sm" disabled={saving}><Plus size={13} aria-hidden="true" /> Save</button>
        </form>
      </div>

      {/* ——— Templates (Caption Studio: Templates tab) ——— */}
      <Section title="Motion">
        <div className="ve-option-list ve-motion-list" role="group" aria-label="Motion">
          {ANIMATIONS.map((a) => {
            const on = animation === a.id;
            return (
              <button key={a.id} type="button" className={on ? 'is-on' : ''} aria-pressed={on} onClick={() => set('animation', a.id)}>
                <b>{a.label}</b>
                {a.timed && <span className="ve-pill">word-timed</span>}
                {proLocked && PRO_ANIMATIONS.includes(a.id) && <span className="ve-pro-badge" title="Exporting this motion needs Pro">Pro</span>}
                {on && <Check size={13} aria-hidden="true" />}
                <small>{a.description}</small>
              </button>
            );
          })}
        </div>
      </Section>

      <Section title="Layout">
        <div className="ve-option-list ve-motion-list" role="group" aria-label="Layout">
          {LAYOUT_TEMPLATES.map((t) => {
            const on = value.alignMatrix === t.patch.alignMatrix && value.positionY === t.patch.positionY && value.positionX === t.patch.positionX;
            return (
              <button key={t.key} type="button" className={on ? 'is-on' : ''} aria-pressed={on} onClick={() => setMany(t.patch)}>
                <b>{t.label}</b>
                {on && <Check size={13} aria-hidden="true" />}
                <small>{t.description}</small>
              </button>
            );
          })}
        </div>
      </Section>

      {/* ——— Style controls (Caption Studio: properties panel), same order and names ——— */}
      <Section title="Typography">
        <label className="ve-field">
          <span>Font (English)</span>
          <select className="ve-select" value={value.englishFontFamily} onChange={(e) => set('englishFontFamily', e.target.value)}>
            {LATIN_FONTS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
          </select>
        </label>
        <label className="ve-field">
          <span>Font (සිංහල)</span>
          <select className="ve-select" value={value.fontFamily} onChange={(e) => set('fontFamily', e.target.value)}>
            {SINHALA_FONTS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
          </select>
        </label>
        <Slider label="Font size" value={value.fontSize} min={16} max={160} format={(v) => `${v}px`} onChange={(v) => set('fontSize', v)} />
        <label className="ve-field">
          <span>Font weight</span>
          <select className="ve-select" value={value.fontWeight} onChange={(e) => set('fontWeight', Number(e.target.value))}>
            {FONT_WEIGHTS.map((w) => <option key={w.value} value={w.value}>{w.value} · {w.label}</option>)}
          </select>
        </label>
        <div className="ve-field">
          <span>Style</span>
          <Chips<CaptionStyle['fontStyle']>
            label="Font style"
            value={value.fontStyle}
            onChange={(v) => set('fontStyle', v)}
            options={[{ value: 'normal', label: 'Normal' }, { value: 'italic', label: <em>Italic</em>, aria: 'Italic' }]}
          />
        </div>
        <Slider label="Line height" value={value.lineHeight} min={0.9} max={2.2} step={0.05} format={(v) => v.toFixed(2)} onChange={(v) => set('lineHeight', v)} />
        <Slider label="Letter spacing" value={value.letterSpacing} min={-4} max={12} step={0.5} format={(v) => `${v}px`} onChange={(v) => set('letterSpacing', v)} />
      </Section>

      <Section title="Letter case">
        <Chips<CaptionStyle['textTransform']>
          label="Letter case"
          value={value.textTransform}
          onChange={(v) => set('textTransform', v)}
          options={[{ value: 'none', label: 'As typed' }, { value: 'uppercase', label: 'ENGLISH CAPS', hint: 'Capitalises English letters; Sinhala is unchanged' }]}
        />
      </Section>

      <Section title="Hook layout">
        {proBadge}
        <Chips<NonNullable<CaptionStyle['hook']>>
          label="Hook layout"
          value={value.hook ?? 'none'}
          onChange={(v) => set('hook', v)}
          options={[{ value: 'none', label: 'Off' }, ...HOOKS.map((h) => ({ value: h.key, label: h.label }))]}
        />
        <p className="ve-panel-hint">Words stack up like a poster as they are spoken. Picking a motion, line in / out or key word turns it off.</p>
      </Section>

      <Section title="Line in / out">
        <Chips<CaptionStyle['lineTransition']>
          label="Line in and out"
          value={value.lineTransition}
          onChange={(v) => set('lineTransition', v)}
          options={[
            { value: 'none', label: 'Instant' },
            { value: 'cascade', label: 'Word fade', hint: 'Words fade in first to last, then fade out last to first' },
            { value: 'reveal', label: 'Word reveal', hint: 'Each word appears as it is spoken', pro: proLocked },
          ]}
        />
      </Section>

      <Section title="Key word">
        {proBadge}
        <Chips<CaptionStyle['emphasis']>
          label="Key word"
          value={value.emphasis}
          onChange={(v) => set('emphasis', v)}
          options={[
            { value: 'none', label: 'Off' },
            { value: 'keyword', label: 'Bigger word', hint: 'The longest word of each caption is bigger and coloured' },
            { value: 'stack', label: 'Stacked', hint: 'The key word on a line of its own, big; the rest small around it' },
          ]}
        />
        {value.emphasis !== 'none' && (
          <>
            <Colour label="Key word colour" value={value.emphasisColor} onChange={(v) => set('emphasisColor', v)} />
            <Slider label="Key word size" value={value.emphasisScale} min={100} max={250} step={5} format={(v) => `${v}%`} onChange={(v) => set('emphasisScale', v)} />
          </>
        )}
        {value.emphasis !== 'none' && animation === 'typewriter' && <p className="ve-panel-hint">The typewriter animation shows no key word.</p>}
      </Section>

      <Section title="Colour & stroke">
        <div className="ve-field-row is-wrap">
          <Colour label="Text" value={value.textColor} onChange={(v) => set('textColor', v)} />
          <Colour label="Highlight" value={value.highlightColor} onChange={(v) => set('highlightColor', v)} />
          {(animation === 'highlight' || hookOn) && <Colour label="Text in box" value={value.highlightTextColor} onChange={(v) => set('highlightTextColor', v)} />}
          {hookOn && <Colour label="Big word" value={value.emphasisColor} onChange={(v) => set('emphasisColor', v)} />}
        </div>
        {(animation === 'karaoke' || animation === 'highlight') && (
          <Slider label="Spoken word zoom" value={value.activeWordScale} min={100} max={150} format={(v) => `${v}%`} onChange={(v) => set('activeWordScale', v)} />
        )}
        <Colour label="Stroke" value={value.outlineColor} onChange={(v) => set('outlineColor', v)} />
        <Slider label="Stroke width" value={value.outlineWidth} min={0} max={20} step={0.5} format={(v) => `${v}px`} onChange={(v) => set('outlineWidth', v)} />
      </Section>

      <Section title="Shadow" defaultOpen={false}>
        <Colour label="Colour" value={value.shadowColor} onChange={(v) => set('shadowColor', v)} />
        <Slider label="Opacity" value={value.shadowOpacity} min={0} max={100} format={(v) => `${v}%`} onChange={(v) => set('shadowOpacity', v)} />
        <Slider label="Blur" value={value.shadowBlur} min={0} max={40} format={(v) => `${v}px`} onChange={(v) => set('shadowBlur', v)} />
        <Slider label="Offset X" value={value.shadowOffsetX} min={-20} max={20} format={(v) => `${v}px`} onChange={(v) => set('shadowOffsetX', v)} />
        <Slider label="Offset Y" value={value.shadowOffsetY} min={-20} max={20} format={(v) => `${v}px`} onChange={(v) => set('shadowOffsetY', v)} />
      </Section>

      <Section title="Background">
        <Colour label="Colour" value={value.backgroundColor} onChange={(v) => set('backgroundColor', v)} />
        <Slider label="Opacity" value={value.backgroundOpacity} min={0} max={100} format={(v) => `${v}%`} onChange={(v) => set('backgroundOpacity', v)} />
        <Slider label="Radius" value={value.borderRadius} min={0} max={60} format={(v) => `${v}px`} onChange={(v) => set('borderRadius', v)} />
        <Slider label="Padding" value={value.padding} min={0} max={60} format={(v) => `${v}px`} onChange={(v) => set('padding', v)} />
      </Section>

      <Section title="Alignment & position">
        <div className="ve-position-grid" role="radiogroup" aria-label="Anchor position">
          {MATRIX.map((m) => {
            const on = anchorOf(current) === m;
            const side = m.endsWith('left') ? 'left' : m.endsWith('right') ? 'right' : 'center';
            return (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={ALIGN_POSITIONS[m].label}
                title={ALIGN_POSITIONS[m].label}
                className={on ? 'is-on' : ''}
                onClick={() => setMany({ alignMatrix: m, positionX: ALIGN_POSITIONS[m].x, positionY: ALIGN_POSITIONS[m].y, textAlign: side })}
              >
                <span className={`ve-position-mark is-${side}`} aria-hidden="true" />
              </button>
            );
          })}
        </div>
        <Chips<CaptionStyle['textAlign']>
          label="Text alignment"
          value={value.textAlign}
          onChange={(v) => set('textAlign', v)}
          options={[
            { value: 'left', label: <AlignLeft size={14} aria-hidden="true" />, aria: 'Align left', hint: 'Align left' },
            { value: 'center', label: <AlignCenter size={14} aria-hidden="true" />, aria: 'Align center', hint: 'Align center' },
            { value: 'right', label: <AlignRight size={14} aria-hidden="true" />, aria: 'Align right', hint: 'Align right' },
          ]}
        />
        <p className="ve-panel-hint">Tip: drag the caption on the video to place it.</p>
        <Slider label="Position X" value={value.positionX} min={0} max={100} step={0.5} format={(v) => `${v}%`} onChange={(v) => set('positionX', v)} />
        <Slider label="Position Y" value={value.positionY} min={0} max={100} step={0.5} format={(v) => `${v}%`} onChange={(v) => set('positionY', v)} />
        <Slider label="Max width" value={value.maxWidth} min={20} max={100} format={(v) => `${v}%`} onChange={(v) => set('maxWidth', v)} />
      </Section>

      <Section title="Animation">
        <label className="ve-field">
          <span>Entrance & emphasis</span>
          <select className="ve-select" value={animation} onChange={(e) => set('animation', e.target.value as CaptionStyle['animation'])}>
            {ANIMATIONS.map((a) => <option key={a.id} value={a.id}>{a.label} — {a.description}</option>)}
          </select>
        </label>
      </Section>
    </>
  );
}
