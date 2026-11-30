import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/schema';
import type { Run } from '../../db/types';
import { cx, fmtDateTime } from '../components/ui';

const RUN_TONE: Record<Run['status'], string> = {
  running: 'text-sky-700 dark:text-sky-300',
  ok: 'text-emerald-700 dark:text-emerald-400',
  partial: 'text-amber-700 dark:text-amber-400',
  failed: 'text-red-700 dark:text-red-400',
};

function duration(r: Run) {
  if (!r.finishedAt) return '—';
  const s = Math.round((r.finishedAt - r.startedAt) / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

export function RunsView() {
  const runs = useLiveQuery(() => db.runs.orderBy('startedAt').reverse().limit(100).toArray(), []);
  if (!runs) return <p className="text-sm text-slate-500">Loading…</p>;
  if (runs.length === 0)
    return (
      <div className="rounded-lg border border-dashed border-slate-300 p-10 text-center text-sm text-slate-600 dark:border-slate-700 dark:text-slate-400">
        No discovery runs yet. Press "Run now" or wait for the daily run.
      </div>
    );
  return (
    <ul className="space-y-3">
      {runs.map((r) => (
        <li key={r.id} className="rounded-lg border border-slate-200 dark:border-slate-800">
          <details>
            <summary className="flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm">
              <span className="font-medium">{fmtDateTime(r.startedAt)}</span>
              <span className={cx('font-medium capitalize', RUN_TONE[r.status])}>{r.status}</span>
              <span className="text-slate-600 dark:text-slate-400">trigger: {r.trigger}</span>
              <span className="text-slate-600 dark:text-slate-400">took {duration(r)}</span>
              <span className="text-slate-600 dark:text-slate-400">
                {r.sources.reduce((a, s) => a + (s.fetched ?? 0), 0)} fetched · {r.sources.reduce((a, s) => a + s.found, 0)} matched · {r.sources.reduce((a, s) => a + s.newCount, 0)} new
                {r.status === 'running' && r.tasks ? ` · ${r.tasks.filter((x) => x.status !== 'pending').length}/${r.tasks.length} tasks` : ''}
              </span>
              {r.sources.some((s) => s.needsAttention) && (
                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200">needs attention</span>
              )}
            </summary>
            <table className="w-full border-t border-slate-200 text-left text-sm dark:border-slate-800">
              <thead className="text-xs uppercase text-slate-500">
                <tr>
                  <th scope="col" className="px-4 py-1.5 font-medium">Source</th>
                  <th scope="col" className="px-4 py-1.5 font-medium">Fetched</th>
                  <th scope="col" className="px-4 py-1.5 font-medium">Matched</th>
                  <th scope="col" className="px-4 py-1.5 font-medium">New</th>
                  <th scope="col" className="px-4 py-1.5 font-medium">Error</th>
                </tr>
              </thead>
              <tbody>
                {r.sources.map((s) => (
                  <tr key={s.source} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="px-4 py-1.5">{s.source}</td>
                    <td className="px-4 py-1.5 tabular-nums">{s.fetched ?? '—'}</td>
                    <td className="px-4 py-1.5 tabular-nums">{s.found}</td>
                    <td className="px-4 py-1.5 tabular-nums">{s.newCount}</td>
                    <td className={cx('px-4 py-1.5', s.error && 'text-red-700 dark:text-red-400')}>
                      {s.needsAttention ? '⚠ ' : ''}
                      {s.error ?? '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </li>
      ))}
    </ul>
  );
}
