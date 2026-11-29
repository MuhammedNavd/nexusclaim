import { useEffect, type ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Tone } from '../lib/format';
import { initials } from '../lib/format';

const TONE: Record<Tone, string> = {
  violet: 'bg-brand-soft text-brand',
  green: 'bg-emerald-50 text-emerald-700',
  amber: 'bg-amber-50 text-amber-700',
  rose: 'bg-rose-50 text-rose-700',
  slate: 'bg-slate-100 text-slate-600',
  pink: 'bg-fuchsia-50 text-fuchsia-700',
};

const CHIP_TONE: Record<Tone, string> = {
  violet: 'bg-brand-soft text-brand',
  green: 'bg-emerald-50 text-emerald-600',
  amber: 'bg-amber-50 text-amber-600',
  rose: 'bg-rose-50 text-rose-600',
  slate: 'bg-slate-100 text-slate-600',
  pink: 'bg-fuchsia-50 text-fuchsia-600',
};

export function Card({ className = '', children }: { className?: string; children: ReactNode }) {
  return <div className={`card ${className}`}>{children}</div>;
}

export function PageHeader({
  title,
  subtitle,
  actions,
  eyebrow,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  eyebrow?: string;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        {eyebrow && <div className="mb-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-brand">{eyebrow}</div>}
        <h1 className="text-[26px] font-semibold leading-tight text-ink sm:text-[30px]">{title}</h1>
        {subtitle && <p className="mt-1 max-w-2xl text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Badge({ tone = 'slate', children, className = '' }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <span className={`badge ${TONE[tone]} ${className}`}>{children}</span>;
}

export function Dot({ tone = 'violet' }: { tone?: Tone }) {
  return <span className={`inline-block size-1.5 rounded-full ${tone === 'slate' ? 'bg-slate-400' : tone === 'green' ? 'bg-emerald-500' : tone === 'amber' ? 'bg-amber-500' : tone === 'rose' ? 'bg-rose-500' : 'bg-brand'}`} />;
}

export function StatCard({
  label,
  value,
  icon: Icon,
  tone = 'violet',
  delta,
  hint,
  onClick,
}: {
  label: string;
  value: string | number;
  icon: LucideIcon;
  tone?: Tone;
  delta?: string;
  hint?: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`card group flex w-full items-start gap-4 p-5 text-left transition ${onClick ? 'hover:-translate-y-0.5 hover:shadow-lg' : 'cursor-default'}`}
    >
      <span className={`grid size-11 shrink-0 place-items-center rounded-2xl ${CHIP_TONE[tone]}`}>
        <Icon size={20} strokeWidth={1.8} />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[12px] font-medium text-muted">{label}</span>
        <span className="mt-1 block font-display text-[26px] font-semibold leading-none tracking-tight text-ink">{value}</span>
        <span className="mt-2 flex items-center gap-2 text-[11px]">
          {delta && <span className="font-semibold text-emerald-600">{delta}</span>}
          {hint && <span className="truncate text-muted">{hint}</span>}
        </span>
      </span>
    </button>
  );
}

export function Tabs({
  items,
  value,
  onChange,
  className = '',
}: {
  items: { key: string; label: string; count?: number }[];
  value: string;
  onChange: (key: string) => void;
  className?: string;
}) {
  return (
    <div className={`-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 ${className}`}>
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          onClick={() => onChange(item.key)}
          className={`shrink-0 rounded-xl px-3 py-2 text-[13px] font-semibold transition ${
            value === item.key ? 'bg-ink text-white' : 'text-muted hover:bg-black/5 hover:text-ink'
          }`}
        >
          {item.label}
          {typeof item.count === 'number' && (
            <span className={`ml-2 rounded-full px-1.5 py-0.5 text-[10px] ${value === item.key ? 'bg-white/20' : 'bg-black/5'}`}>{item.count}</span>
          )}
        </button>
      ))}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 p-0 backdrop-blur-sm sm:items-center sm:p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`card max-h-[92vh] w-full overflow-y-auto rounded-t-3xl sm:rounded-2xl ${wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'}`}>
        <div className="flex items-start justify-between gap-4 border-b border-line p-5">
          <div>
            <h3 className="text-lg font-semibold">{title}</h3>
            {description && <p className="mt-1 text-sm text-muted">{description}</p>}
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-canvas hover:text-ink" aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="p-5">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line bg-canvas/60 p-4">{footer}</div>}
      </div>
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-muted">{hint}</span>}
    </label>
  );
}

export function Empty({ icon: Icon, title, hint, action }: { icon?: LucideIcon; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center">
      {Icon && (
        <span className="grid size-12 place-items-center rounded-2xl bg-brand-soft text-brand">
          <Icon size={22} />
        </span>
      )}
      <div>
        <p className="font-semibold text-ink">{title}</p>
        {hint && <p className="mt-1 max-w-sm text-sm text-muted">{hint}</p>}
      </div>
      {action}
    </div>
  );
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 py-16 text-sm text-muted">
      <span className="size-4 animate-spin rounded-full border-2 border-brand/30 border-t-brand" />
      {label}
    </div>
  );
}

export function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  const palette = ['#5b3df5', '#a855f7', '#e879f9', '#7c3aed', '#6366f1', '#d946ef'];
  const index = name.split('').reduce((sum, char) => sum + char.charCodeAt(0), 0) % palette.length;
  return (
    <span
      className="grid shrink-0 place-items-center rounded-full font-semibold text-white"
      style={{ width: size, height: size, background: palette[index], fontSize: size * 0.36 }}
      aria-hidden
    >
      {initials(name)}
    </span>
  );
}

export function Progress({ value, tone = 'violet' }: { value: number; tone?: Tone }) {
  const bar = tone === 'amber' ? 'bg-amber-400' : tone === 'rose' ? 'bg-rose-400' : tone === 'green' ? 'bg-emerald-500' : 'bg-brand';
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
      <div className={`h-full rounded-full ${bar}`} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

export function Notice({
  tone = 'violet',
  children,
  onClose,
}: {
  tone?: 'violet' | 'green' | 'rose' | 'amber';
  children: ReactNode;
  onClose?: () => void;
}) {
  const map = {
    violet: 'border-brand/20 bg-brand-soft text-brand',
    green: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    rose: 'border-rose-200 bg-rose-50 text-rose-800',
    amber: 'border-amber-200 bg-amber-50 text-amber-900',
  }[tone];
  const Icon = tone === 'green' ? CheckCircle2 : tone === 'rose' ? AlertCircle : tone === 'amber' ? AlertCircle : Info;
  return (
    <div className={`mb-4 flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm ${map}`}>
      <Icon size={16} className="mt-0.5 shrink-0" />
      <div className="flex-1">{children}</div>
      {onClose && (
        <button type="button" onClick={onClose} className="rounded p-0.5 opacity-70 hover:opacity-100" aria-label="Dismiss">
          <X size={14} />
        </button>
      )}
    </div>
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (next: boolean) => void; label?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label ?? 'Toggle'}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`flex items-center gap-3 disabled:opacity-50`}
    >
      <span className={`relative h-6 w-11 rounded-full transition ${checked ? 'bg-brand' : 'bg-slate-300'}`}>
        <span className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-all ${checked ? 'left-[22px]' : 'left-0.5'}`} />
      </span>
      {label && <span className="text-sm font-medium text-ink">{label}</span>}
    </button>
  );
}

export function KeyValue({ rows }: { rows: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="divide-y divide-line">
      {rows.map((row) => (
        <div key={row.label} className="flex items-start justify-between gap-4 py-2.5">
          <dt className="text-[12px] text-muted">{row.label}</dt>
          <dd className="text-right text-[13px] font-medium text-ink">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}
