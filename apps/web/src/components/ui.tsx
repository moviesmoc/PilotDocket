import { forwardRef, useEffect, useId, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { AlertCircle, CheckCircle2, ChevronRight, Info, Loader2, RefreshCw } from 'lucide-react';
import * as Dialog from '@radix-ui/react-dialog';
import { ApiError, errorMessage } from '../lib/api';
import { statusTone, humanise } from '../lib/format';
import { BRAND } from '../lib/brand';

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-muted text-sm" role="status">
      <Loader2 size={16} className="animate-spin" aria-hidden="true" /> {label}…
    </span>
  );
}

export function LoadingBlock({ rows = 3, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-live="polite" className="space-y-3 py-3">
      <span className="sr-only">{label}…</span>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-9 rounded bg-rule/40 animate-pulse" />
      ))}
    </div>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-rule bg-white/60 px-5 py-8 text-center">
      <p className="font-medium text-ink">{title}</p>
      {children && <div className="text-sm text-muted mt-1 max-w-xl mx-auto">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Notice({ kind = 'info', children, live = false }: { kind?: 'info' | 'good' | 'bad' | 'warn'; children: ReactNode; live?: boolean }) {
  const cls = kind === 'good' ? 'bg-green-bg text-teal border-teal/30' : kind === 'bad' ? 'bg-red-bg text-red-text border-red-text/30' : kind === 'warn' ? 'bg-amber-bg text-amber-text border-amber-text/30' : 'bg-white text-ink border-rule';
  const Icon = kind === 'good' ? CheckCircle2 : kind === 'bad' || kind === 'warn' ? AlertCircle : Info;
  return (
    <div className={`flex items-start gap-2 rounded border px-3 py-2.5 text-sm ${cls}`} role={live ? 'status' : kind === 'bad' ? 'alert' : undefined} aria-live={live ? 'polite' : undefined}>
      <Icon size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function ErrorPanel({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const e = error instanceof ApiError ? error : null;
  return (
    <div role="alert" className="rounded-lg border border-red-text/30 bg-red-bg p-4 text-sm text-red-text">
      <div className="flex items-start gap-2">
        <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
        <div className="flex-1 min-w-0">
          <p className="font-medium">{errorMessage(error)}</p>
          {e?.fieldErrors?.length ? (
            <ul className="list-disc pl-5 mt-1 space-y-0.5">
              {e.fieldErrors.map((f, i) => <li key={i}>{f.field ? `${f.field}: ` : ''}{f.message}</li>)}
            </ul>
          ) : null}
          {e?.requestId && <p className="mt-1 text-[12px] opacity-80">Reference: <span className="font-mono">{e.requestId}</span></p>}
          {e?.status === 403 && <p className="mt-1">Your current workspace or assignment does not allow this action.</p>}
          {e?.status === 409 && <p className="mt-1">The record changed. Reload and check the current state before trying again.</p>}
          {onRetry && (
            <button type="button" onClick={onRetry} className="btn-secondary btn-sm mt-2">
              <RefreshCw size={14} aria-hidden="true" /> Try again
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function PageHeader({ kicker, title, description, actions }: { kicker?: string; title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
      <div className="max-w-3xl">
        {kicker && <p className="kicker mb-1">{kicker}</p>}
        <h1 className="font-serif text-3xl md:text-[34px] text-ink">{title}</h1>
        {description && <p className="text-muted mt-2 max-w-2xl text-[15px]">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Section({ title, subtitle, actions, children, id }: { title?: string; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="mb-7">
      {(title || actions) && (
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2.5">
          <div>
            {title && <h2 className="text-lg font-semibold text-ink">{title}</h2>}
            {subtitle && <div className="text-sm text-muted">{subtitle}</div>}
          </div>
          {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`sheet p-4 md:p-5 ${className}`}>{children}</div>;
}

export function StatusBadge({ value, tone }: { value: string | null | undefined; tone?: string }) {
  if (!value) return <span className="status-neutral">Not set</span>;
  return <span className={tone ?? statusTone(value)}>{humanise(value)}</span>;
}

export function Breadcrumbs({ items }: { items: { label: string; to?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="mb-4">
      <ol className="flex flex-wrap items-center gap-1 text-[13px] text-muted">
        {items.map((it, i) => (
          <li key={i} className="inline-flex items-center gap-1">
            {i > 0 && <ChevronRight size={13} aria-hidden="true" />}
            {it.to ? <Link to={it.to} className="link">{it.label}</Link> : <span aria-current="page" className="text-ink">{it.label}</span>}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function TabsNav({ items, active, onChange }: { items: { key: string; label: string; count?: number }[]; active: string; onChange: (key: string) => void }) {
  return (
    <div role="tablist" aria-label="Sections" className="flex flex-nowrap overflow-x-auto no-scrollbar gap-1 border-b border-rule mb-5 -mx-1">
      {items.map((it) => (
        <button
          key={it.key}
          type="button"
          role="tab"
          aria-selected={active === it.key}
          onClick={() => onChange(it.key)}
          className={`px-2.5 py-2.5 text-[13px] whitespace-nowrap shrink-0 rounded-t border-b-2 -mb-px transition-colors ${active === it.key ? 'border-teal text-teal font-semibold' : 'border-transparent text-muted hover:text-ink'}`}
        >
          {it.label}{it.count !== undefined ? ` (${it.count})` : ''}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, hint, error, children, htmlFor }: { label: string; hint?: ReactNode; error?: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div>
      <label className="label" htmlFor={htmlFor}>{label}</label>
      {children}
      {hint && !error && <p className="hint">{hint}</p>}
      {error && <p className="err" role="alert">{error}</p>}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className = '', ...props }, ref) {
  return <input ref={ref} className={`field-input ${className}`} {...props} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className = '', ...props }, ref) {
  return <textarea ref={ref} className={`field-input min-h-[92px] ${className}`} {...props} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className = '', children, ...props }, ref) {
  return <select ref={ref} className={`field-input ${className}`} {...props}>{children}</select>;
});

export function Checkbox({ label, checked, onChange, name, disabled }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; name?: string; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-start gap-2">
      <input id={id} name={name} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-1 h-4 w-4 rounded border-rule text-teal focus:ring-teal" />
      <label htmlFor={id} className="text-sm text-ink cursor-pointer">{label}</label>
    </div>
  );
}

export function ButtonLink({ to, children, variant = 'primary', className = '' }: { to: string; children: ReactNode; variant?: 'primary' | 'secondary' | 'ghost'; className?: string }) {
  const cls = variant === 'primary' ? 'btn-primary' : variant === 'secondary' ? 'btn-secondary' : 'btn-ghost';
  return <Link to={to} className={`${cls} ${className}`}>{children}</Link>;
}

export function Modal({ open, onOpenChange, title, description, children, wide }: { open: boolean; onOpenChange: (v: boolean) => void; title: string; description?: string; children: ReactNode; wide?: boolean }) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
        <Dialog.Content className={`fixed z-50 inset-x-0 bottom-0 md:inset-auto md:left-1/2 md:top-1/2 md:-translate-x-1/2 md:-translate-y-1/2 w-full ${wide ? 'md:max-w-3xl' : 'md:max-w-lg'} max-h-[92vh] overflow-y-auto rounded-t-lg md:rounded-lg bg-sheet p-5 shadow-xl focus:outline-none`}>
          <Dialog.Title className="text-lg font-semibold text-ink pr-8">{title}</Dialog.Title>
          {description && <Dialog.Description className="text-sm text-muted mt-1">{description}</Dialog.Description>}
          <Dialog.Close asChild>
            <button type="button" aria-label="Close dialog" className="absolute right-3 top-3 h-9 w-9 rounded hover:bg-paper text-muted">✕</button>
          </Dialog.Close>
          <div className="mt-4">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function ActionButton({ children, busy, variant = 'primary', className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean; variant?: 'primary' | 'secondary' | 'ghost' | 'danger' }) {
  const cls = variant === 'primary' ? 'btn-primary' : variant === 'secondary' ? 'btn-secondary' : variant === 'danger' ? 'btn-danger' : 'btn-ghost';
  return (
    <button type="button" {...props} disabled={props.disabled || busy} className={`${cls} ${className}`}>
      {busy && <Loader2 size={15} className="animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}

export function useFlash(): { flash: { kind: 'info' | 'good' | 'bad' | 'warn'; text: string } | null; setFlash: (f: { kind: 'info' | 'good' | 'bad' | 'warn'; text: string } | null) => void; clear: () => void } {
  const [flash, setFlash] = useState<{ kind: 'info' | 'good' | 'bad' | 'warn'; text: string } | null>(null);
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 12000);
    return () => clearTimeout(t);
  }, [flash]);
  return { flash, setFlash, clear: () => setFlash(null) };
}

export function KeyValue({ rows }: { rows: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 text-sm">
      {rows.map((r, i) => (
        <div key={i} className={r.value && typeof r.value === 'string' && r.value.length > 80 ? 'sm:col-span-2' : ''}>
          <dt className="text-[12px] uppercase tracking-wide text-muted">{r.label}</dt>
          <dd className="text-ink mt-0.5">{r.value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

export function DemoRibbon() {
  return (
    <div className="bg-ink text-white/90 text-[11.5px] text-center py-1.5 px-3 tracking-wide">
      {BRAND.disclosure.short}
    </div>
  );
}

export function CopyHash({ value, chars = 8 }: { value: string | null | undefined; chars?: number }) {
  const [copied, setCopied] = useState(false);
  if (!value) return <span className="text-muted">—</span>;
  const short = value.length > chars * 2 + 2 ? `${value.slice(0, chars)}…${value.slice(-chars)}` : value;
  return (
    <button
      type="button"
      title={`Copy full SHA-256: ${value}`}
      onClick={() => {
        navigator.clipboard?.writeText(value).catch(() => undefined);
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      }}
      className="inline-flex items-center gap-1.5 font-mono text-[11.5px] text-muted hover:text-teal bg-paper border border-rule/80 rounded px-2 py-0.5 transition-colors whitespace-nowrap"
    >
      <span>{copied ? 'Copied' : short}</span>
    </button>
  );
}

export function StepProgress({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="flex flex-wrap items-center gap-2 text-[12.5px] mb-6" aria-label="Progress">
      {steps.map((label, idx) => {
        const n = idx + 1;
        const done = n < current;
        const active = n === current;
        return (
          <li key={label} className="inline-flex items-center gap-2">
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-medium ${active ? 'bg-teal text-white' : done ? 'bg-teal-soft text-teal' : 'bg-paper text-muted border border-rule'}`}>
              <span className="font-mono text-[11px]">{n}</span>
              <span>{label}</span>
            </span>
            {idx < steps.length - 1 && <span className="text-rule select-none" aria-hidden="true">→</span>}
          </li>
        );
      })}
    </ol>
  );
}

export function NavPill({ to, children, end }: { to: string; children: ReactNode; end?: boolean }) {
  return (
    <NavLink to={to} end={end} className={({ isActive }) => `block rounded px-3 py-2 text-sm ${isActive ? 'bg-teal/10 text-teal font-medium' : 'text-ink hover:bg-paper'}`}>
      {children}
    </NavLink>
  );
}
