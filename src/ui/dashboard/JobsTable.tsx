import type { Job } from '../../db/types';
import { formatExperience, type Sort, type SortKey } from '../../lib/filters';
import { fmtDate, fmtDateTime, ScorePill, StatusBadge } from '../components/ui';
import { APPLY_LABEL } from './FilterBar';

const COLS: { key: SortKey | null; label: string; className?: string }[] = [
  { key: 'score', label: 'Score', className: 'w-16' },
  { key: 'title', label: 'Title' },
  { key: 'company', label: 'Company' },
  { key: 'location', label: 'Location' },
  { key: null, label: 'Experience' },
  { key: 'source', label: 'Source' },
  { key: 'foundAt', label: 'Found' },
  { key: null, label: 'Apply via' },
  { key: 'status', label: 'Status' },
  { key: 'lastEventAt', label: 'Last event' },
];

interface Props {
  jobs: Job[];
  sort: Sort;
  onSort: (s: Sort) => void;
  selected: Set<number>;
  onSelect: (ids: Set<number>) => void;
  onOpen: (id: number) => void;
}

export function JobsTable({ jobs, sort, onSort, selected, onSelect, onOpen }: Props) {
  const allOn = jobs.length > 0 && jobs.every((j) => selected.has(j.id!));
  const toggle = (id: number) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onSelect(next);
  };
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Jobs. Press Enter on a row to open details.</caption>
        <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-900 dark:text-slate-400">
          <tr>
            <th scope="col" className="w-10 px-3 py-2">
              <input
                type="checkbox"
                aria-label="Select all visible jobs"
                className="h-4 w-4 accent-indigo-600"
                checked={allOn}
                onChange={() => onSelect(allOn ? new Set() : new Set(jobs.map((j) => j.id!)))}
              />
            </th>
            {COLS.map((c) => {
              const active = c.key && sort.key === c.key;
              return (
                <th
                  key={c.label}
                  scope="col"
                  className={`px-3 py-2 font-medium ${c.className ?? ''}`}
                  aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                >
                  {c.key ? (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 uppercase hover:text-slate-900 dark:hover:text-white"
                      onClick={() => onSort({ key: c.key!, dir: active && sort.dir === 'desc' ? 'asc' : 'desc' })}
                    >
                      {c.label}
                      <span aria-hidden="true">{active ? (sort.dir === 'asc' ? '▲' : '▼') : ''}</span>
                    </button>
                  ) : (
                    c.label
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
          {jobs.map((j) => (
            <tr
              key={j.id}
              tabIndex={0}
              onClick={() => onOpen(j.id!)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onOpen(j.id!);
                if (e.key === ' ' && e.target === e.currentTarget) {
                  e.preventDefault();
                  toggle(j.id!);
                }
              }}
              className="cursor-pointer hover:bg-slate-50 focus:bg-indigo-50 dark:hover:bg-slate-900 dark:focus:bg-indigo-950/40"
            >
              <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                <input type="checkbox" aria-label={`Select ${j.title} at ${j.company}`} className="h-4 w-4 accent-indigo-600" checked={selected.has(j.id!)} onChange={() => toggle(j.id!)} />
              </td>
              <td className="px-3 py-2">
                <ScorePill score={j.score} />
              </td>
              <td className="px-3 py-2 font-medium">{j.title}</td>
              <td className="px-3 py-2">{j.company}</td>
              <td className="px-3 py-2">{j.location}</td>
              <td className="whitespace-nowrap px-3 py-2">{formatExperience(j)}</td>
              <td className="px-3 py-2 text-slate-600 dark:text-slate-400">{j.source}</td>
              <td className="whitespace-nowrap px-3 py-2 text-slate-600 dark:text-slate-400">{fmtDate(j.foundAt)}</td>
              <td className="px-3 py-2">{APPLY_LABEL[j.applyMethod]}</td>
              <td className="px-3 py-2">
                <StatusBadge status={j.status} />
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-600 dark:text-slate-400">
                {j.lastEventType ? `${j.lastEventType.replace('_', ' ')} · ${fmtDateTime(j.lastEventAt)}` : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
