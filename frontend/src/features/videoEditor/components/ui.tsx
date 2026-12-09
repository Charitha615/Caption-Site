import { useState } from 'react';
import { ChevronDown, RotateCcw } from 'lucide-react';

/** Small building blocks shared by the editor's side panels. */

export function Section({ title, children, defaultOpen = true, onReset }: { title: string; children: React.ReactNode; defaultOpen?: boolean; onReset?: () => void }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="ve-section">
      <div className="ve-section-head">
        <button type="button" className="ve-section-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <ChevronDown size={14} aria-hidden="true" className={open ? '' : 'is-closed'} /> {title}
        </button>
        {onReset && (
          <button type="button" className="ve-icon-btn" onClick={onReset} aria-label={`Reset ${title.toLowerCase()}`} title="Reset"><RotateCcw size={13} /></button>
        )}
      </div>
      {open && <div className="ve-section-body">{children}</div>}
    </section>
  );
}

export function Slider({ label, value, min, max, step = 1, format, onChange }: {
  label: string; value: number; min: number; max: number; step?: number; format?: (v: number) => string; onChange: (v: number) => void;
}) {
  return (
    <label className="ve-field">
      <span>{label} <b>{format ? format(value) : value}</b></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

