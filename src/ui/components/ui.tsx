import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { JobStatus } from '../../db/types';

export function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(' ');
}

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-indigo-600 text-white hover:bg-indigo-500 disabled:bg-indigo-300 dark:disabled:bg-indigo-900',
  secondary:
    'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800',
  danger: 'border border-red-300 bg-white text-red-700 hover:bg-red-50 dark:border-red-800 dark:bg-slate-900 dark:text-red-300 dark:hover:bg-red-950',
  ghost: 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800',
};

export function Button({ variant = 'secondary', className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type="button"
      {...rest}
      className={cx('inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed', VARIANTS[variant], className)}
    />
  );
}

const STATUS_STYLES: Record<JobStatus, string> = {
  found: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
  saved: 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200',
  form_filled: 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200',
  email_drafted: 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200',
  applied: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200',
  failed: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200',
  skipped: 'bg-slate-100 text-slate-500 line-through dark:bg-slate-800 dark:text-slate-400',
};

export const STATUS_LABEL: Record<JobStatus, string> = {
  found: 'Found',
  saved: 'Saved',
  form_filled: 'Form filled',
  email_drafted: 'Email drafted',
  applied: 'Applied',
  failed: 'Failed',
  skipped: 'Skipped',
};

export function StatusBadge({ status }: { status: JobStatus }) {
  return <span className={cx('inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium', STATUS_STYLES[status])}>{STATUS_LABEL[status]}</span>;
}

export function ScorePill({ score }: { score: number }) {
  const tone =
    score >= 75
      ? 'bg-emerald-600 text-white'
      : score >= 50
        ? 'bg-amber-400 text-amber-950'
        : 'bg-slate-300 text-slate-800 dark:bg-slate-700 dark:text-slate-100';
  return (
    <span className={cx('inline-block min-w-9 rounded px-1.5 py-0.5 text-center text-xs font-semibold tabular-nums', tone)} aria-label={`Score ${score} of 100`}>
      {score}
    </span>
  );
}

export function Card({ title, children, actions, id }: { title: string; children: ReactNode; actions?: ReactNode; id?: string }) {
  return (
    <section id={id} aria-labelledby={id ? `${id}-h` : undefined} className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 id={id ? `${id}-h` : undefined} className="text-base font-semibold">
          {title}
        </h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function Messages({ errors = [], warnings = [], ok }: { errors?: string[]; warnings?: string[]; ok?: string }) {
  if (!errors.length && !warnings.length && !ok) return null;
  return (
    <div className="mt-2 space-y-1 text-sm" role={errors.length ? 'alert' : 'status'}>
      {ok && <p className="text-emerald-700 dark:text-emerald-400">✓ {ok}</p>}
      {errors.map((e) => (
        <p key={e} className="text-red-700 dark:text-red-400">
          ✗ {e}
        </p>
      ))}
      {warnings.map((w) => (
        <p key={w} className="text-amber-700 dark:text-amber-400">
          ⚠ {w}
        </p>
      ))}
    </div>
  );
}

export const fmtDate = (ts?: number) => (ts ? new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
export const fmtDateTime = (ts?: number) =>
  ts ? new Date(ts).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

export const inputCls =
  'rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';
