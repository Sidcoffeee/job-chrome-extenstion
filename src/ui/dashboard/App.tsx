import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { db } from '../../db/schema';
import { bulkSkip } from '../../db/repo';
import { downloadText, jobsToCsv, stamp } from '../../lib/exporters';
import { EMPTY_FILTERS, filterJobs, locationTags, sortJobs, type JobFilters, type Sort } from '../../lib/filters';
import { hasExtensionApi } from '../../lib/messages';
import { NCR_CITIES } from '../../parsers/location';
import { RunNowButton } from '../components/RunNowButton';
import { BackupControls } from '../components/BackupControls';
import { Button, cx } from '../components/ui';
import { DetailDrawer } from './DetailDrawer';
import { FilterBar } from './FilterBar';
import { JobsTable } from './JobsTable';
import { RunsView } from './RunsView';
import { AnswersView } from './AnswersView';
import { CompaniesView } from './CompaniesView';

type Tab = 'jobs' | 'companies' | 'runs' | 'answers';
const TABS: Tab[] = ['jobs', 'companies', 'runs', 'answers'];

export function App() {
  const [tab, setTab] = useState<Tab>(() => (TABS.find((t) => location.hash === `#${t}`) ?? 'jobs'));
  const answerCount = useLiveQuery(() => db.answers.count(), []);
  const companyCount = useLiveQuery(() => db.research.count(), []);
  const [researchTarget, setResearchTarget] = useState<string | null>(null);
  // Filters persist between visits (this page only; not part of backups).
  const [filters, setFilters] = useState<JobFilters>(() => {
    try {
      return { ...EMPTY_FILTERS, ...(JSON.parse(localStorage.getItem('jh.filters') ?? '{}') as Partial<JobFilters>) };
    } catch {
      return EMPTY_FILTERS;
    }
  });
  useEffect(() => localStorage.setItem('jh.filters', JSON.stringify(filters)), [filters]);
  const latestRun = useLiveQuery(() => db.runs.orderBy('startedAt').last(), []);
  const attention = latestRun?.finishedAt ? latestRun.sources.filter((s) => s.needsAttention) : [];

  // Opening the dashboard clears the "new matches" badge.
  useEffect(() => {
    if (hasExtensionApi()) void chrome.action.setBadgeText({ text: '' });
  }, []);
  const [sort, setSort] = useState<Sort>({ key: 'score', dir: 'desc' });
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [openId, setOpenId] = useState<number | null>(null);
  const jobs = useLiveQuery(() => db.jobs.toArray(), []);

  const options = useMemo(() => {
    const all = jobs ?? [];
    const cities = new Set<string>();
    for (const j of all) for (const t of locationTags(j.location)) if (t !== 'India' && t !== 'Remote') cities.add(t);
    // NCR cities first, then the rest alphabetically.
    const sorted = [...cities].sort((a, b) => Number(NCR_CITIES.includes(b)) - Number(NCR_CITIES.includes(a)) || a.localeCompare(b));
    return {
      sources: [...new Set(all.map((j) => j.source))].sort(),
      companies: [...new Set(all.map((j) => j.company))].sort((a, b) => a.localeCompare(b)),
      cities: sorted,
    };
  }, [jobs]);
  const visible = useMemo(() => sortJobs(filterJobs(jobs ?? [], filters), sort), [jobs, filters, sort]);
  const selectedVisible = visible.filter((j) => selected.has(j.id!)).map((j) => j.id!);
  const closeDrawer = useCallback(() => setOpenId(null), []);

  useEffect(() => {
    history.replaceState(null, '', tab === 'jobs' ? '#' : `#${tab}`);
  }, [tab]);

  // "/" focuses search, like most list UIs.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) {
        e.preventDefault();
        setTab('jobs');
        requestAnimationFrame(() => document.querySelector<HTMLInputElement>('[data-search]')?.focus());
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="mx-auto max-w-[96rem] px-4 py-6">
      <header className="mb-5 flex flex-wrap items-center gap-4">
        <h1 className="text-xl font-semibold">JobHunter</h1>
        <nav aria-label="Dashboard views">
          <ul role="tablist" className="flex gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-900">
            {TABS.map((t) => (
              <li key={t} role="presentation">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === t}
                  aria-controls={`panel-${t}`}
                  onClick={() => setTab(t)}
                  className={cx(
                    'rounded-md px-3 py-1 text-sm font-medium',
                    tab === t ? 'bg-white shadow-sm dark:bg-slate-700' : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white',
                  )}
                >
                  {t === 'jobs' ? `Jobs${jobs ? ` (${jobs.length})` : ''}` : t === 'companies' ? `Companies${companyCount ? ` (${companyCount})` : ''}` : t === 'runs' ? 'Runs' : `Answers${answerCount ? ` (${answerCount})` : ''}`}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <RunNowButton />
          <Button
            disabled={visible.length === 0}
            onClick={() => downloadText(`jobhunter-jobs_${stamp()}.csv`, jobsToCsv(visible), 'text/csv')}
            title="Download the jobs currently shown as CSV"
          >
            Export CSV
          </Button>
          <BackupControls compact />
          <a href="options.html" className="rounded-md px-3 py-1.5 text-sm font-medium text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-slate-800">
            Settings
          </a>
        </div>
      </header>

      {tab === 'jobs' ? (
        <main id="panel-jobs" role="tabpanel" aria-label="Jobs" className="space-y-4">
          {attention.length > 0 && (
            <p role="alert" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              ⚠ Last run: {attention.map((a) => a.source).join(', ')} needs attention (rate-limited or blocked).{' '}
              <button type="button" className="font-medium underline" onClick={() => setTab('runs')}>
                See Runs
              </button>
            </p>
          )}
          <FilterBar value={filters} onChange={setFilters} options={options} />
          <div className="flex min-h-9 items-center gap-3 text-sm" aria-live="polite">
            <span className="text-slate-600 dark:text-slate-400">
              Showing {visible.length} of {jobs?.length ?? 0}
            </span>
            {selectedVisible.length > 0 && (
              <>
                <Button
                  variant="danger"
                  onClick={async () => {
                    await bulkSkip(db, selectedVisible);
                    setSelected(new Set());
                  }}
                >
                  Skip {selectedVisible.length} selected
                </Button>
                <Button variant="ghost" onClick={() => setSelected(new Set())}>
                  Clear selection
                </Button>
              </>
            )}
          </div>
          {jobs && jobs.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 p-10 text-center text-sm text-slate-600 dark:border-slate-700 dark:text-slate-400">
              <p className="font-medium text-slate-800 dark:text-slate-200">No jobs yet.</p>
              <p className="mt-1">
                Turn on sources in{' '}
                <a className="text-indigo-600 hover:underline dark:text-indigo-400" href="options.html#sources">
                  Settings → Sources
                </a>
                , add companies, then press <strong>Run now</strong>. To try the dashboard with fake data, open{' '}
                <a className="text-indigo-600 hover:underline dark:text-indigo-400" href="options.html#dev">
                  Settings → Developer
                </a>{' '}
                and load demo data.
              </p>
            </div>
          ) : visible.length === 0 && jobs ? (
            <p className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm text-slate-600 dark:border-slate-700">No jobs match these filters.</p>
          ) : (
            <JobsTable jobs={visible} sort={sort} onSort={setSort} selected={selected} onSelect={setSelected} onOpen={setOpenId} />
          )}
        </main>
      ) : tab === 'companies' ? (
        <main id="panel-companies" role="tabpanel" aria-label="Company research">
          <CompaniesView target={researchTarget} onTargetHandled={() => setResearchTarget(null)} />
        </main>
      ) : tab === 'runs' ? (
        <main id="panel-runs" role="tabpanel" aria-label="Runs">
          <RunsView />
        </main>
      ) : (
        <main id="panel-answers" role="tabpanel" aria-label="Answer bank">
          <AnswersView />
        </main>
      )}

      {openId != null && (
        <DetailDrawer
          jobId={openId}
          onClose={closeDrawer}
          onResearch={(company) => {
            setOpenId(null);
            setResearchTarget(company);
            setTab('companies');
          }}
        />
      )}
    </div>
  );
}
