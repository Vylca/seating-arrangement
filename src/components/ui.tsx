import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { IconClose } from './icons';

export function Button({
  children,
  variant = 'default',
  size = 'md',
  className = '',
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'default' | 'primary' | 'ghost' | 'danger'; size?: 'sm' | 'md' }) {
  return (
    <button type="button" className={`btn btn-${variant} btn-${size} ${className}`} {...rest}>
      {children}
    </button>
  );
}

export function IconButton({
  label,
  children,
  active,
  className = '',
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button type="button" className={`icon-btn ${active ? 'is-active' : ''} ${className}`} aria-label={label} title={label} {...rest}>
      {children}
    </button>
  );
}

/** Text input that commits on blur or Enter, and reverts on Escape. */
export function TextField({
  value,
  onCommit,
  className = '',
  autoFocus,
  placeholder,
  selectOnFocus,
  ...rest
}: {
  value: string;
  onCommit: (v: string) => void;
  className?: string;
  autoFocus?: boolean;
  placeholder?: string;
  selectOnFocus?: boolean;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <input
      {...rest}
      className={`field ${className}`}
      value={draft}
      autoFocus={autoFocus}
      placeholder={placeholder}
      onFocus={(e) => selectOnFocus && e.currentTarget.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft !== value && onCommit(draft)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setDraft(value);
          requestAnimationFrame(() => (e.target as HTMLInputElement).blur());
        }
        e.stopPropagation();
      }}
    />
  );
}

export function NumberField({
  value,
  onCommit,
  min,
  max,
  step = 1,
  suffix,
  label,
  decimals = 0,
}: {
  value: number;
  onCommit: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  label?: string;
  decimals?: number;
}) {
  const fmt = (v: number) => (Number.isFinite(v) ? String(Number(v.toFixed(decimals))) : '');
  const [draft, setDraft] = useState(fmt(value));
  const id = useId();
  useEffect(() => setDraft(fmt(value)), [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const commit = (raw: string) => {
    const n = Number(raw.replace(',', '.'));
    if (!Number.isFinite(n)) {
      setDraft(fmt(value));
      return;
    }
    const clamped = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));
    setDraft(fmt(clamped));
    if (clamped !== value) onCommit(clamped);
  };
  return (
    <label className="number-field" htmlFor={id}>
      {label && <span className="number-field-label">{label}</span>}
      <span className="number-field-box">
        <input
          id={id}
          className="field"
          inputMode="decimal"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => commit(draft)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') commit(draft);
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              const k = (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
              commit(String((Number(draft.replace(',', '.')) || 0) + k));
            }
          }}
        />
        {suffix && <span className="number-field-suffix">{suffix}</span>}
      </span>
    </label>
  );
}

export function Stepper({
  value,
  onChange,
  min = 0,
  max = 99,
  label,
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  label: string;
}) {
  return (
    <div className="stepper">
      <span className="stepper-label">{label}</span>
      <div className="stepper-box">
        <button type="button" aria-label={`Fewer ${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>
          −
        </button>
        <span className="stepper-value">{value}</span>
        <button type="button" aria-label={`More ${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}>
          +
        </button>
      </div>
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  className = '',
  size = 'md',
}: {
  value: T;
  options: { value: T; label: ReactNode; title?: string }[];
  onChange: (v: T) => void;
  className?: string;
  size?: 'sm' | 'md';
}) {
  return (
    <div className={`segmented segmented-${size} ${className}`} role="radiogroup">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          title={o.title}
          className={value === o.value ? 'is-on' : ''}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; hint?: ReactNode }) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="toggle-track" aria-hidden="true">
        <span className="toggle-thumb" />
      </span>
      <span className="toggle-text">
        {label}
        {hint && <span className="toggle-hint">{hint}</span>}
      </span>
    </label>
  );
}

export function Slider({
  value,
  onChange,
  min = 0,
  max = 10,
  step = 1,
  label,
  hint,
  format,
  disabled,
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  label: ReactNode;
  hint?: ReactNode;
  format?: (v: number) => string;
  disabled?: boolean;
}) {
  const id = useId();
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div className={`slider ${disabled ? 'is-disabled' : ''}`}>
      <div className="slider-head">
        <label htmlFor={id}>{label}</label>
        <span className="slider-value">{format ? format(value) : value === 0 ? 'Off' : value}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        style={{ ['--pct' as string]: `${pct}%` }}
        onChange={(e) => onChange(Number(e.target.value))}
        onKeyDown={(e) => e.stopPropagation()}
      />
      {hint && <div className="slider-hint">{hint}</div>}
    </div>
  );
}

/** Pip rating control, e.g. 0–5 disruption. */
export function Pips({
  value,
  min,
  max,
  onChange,
  color,
  label,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  color: (v: number) => string;
  label: string;
}) {
  const pips = [];
  for (let v = Math.max(1, min); v <= max; v++) pips.push(v);
  const rounded = Math.round(value);
  return (
    <div className="pips" role="slider" aria-label={label} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') onChange(Math.min(max, rounded + 1));
        if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') onChange(Math.max(min, rounded - 1));
        if (/^[0-9]$/.test(e.key)) onChange(Math.min(max, Math.max(min, Number(e.key))));
        e.stopPropagation();
      }}
    >
      {pips.map((v) => (
        <button
          key={v}
          type="button"
          tabIndex={-1}
          className={`pip ${v <= rounded ? 'is-on' : ''}`}
          style={v <= rounded ? { background: color(rounded), borderColor: 'rgba(0,0,0,.18)' } : undefined}
          title={`${label}: ${v}`}
          onClick={() => onChange(v === rounded && min === 0 ? v - 1 : v)}
        />
      ))}
      <span className="pips-value">{Number.isInteger(value) ? value : value.toFixed(1)}</span>
    </div>
  );
}

export function Modal({
  title,
  onClose,
  children,
  footer,
  width = 560,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      prev?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" style={{ width }} ref={ref} tabIndex={-1}>
        <div className="modal-head">
          <h2>{title}</h2>
          <IconButton label="Close" onClick={onClose}>
            <IconClose />
          </IconButton>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/** Popover menu anchored to a trigger. */
export function Menu({
  trigger,
  children,
  align = 'left',
}: {
  trigger: (open: () => void, isOpen: boolean) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: 'left' | 'right';
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div className="menu-anchor" ref={ref}>
      {trigger(() => setOpen((o) => !o), open)}
      {open && <div className={`menu menu-${align}`}>{children(() => setOpen(false))}</div>}
    </div>
  );
}

export function MenuItem({ children, onClick, danger }: { children: ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" className={`menu-item ${danger ? 'is-danger' : ''}`} onClick={onClick}>
      {children}
    </button>
  );
}

export function isTypingTarget(el: Element | null): boolean {
  if (!el) return false;
  const h = el as HTMLElement;
  return h.tagName === 'INPUT' || h.tagName === 'TEXTAREA' || h.tagName === 'SELECT' || h.isContentEditable;
}
