import { useEffect, useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { useToastStore } from '../../../stores/toastStore';
import { ACCEPTED_FONTS, loadFontFile } from '../customFonts';
import { filterCss, FILTER_PRESETS } from '../filters';
import { DEFAULT_SHAPE, DEFAULT_TICKER, fontCss, isProShape, type Fill, type ShapeStyle, type TextStyle, type TickerStyle } from '../model';
import { traceShape } from '../shapes';
import { useVideoEditorStore } from '../store';
import { usePlan } from '../../../hooks/usePlan';
import { loadSubjectSegmenter } from '../../../utils/subjectMask';

/* ---------- Text ---------- */

const TEXT_PRESETS: { label: string; text: string; sample: string; style: Partial<TextStyle>; watermark?: number }[] = [
  // Pro: big outlined text drawn behind the person in the video.
  { label: 'Behind me', text: 'BIG IDEA', sample: 'BEHIND', style: { fontSize: 200, y: 0.3, font: 'impact', color: '#facc15', outline: true, animation: 'pop', behindSubject: true } },
  // Watermarks run the whole video, faint (the number is the opacity; change it under Opacity).
  { label: 'Watermark', text: '@yourbrand', sample: '© brand', watermark: 0.5, style: { fontSize: 36, x: 0.96, y: 0.94, align: 'right', font: 'rounded', animation: 'none' } },
  { label: 'Big watermark', text: 'YOUR BRAND', sample: 'BRAND', watermark: 0.18, style: { fontSize: 150, y: 0.5, font: 'impact', outline: true, animation: 'none' } },
  { label: 'Title', text: 'Your title', sample: 'Title', style: { fontSize: 120, y: 0.45, animation: 'pop' } },
  { label: 'Subtitle', text: 'Add a subtitle', sample: 'Subtitle', style: { fontSize: 60, y: 0.6, bold: false, animation: 'fade' } },
  { label: 'Caption box', text: 'Caption text', sample: 'Caption', style: { fontSize: 52, y: 0.86, background: 'rgba(0, 0, 0, 0.65)', animation: 'none' } },
  { label: 'Sinhala caption', text: 'සිංහල කැප්ෂන්', sample: 'සිංහල', style: { fontSize: 58, y: 0.86, color: '#ffd400', outline: true, animation: 'none' } },
  { label: 'Bold outline', text: 'WAIT FOR IT', sample: 'BOLD', style: { fontSize: 96, y: 0.5, font: 'impact', outline: true, animation: 'pop' } },
  { label: 'Lower third', text: 'Name · Role', sample: 'Lower third', style: { fontSize: 44, y: 0.8, background: 'rgba(139, 92, 246, 0.9)', animation: 'slide' } },
  { label: 'Typewriter', text: 'Typing this out…', sample: 'Type_', style: { fontSize: 64, y: 0.5, font: 'mono', bold: false, animation: 'typewriter' } },
  { label: 'Quote', text: '“A line worth sharing.”', sample: '“Quote”', style: { fontSize: 72, y: 0.5, font: 'serif', bold: false, animation: 'fade' } },
  { label: 'Social handle', text: '@yourchannel', sample: '@handle', style: { fontSize: 48, y: 0.92, font: 'rounded', background: 'rgba(255, 255, 255, 0.92)', color: '#111111', animation: 'slide' } },
  { label: 'Subscribe', text: 'Subscribe for more!', sample: 'Subscribe', style: { fontSize: 56, y: 0.85, font: 'rounded', background: '#dc2626', animation: 'pop' } },
  { label: 'Lower third left', text: 'Your name\nWhat you do', sample: 'Name', style: { fontSize: 46, y: 0.8, x: 0.06, align: 'left', background: 'rgba(17, 17, 17, 0.85)', animation: 'slide' } },
  { label: 'Breaking', text: 'BREAKING NEWS', sample: 'BREAKING', style: { fontSize: 54, y: 0.88, x: 0.06, align: 'left', font: 'impact', background: '#dc2626', animation: 'zoom' } },
  { label: 'Bounce', text: 'Wow!', sample: 'Wow!', style: { fontSize: 140, y: 0.45, font: 'rounded', color: '#fde047', outline: true, animation: 'bounce' } },
  { label: 'Dreamy', text: 'Somewhere in Ella', sample: 'Dreamy', style: { fontSize: 76, y: 0.5, font: 'serif', bold: false, animation: 'blur' } },
];

/* ---------- News bars (tickers) ---------- */

const TICKERS: { label: string; text: string; ticker: Partial<TickerStyle>; style?: Partial<TextStyle> }[] = [
  { label: 'Breaking news', text: '*BREAKING:* Your top story goes here\nAdd more news on new lines', ticker: {} },
  { label: 'Sinhala news', text: '*අද පුවත්:* ඔබේ ප්‍රධාන පුවත මෙතන\nතවත් පුවතක් අලුත් පේළියක', ticker: { bar: '#1e3a8a', label: 'පුවත්', labelColor: '#f97316', highlight: '#fde047' } },
  { label: 'Live', text: 'Watching now: *your show name* · Follow for more', ticker: { bar: '#ffffff', label: 'LIVE', labelColor: '#dc2626', highlight: '#dc2626' }, style: { color: '#111111' } },
  { label: 'Brand bar', text: 'New video every week · *Subscribe* and turn on notifications', ticker: { bar: '#f97316', label: '', highlight: '#111111' } },
  { label: 'Top bar', text: '*UPDATE:* News across the top of the video', ticker: { bar: '#000000cc', label: 'NEWS', labelColor: '#7c3aed', highlight: '#facc15' }, style: { y: 0.07 } },
];

function TickerSection() {
  const addTicker = useVideoEditorStore((s) => s.addTicker);
  return (
    <>
      <h2 className="ve-panel-title">News bar</h2>
      <p className="ve-panel-hint">A bar with scrolling news, from the playhead to the end. Put *stars* around words to highlight them; change the words, colours, speed and when it shows (whole video, from – to, or now and then) on the right.</p>
      <div className="ve-tile-grid">
        {TICKERS.map((preset) => {
          const t = { ...DEFAULT_TICKER, ...preset.ticker };
          return (
            <button key={preset.label} type="button" className="ve-tile" onClick={() => addTicker(preset.text, preset.ticker, preset.style)}>
              <span className="ve-tile-art ve-ticker-art" aria-hidden="true">
                <span className="ve-ticker-bar" style={{ background: t.bar, top: (preset.style?.y ?? 0.92) < 0.5 ? '12%' : undefined, bottom: (preset.style?.y ?? 0.92) < 0.5 ? undefined : '12%' }}>
                  {t.label && <span className="ve-ticker-label" style={{ background: t.labelColor, color: preset.style?.color ?? '#fff' }}>{t.label}</span>}
                  <span className="ve-ticker-text" style={{ color: preset.style?.color ?? '#fff' }}>
                    News <span style={{ color: t.highlight }}>highlight</span> news
                  </span>
                </span>
              </span>
              <span className="ve-tile-label">{preset.label}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}

function FontUpload() {
  const inputRef = useRef<HTMLInputElement>(null);
  const fonts = useVideoEditorStore((s) => s.fonts);
  const addFont = useVideoEditorStore((s) => s.addFont);
  const addToast = useToastStore((s) => s.addToast);
  const [busy, setBusy] = useState(false);
  const onFiles = async (files: FileList) => {
    setBusy(true);
    for (const file of Array.from(files)) {
      try {
        const font = await loadFontFile(file);
        addFont(font);
        // Apply it straight away when a text clip is selected.
        const s = useVideoEditorStore.getState();
        const clip = s.clips.find((c) => c.id === s.selectedId);
        if (clip?.kind === 'text') s.updateClip(clip.id, { style: { font: font.id } });
      } catch (err) {
        addToast({ type: 'error', message: err instanceof Error ? err.message : `Could not load “${file.name}”.` });
      }
    }
    setBusy(false);
  };
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED_FONTS}
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) void onFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <button type="button" className="ve-secondary-btn" onClick={() => inputRef.current?.click()} disabled={busy}>
        <Upload size={14} aria-hidden="true" /> {busy ? 'Loading font…' : 'Upload a font (TTF, OTF, WOFF)'}
      </button>
      {fonts.length > 0 && (
        <p className="ve-panel-hint">
          Your fonts: {fonts.map((f) => <span key={f.id} style={{ fontFamily: fontCss(f.id), color: 'var(--editor-text)' }}>{f.label} </span>)}
        </p>
      )}
    </>
  );
}

export function TextPanel() {
  const addTextClip = useVideoEditorStore((s) => s.addTextClip);
  const addWatermark = useVideoEditorStore((s) => s.addWatermark);
  const addToast = useToastStore((s) => s.addToast);
  const plan = usePlan();
  const behindLocked = plan.known && !plan.features.premium_styles;
  const add = (preset: (typeof TEXT_PRESETS)[number]) => {
    if (preset.style.behindSubject) {
      if (behindLocked) {
        addToast({ type: 'info', message: 'Text behind the person is part of Pro.' });
        return;
      }
      void loadSubjectSegmenter().catch(() => addToast({ type: 'error', message: 'Could not load person detection in this browser.' }));
    }
    if (preset.watermark) addWatermark(preset.text, preset.style, preset.watermark);
    else addTextClip(preset.text, preset.style);
  };
  return (
    <div className="ve-panel">
      <h2 className="ve-panel-title">Text</h2>
      <p className="ve-panel-hint">Added at the playhead (watermarks cover the whole video). Change the words and look in the panel on the right.</p>
      <FontUpload />
      <div className="ve-tile-grid">
        {TEXT_PRESETS.map((preset) => (
          <button key={preset.label} type="button" className="ve-tile" onClick={() => add(preset)} title={preset.style.behindSubject ? 'Text behind the person (Pro)' : undefined}>
            <span className="ve-tile-art is-text" aria-hidden="true">
              <span
                style={{
                  color: preset.style.color ?? '#fff',
                  background: preset.style.background ?? undefined,
                  fontWeight: preset.style.bold === false ? 500 : 800,
                  fontFamily: fontCss(preset.style.font ?? 'sans'),
                  WebkitTextStroke: preset.style.outline ? '0.5px #000' : undefined,
                  opacity: preset.watermark ? Math.max(preset.watermark, 0.35) : undefined,
                }}
              >
                {preset.sample}
              </span>
            </span>
            <span className="ve-tile-label">{preset.label}{preset.style.behindSubject && <span className="ve-pro-badge">Pro</span>}</span>
          </button>
        ))}
      </div>
      <TickerSection />
    </div>
  );
}

/* ---------- Elements: backgrounds and title cards ---------- */

const COLORS: { label: string; fill: Fill }[] = [
  { label: 'Black', fill: { from: '#000000', to: null } },
  { label: 'White', fill: { from: '#ffffff', to: null } },
  { label: 'Purple', fill: { from: '#6d28d9', to: null } },
  { label: 'Amber', fill: { from: '#f59e0b', to: null } },
  { label: 'Sunset', fill: { from: '#7c3aed', to: '#f97316' } },
  { label: 'Ocean', fill: { from: '#0ea5e9', to: '#0f766e' } },
  { label: 'Berry', fill: { from: '#db2777', to: '#6d28d9' } },
  { label: 'Night', fill: { from: '#1d1140', to: '#0b0716' } },
  { label: 'Mint', fill: { from: '#34d399', to: '#0ea5e9' } },
  { label: 'Ember', fill: { from: '#f43f5e', to: '#f59e0b' } },
];

const fillCss = (fill: Fill) => (fill.to ? `linear-gradient(135deg, ${fill.from}, ${fill.to})` : fill.from);

const TITLE_CARDS: { label: string; fill: Fill; text: string; style: Partial<TextStyle> }[] = [
  { label: 'Intro', fill: { from: '#1d1140', to: '#0b0716' }, text: 'Episode 1', style: { fontSize: 120, y: 0.5, animation: 'pop' } },
  { label: 'Chapter', fill: { from: '#7c3aed', to: '#f97316' }, text: 'Part 2', style: { fontSize: 110, y: 0.5, font: 'impact', animation: 'slide' } },
  { label: 'Outro', fill: { from: '#000000', to: null }, text: 'Thanks for watching!', style: { fontSize: 80, y: 0.5, font: 'rounded', animation: 'fade' } },
  { label: 'Sinhala intro', fill: { from: '#db2777', to: '#6d28d9' }, text: 'ආයුබෝවන්!', style: { fontSize: 120, y: 0.5, animation: 'pop' } },
];

/* ---------- Shapes ---------- */

type ShapePreset = { label: string; shape: Partial<ShapeStyle> & Pick<ShapeStyle, 'type'> };

const SHAPES: ShapePreset[] = [
  { label: 'Box', shape: { type: 'rect', fill: '#f97316' } },
  { label: 'Rounded box', shape: { type: 'rounded', fill: '#000000a6', width: 640, height: 220, animation: 'fade' } },
  { label: 'Circle', shape: { type: 'circle', fill: '#facc15' } },
  { label: 'Highlight ring', shape: { type: 'circle', fill: null, stroke: '#ef4444', strokeWidth: 14, width: 320, height: 320 } },
  { label: 'Frame', shape: { type: 'rect', fill: null, stroke: '#ffffff', strokeWidth: 12, width: 640, height: 400, animation: 'fade' } },
  { label: 'Triangle', shape: { type: 'triangle', fill: '#22c55e' } },
  { label: 'Underline', shape: { type: 'line', fill: '#facc15', width: 560, height: 18, animation: 'wipe' } },
  { label: 'Arrow', shape: { type: 'arrow', fill: '#ef4444', width: 380, height: 160, animation: 'wipe' } },
  // Pro
  { label: 'Star', shape: { type: 'star', fill: '#facc15', stroke: '#ffffff', strokeWidth: 8, shadow: true } },
  { label: 'Heart', shape: { type: 'heart', fill: '#ef4444', shadow: true, animation: 'pulse' } },
  { label: 'Speech bubble', shape: { type: 'bubble', fill: '#ffffff', stroke: '#111111', strokeWidth: 8, width: 460, height: 320 } },
  { label: 'Burst badge', shape: { type: 'burst', fill: '#dc2626', stroke: '#facc15', strokeWidth: 8, shadow: true, animation: 'spin' } },
  { label: 'Play button', shape: { type: 'play', fill: '#dc2626', width: 360, height: 250, shadow: true } },
  { label: 'Location pin', shape: { type: 'pin', fill: '#ef4444', width: 240, height: 340, shadow: true } },
  { label: 'Tick', shape: { type: 'tick', fill: '#22c55e', shadow: true } },
  { label: 'Cross', shape: { type: 'cross', fill: '#ef4444', shadow: true } },
];

/** A small drawing of the shape for its tile (same outline as the video). */
function ShapeThumb({ shape }: { shape: ShapePreset['shape'] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const full = { ...DEFAULT_SHAPE, ...shape };
    const k = Math.min((canvas.width * 0.7) / full.width, (canvas.height * 0.7) / full.height);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.beginPath();
    traceShape(ctx, full.type, full.width * k, full.height * k);
    if (full.fill) {
      ctx.fillStyle = full.fill;
      ctx.fill('evenodd');
    }
    if (full.stroke) {
      ctx.strokeStyle = full.stroke;
      ctx.lineWidth = Math.max(1.5, full.strokeWidth * k);
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
    ctx.restore();
  }, [shape]);
  return <canvas ref={ref} width={160} height={90} className="ve-shape-thumb" />;
}

function ShapesSection() {
  const addShapeClip = useVideoEditorStore((s) => s.addShapeClip);
  const addToast = useToastStore((s) => s.addToast);
  const plan = usePlan();
  const locked = plan.known && !plan.features.premium_styles;
  const add = (preset: ShapePreset) => {
    if (locked && isProShape(preset.shape.type)) {
      addToast({ type: 'info', message: `The ${preset.label.toLowerCase()} shape is part of Pro.` });
      return;
    }
    addShapeClip(preset.shape, preset.label);
  };
  return (
    <>
      <h2 className="ve-panel-title">Shapes</h2>
      <p className="ve-panel-hint">Point at things, highlight them or add stickers: 3 seconds at the playhead, over your video. Move, resize and recolour them on the right.</p>
      <div className="ve-tile-grid">
        {SHAPES.map((preset) => {
          const pro = isProShape(preset.shape.type);
          return (
            <button key={preset.label} type="button" className="ve-tile" onClick={() => add(preset)} title={pro ? `${preset.label} (Pro)` : preset.label}>
              <span className="ve-tile-art is-shape" aria-hidden="true"><ShapeThumb shape={preset.shape} /></span>
              <span className="ve-tile-label">{preset.label}{pro && <span className="ve-pro-badge">Pro</span>}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}

export function ElementsPanel() {
  const { addColorClip, addTitleCard } = useVideoEditorStore.getState();
  const addCard = (card: (typeof TITLE_CARDS)[number]) => addTitleCard(card.fill, card.label, card.text, card.style, 3);
  return (
    <div className="ve-panel">
      <ShapesSection />

      <h2 className="ve-panel-title">Title cards</h2>
      <p className="ve-panel-hint">A background with a title, 3 seconds at the playhead.</p>
      <div className="ve-tile-grid">
        {TITLE_CARDS.map((card) => (
          <button key={card.label} type="button" className="ve-tile" onClick={() => addCard(card)}>
            <span className="ve-tile-art" style={{ background: fillCss(card.fill) }} aria-hidden="true">
              <span style={{ fontFamily: fontCss(card.style.font ?? 'sans'), fontWeight: 800 }}>{card.text}</span>
            </span>
            <span className="ve-tile-label">{card.label}</span>
          </button>
        ))}
      </div>

      <h2 className="ve-panel-title">Backgrounds</h2>
      <div className="ve-swatch-grid">
        {COLORS.map((c) => (
          <button key={c.label} type="button" className="ve-swatch" onClick={() => addColorClip(c.fill, c.label)} aria-label={`Add ${c.label} background`} title={c.label}>
            <span style={{ background: fillCss(c.fill) }} />
          </button>
        ))}
      </div>
    </div>
  );
}

/* ---------- Filters ---------- */

export function FiltersPanel() {
  const clip = useVideoEditorStore((s) => s.clips.find((c) => c.id === s.selectedId));
  const media = useVideoEditorStore((s) => s.media);
  const { updateClip, updateAll } = useVideoEditorStore.getState();
  const picture = clip && (clip.kind === 'video' || clip.kind === 'image') ? clip : undefined;
  const thumb = picture ? media.find((m) => m.id === picture.mediaId)?.thumb : undefined;

  return (
    <div className="ve-panel">
      <h2 className="ve-panel-title">Filters</h2>
      {!picture ? (
        <p className="ve-panel-hint">Select a video or image clip on the timeline to give it a look.</p>
      ) : (
        <>
          <div className="ve-tile-grid">
            {FILTER_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`ve-tile ${picture.filter.preset === preset.id ? 'is-on' : ''}`}
                aria-pressed={picture.filter.preset === preset.id}
                onClick={() => updateClip(picture.id, { filter: { preset: preset.id } })}
              >
                <span className="ve-tile-art">
                  {thumb
                    ? <img src={thumb} alt="" style={{ filter: filterCss({ ...picture.filter, preset: preset.id }, 0.15) }} />
                    : <span className="ve-tile-gradient" style={{ filter: preset.css || undefined }} />}
                </span>
                <span className="ve-tile-label">{preset.label}</span>
              </button>
            ))}
          </div>
          <button type="button" className="ve-secondary-btn" onClick={() => updateAll(['video', 'image'], { filter: { preset: picture.filter.preset } })}>
            Use “{FILTER_PRESETS.find((p) => p.id === picture.filter.preset)?.label}” on every clip
          </button>
        </>
      )}
    </div>
  );
}
