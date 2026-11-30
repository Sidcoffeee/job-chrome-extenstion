import { APPLY_METHODS, JOB_STATUSES } from '../../db/types';
import { EMPTY_FILTERS, type JobFilters } from '../../lib/filters';
import { Button, cx, inputCls, STATUS_LABEL } from '../components/ui';

export const APPLY_LABEL: Record<(typeof APPLY_METHODS)[number], string> = {
  ats: 'ATS',
  email: 'Email',
  form_link: 'Form link',
  other: 'Other',
};

export interface FilterOptions {
  sources: string[];
  companies: string[];
  /** Canonical cities present in the data. */
  cities: string[];
}

const numOrEmpty = (v: string): number | '' => (v === '' || Number.isNaN(Number(v)) ? '' : Number(v));

export function FilterBar({ value, onChange, options }: { value: JobFilters; onChange: (f: JobFilters) => void; options: FilterOptions }) {
  const { sources } = options;
  const set = (patch: Partial<JobFilters>) => onChange({ ...value, ...patch });
  const dirty = JSON.stringify(value) !== JSON.stringify(EMPTY_FILTERS);
  return (
    <form role="search" aria-label="Filter jobs" className="space-y-3" onSubmit={(e) => e.preventDefault()}>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex-1 text-sm">
          <span className="sr-only">Search</span>
          <input
            type="search"
            placeholder="Search title, company, location, post text…  ( / )"
            className={`${inputCls} w-full min-w-64`}
            value={value.search}
            onChange={(e) => set({ search: e.target.value })}
            data-search
          />
        </label>
        <label className="text-sm">
          <span className="block text-xs text-slate-500">Source</span>
          <select aria-label="Source" className={inputCls} value={value.source} onChange={(e) => set({ source: e.target.value })}>
            <option value="">All</option>
            {sources.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="block text-xs text-slate-500">Apply method</span>
          <select aria-label="Apply method" className={inputCls} value={value.applyMethod} onChange={(e) => set({ applyMethod: e.target.value as JobFilters['applyMethod'] })}>
            <option value="">All</option>
            {APPLY_METHODS.map((m) => (
              <option key={m} value={m}>
                {APPLY_LABEL[m]}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="block text-xs text-slate-500">Location</span>
          <select aria-label="Location" className={inputCls} value={value.location} onChange={(e) => set({ location: e.target.value })}>
            <option value="">All</option>
            <option value="Delhi NCR">Delhi NCR (all)</option>
            {options.cities.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
            <option value="Remote">Remote</option>
            <option value="India">Anywhere in India</option>
          </select>
        </label>
        <label className="text-sm">
          <span className="block text-xs text-slate-500">Company</span>
          <select aria-label="Company" className={`${inputCls} max-w-44`} value={value.company} onChange={(e) => set({ company: e.target.value })}>
            <option value="">All</option>
            {options.companies.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="text-sm">
          <legend className="text-xs text-slate-500">Experience (yrs)</legend>
          <div className="flex items-center gap-1">
            <label>
              <span className="sr-only">Experience from</span>
              <input type="number" min={0} max={30} step={0.5} placeholder="from" className={`${inputCls} w-16`} value={value.expFrom} onChange={(e) => set({ expFrom: numOrEmpty(e.target.value) })} />
            </label>
            <span aria-hidden="true">–</span>
            <label>
              <span className="sr-only">Experience to</span>
              <input type="number" min={0} max={30} step={0.5} placeholder="to" className={`${inputCls} w-16`} value={value.expTo} onChange={(e) => set({ expTo: numOrEmpty(e.target.value) })} />
            </label>
            <label className="ml-1 flex items-center gap-1 text-xs" title="Keep jobs that do not state experience">
              <input type="checkbox" aria-label="Include jobs that do not state experience" className="h-3.5 w-3.5 accent-indigo-600" checked={value.includeUnknownExp} onChange={(e) => set({ includeUnknownExp: e.target.checked })} />
              + not stated
            </label>
          </div>
        </fieldset>
        <label className="text-sm">
          <span className="block text-xs text-slate-500">Min score: {value.minScore}</span>
          <input type="range" min={0} max={100} step={5} value={value.minScore} onChange={(e) => set({ minScore: Number(e.target.value) })} className="w-32 accent-indigo-600" />
        </label>
        <label className="text-sm">
          <span className="block text-xs text-slate-500">Found from</span>
          <input type="date" className={inputCls} value={value.from} onChange={(e) => set({ from: e.target.value })} />
        </label>
        <label className="text-sm">
          <span className="block text-xs text-slate-500">to</span>
          <input type="date" className={inputCls} value={value.to} onChange={(e) => set({ to: e.target.value })} />
        </label>
        {dirty && (
          <Button variant="ghost" onClick={() => onChange(EMPTY_FILTERS)}>
            Reset
          </Button>
        )}
      </div>
      <div role="group" aria-label="Status" className="flex flex-wrap gap-1.5">
        {JOB_STATUSES.map((s) => {
          const on = value.statuses.includes(s);
          return (
            <button
              key={s}
              type="button"
              aria-pressed={on}
              onClick={() => set({ statuses: on ? value.statuses.filter((x) => x !== s) : [...value.statuses, s] })}
              className={cx(
                'rounded-full border px-2.5 py-0.5 text-xs font-medium',
                on
                  ? 'border-indigo-600 bg-indigo-600 text-white'
                  : 'border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800',
              )}
            >
              {STATUS_LABEL[s]}
            </button>
          );
        })}
      </div>
    </form>
  );
}
