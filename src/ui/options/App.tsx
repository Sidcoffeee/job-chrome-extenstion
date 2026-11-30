import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { db } from '../../db/schema';
import { clearAll, getSettings, saveSettings } from '../../db/repo';
import { loadDemoData, removeDemoData } from '../../dev/demoData';
import { LOCATION_PRESETS, type Criteria, type Settings } from '../../lib/settings';
import { BackupControls } from '../components/BackupControls';
import { Button, Card, inputCls, Messages } from '../components/ui';
import { CompaniesSection } from './CompaniesSection';
import { ImportSection } from './ImportSection';
import { SourcesSection } from './SourcesSection';
import { LlmSection } from './LlmSection';
import { FormSection } from './FormSection';
import { QueriesSection } from './QueriesSection';

const NAV = [
  ['import', 'Import data'],
  ['criteria', 'Criteria'],
  ['sources', 'Schedule & sources'],
  ['companies', 'Companies'],
  ['queries', 'Google queries'],
  ['llm', 'Local LLM'],
  ['form', 'Form assistant'],
  ['backup', 'Backup'],
  ['dev', 'Developer'],
] as const;

const lines = (s: string) => s.split('\n').map((l) => l.trim()).filter(Boolean);

function CriteriaSection({ settings }: { settings: Settings }) {
  const [c, setC] = useState<Criteria>(settings.criteria);
  const [msg, setMsg] = useState<{ ok?: string; errors?: string[] }>({});
  useEffect(() => setC(settings.criteria), [settings.criteria]);

  const listField = (key: 'titles' | 'lowPriorityTitles' | 'allowedLocations' | 'rejectLocationPatterns', label: string, help: string) => (
    <div>
      <label htmlFor={`c-${key}`} className="block text-sm font-medium">
        {label}
      </label>
      <p className="text-xs text-slate-500 dark:text-slate-400">{help}</p>
      <textarea
        id={`c-${key}`}
        rows={5}
        className={`${inputCls} mt-1 w-full font-mono text-xs`}
        value={c[key].join('\n')}
        onChange={(e) => setC({ ...c, [key]: e.target.value.split('\n') })}
      />
    </div>
  );

  return (
    <Card
      id="criteria"
      title="Target criteria"
      actions={
        <Button
          variant="primary"
          onClick={async () => {
            const next: Criteria = {
              titles: lines(c.titles.join('\n')),
              lowPriorityTitles: lines(c.lowPriorityTitles.join('\n')),
              allowedLocations: lines(c.allowedLocations.join('\n')),
              rejectLocationPatterns: lines(c.rejectLocationPatterns.join('\n')),
              expMin: c.expMin,
              expMax: c.expMax,
            };
            if (next.expMin > next.expMax) return setMsg({ errors: ['Minimum experience must not be above the maximum.'] });
            if (next.titles.length === 0) return setMsg({ errors: ['Add at least one target title.'] });
            await saveSettings(db, { criteria: next });
            setMsg({ ok: 'Criteria saved. New runs use them; jobs already found keep their old score.' });
          }}
        >
          Save criteria
        </Button>
      }
    >
      <div className="grid gap-4 md:grid-cols-2">
        {listField('titles', 'Target titles', 'One per line. Full matches score highest.')}
        {listField('lowPriorityTitles', 'Low-priority titles', 'Matched, but scored lower.')}
        <div>
          {listField('allowedLocations', 'Allowed locations', '"Delhi NCR" = Delhi, Gurugram, Noida, Faridabad, Ghaziabad. "India" = any Indian city. "Remote" = remote roles open to India. Jobs elsewhere are skipped.')}
          <div className="mt-1 flex flex-wrap gap-1.5" role="group" aria-label="Location presets">
            {LOCATION_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className="rounded-full border border-slate-300 px-2.5 py-0.5 text-xs hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                onClick={() => setC({ ...c, allowedLocations: p.value })}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
        {listField('rejectLocationPatterns', 'Reject when location says', 'e.g. "US only".')}
        <fieldset className="flex items-end gap-3">
          <legend className="text-sm font-medium">Experience (years)</legend>
          <label className="text-sm">
            Min
            <input type="number" min={0} max={30} step={0.5} className={`${inputCls} ml-2 w-20`} value={c.expMin} onChange={(e) => setC({ ...c, expMin: Number(e.target.value) })} />
          </label>
          <label className="text-sm">
            Max
            <input type="number" min={0} max={30} step={0.5} className={`${inputCls} ml-2 w-20`} value={c.expMax} onChange={(e) => setC({ ...c, expMax: Number(e.target.value) })} />
          </label>
          <span className="pb-1 text-xs text-slate-500">Postings overlapping this range are accepted; a minimum above Max is rejected.</span>
        </fieldset>
      </div>
      <Messages {...msg} />
    </Card>
  );
}

function DevSection() {
  const [msg, setMsg] = useState<{ ok?: string; errors?: string[] }>({});
  return (
    <Card id="dev" title="Developer">
      <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">Fake jobs and one fake run so you can try the dashboard before discovery exists.</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={async () => setMsg({ ok: `Added ${await loadDemoData(db)} demo jobs (duplicates are skipped).` })}>Load demo data</Button>
        <Button onClick={async () => setMsg({ ok: `Removed ${await removeDemoData(db)} demo jobs.` })}>Remove demo data</Button>
        <Button
          title="Posts already classified are skipped. Clear this after changing criteria to re-check posts you have seen."
          onClick={async () => {
            const n = await db.seen.count();
            await db.seen.clear();
            setMsg({ ok: `Forgot ${n} seen posts; they will be classified again next time they appear.` });
          }}
        >
          Forget seen posts
        </Button>
        <Button
          variant="danger"
          onClick={async () => {
            if (!window.confirm('Delete ALL JobHunter data in this browser (jobs, events, profile, resume, settings)? This cannot be undone. Export a backup first if unsure.')) return;
            await clearAll(db);
            setMsg({ ok: 'All data deleted.' });
          }}
        >
          Delete all data…
        </Button>
      </div>
      <Messages {...msg} />
    </Card>
  );
}

export function App() {
  const settings = useLiveQuery(() => getSettings(db));
  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <header className="mb-6 flex items-center justify-between">
        <h1 className="text-xl font-semibold">JobHunter · Settings</h1>
        <a className="text-sm font-medium text-indigo-600 hover:underline dark:text-indigo-400" href="dashboard.html">
          Open dashboard →
        </a>
      </header>
      <div className="grid gap-6 md:grid-cols-[11rem_1fr]">
        <nav aria-label="Settings sections" className="md:sticky md:top-6 md:self-start">
          <ul className="flex flex-wrap gap-1 md:flex-col">
            {NAV.map(([id, label]) => (
              <li key={id}>
                <a href={`#${id}`} className="block rounded-md px-3 py-1.5 text-sm hover:bg-slate-100 dark:hover:bg-slate-800">
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <main className="space-y-6">
          <ImportSection />
          {settings ? (
            <>
              <CriteriaSection settings={settings} />
              <SourcesSection settings={settings} />
              <CompaniesSection settings={settings} />
              <QueriesSection settings={settings} />
              <LlmSection settings={settings} />
              <FormSection settings={settings} />
            </>
          ) : (
            <p className="text-sm text-slate-500">Loading settings…</p>
          )}
          <Card id="backup" title="Backup">
            <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">
              One JSON file with everything (jobs, events, answers, runs, profile, resume, settings). Import replaces all current data.
            </p>
            <BackupControls />
          </Card>
          <DevSection />
        </main>
      </div>
    </div>
  );
}
