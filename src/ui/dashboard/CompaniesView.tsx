import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState, type ReactNode } from 'react';
import { db } from '../../db/schema';
import { hasExtensionApi, type ToBackground } from '../../lib/messages';
import { companyKey } from '../../research/parse';
import type { CompanyResearch } from '../../research/types';
import { buildGoogleUrl } from '../../sources/google';
import { Button, cx, fmtDateTime, inputCls } from '../components/ui';

// Company research: you type a company (or press "Research company" on a job) and the extension runs ~9 Google
// searches in your own Chrome, then shows size, industry, products, people, recruiter emails, review ratings,
// company type, your fit and a worth-joining score. Every value links to the result it came from.

export async function startResearch(name: string): Promise<string | null> {
  if (!hasExtensionApi()) return 'Research runs only inside the installed extension (it uses Google in your Chrome).';
  // Reading Google's results page needs access to google.com (asked once; same permission as "Google queries").
  const origins = ['https://www.google.com/*'];
  // request() first, straight from the click (a prior await can lose the user gesture); no prompt if already granted.
  if (!(await chrome.permissions.request({ origins }))) {
    return 'Research needs access to google.com to read the search results. Press Research again and choose Allow.';
  }
  await chrome.runtime.sendMessage({ type: 'research-company', name } satisfies ToBackground);
  return null;
}

const worthTone = (s: number) => (s >= 7 ? 'bg-emerald-600 text-white' : s >= 5 ? 'bg-amber-400 text-amber-950' : 'bg-red-600 text-white');

function Section({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
      <div className="mb-2 flex items-center gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        <div className="ml-auto">{right}</div>
      </div>
      {children}
    </section>
  );
}

const Src = ({ href }: { href?: string }) =>
  href ? (
    <a href={href} target="_blank" rel="noreferrer" className="ml-1 text-xs text-indigo-600 hover:underline dark:text-indigo-400" title={href}>
      source ↗
    </a>
  ) : null;

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      variant="ghost"
      className="px-2 py-0.5 text-xs"
      onClick={() => {
        void navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1200);
      }}
    >
      {done ? 'Copied ✓' : 'Copy'}
    </Button>
  );
}

function Bar({ value, max }: { value: number; max: number }) {
  return (
    <div className="h-2 w-full rounded bg-slate-200 dark:bg-slate-800" aria-hidden="true">
      <div className="h-2 rounded bg-indigo-500" style={{ width: `${Math.max(0, Math.min(100, (value / max) * 100))}%` }} />
    </div>
  );
}

function Detail({ c, onRerun, onDelete }: { c: CompanyResearch; onRerun: () => void; onDelete: () => void }) {
  const running = c.status === 'running' && Date.now() - c.updatedAt < 120_000;
  const glass = c.ratings.find((r) => r.site === 'glassdoor');
  const amb = c.ratings.find((r) => r.site === 'ambitionbox');
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start gap-3">
        <div>
          <h2 className="text-lg font-semibold">{c.name}</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {c.website ? (
              <a className="text-indigo-600 hover:underline dark:text-indigo-400" href={`https://${c.website.value}`} target="_blank" rel="noreferrer">
                {c.website.value} ↗
              </a>
            ) : (
              'Website not found'
            )}
            {' · '}Researched {fmtDateTime(c.updatedAt)}
          </p>
        </div>
        {c.worth && !running && (
          <span className={cx('ml-auto rounded-lg px-3 py-1.5 text-center', worthTone(c.worth.score))} aria-label={`Worth joining ${c.worth.score} of 10`}>
            <span className="block text-xl font-bold tabular-nums">{c.worth.score.toFixed(1)}</span>
            <span className="block text-[10px] uppercase tracking-wide">worth joining /10</span>
          </span>
        )}
      </div>

      {running && (
        <div role="status" className="rounded-lg bg-indigo-50 p-3 text-sm dark:bg-indigo-950/40">
          <p>
            {c.stepLabel} ({c.step}/{c.steps}). Google runs in a background tab, about 10 seconds per search.
          </p>
          <div className="mt-2">
            <Bar value={c.step} max={c.steps} />
          </div>
        </div>
      )}
      {c.error && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">{c.error}</p>}
      {c.llmNote && <p className="text-xs text-slate-500">Local LLM: {c.llmNote}. Industry and fit use rules only.</p>}

      <div className="grid gap-3 lg:grid-cols-2">
        <Section title="Overview">
          <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1.5 text-sm">
            <dt className="text-slate-500">Type</dt>
            <dd>
              <span className="font-medium">{c.type?.type ?? '…'}</span>
              {c.type && <span className="block text-xs text-slate-500">{c.type.why}</span>}
            </dd>
            <dt className="text-slate-500">Employees</dt>
            <dd>
              {c.size ? `${c.size.value.label}` : 'Not found'}
              <Src href={c.size?.from} />
            </dd>
            <dt className="text-slate-500">Industry</dt>
            <dd>{c.industry ?? 'Not found'}</dd>
            {c.facts?.founded && (
              <>
                <dt className="text-slate-500">Founded</dt>
                <dd>{c.facts.founded}</dd>
              </>
            )}
            {c.facts?.funding && (
              <>
                <dt className="text-slate-500">Funding</dt>
                <dd>{c.facts.funding}</dd>
              </>
            )}
            {c.facts?.hq && (
              <>
                <dt className="text-slate-500">HQ</dt>
                <dd>{c.facts.hq}</dd>
              </>
            )}
          </dl>
          {c.summary && <p className="mt-3 text-sm">{c.summary}</p>}
          {c.products.length > 0 && (
            <div className="mt-3">
              <p className="mb-1 text-xs font-medium text-slate-500">Products / software</p>
              <ul className="flex flex-wrap gap-1.5">
                {c.products.map((p) => (
                  <li key={p} className="rounded-full bg-slate-100 px-2 py-0.5 text-xs dark:bg-slate-800">
                    {p}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Section>

        <Section title="Worth joining">
          {c.worth ? (
            <ul className="space-y-2 text-sm">
              {c.worth.parts.map((p) => (
                <li key={p.label}>
                  <div className="flex justify-between">
                    <span>{p.label}</span>
                    <span className="tabular-nums">
                      {p.value} / {p.max}
                    </span>
                  </div>
                  <Bar value={p.value} max={p.max} />
                </li>
              ))}
              <li className="pt-1 text-xs text-slate-500">A rough guide: reviews 50%, your fit 30%, stability 20%. Few reviews pull the review part towards neutral.</li>
            </ul>
          ) : (
            <p className="text-sm text-slate-500">After the searches finish.</p>
          )}
        </Section>

        <Section title="Employee reviews">
          <div className="grid grid-cols-2 gap-3 text-sm">
            {[
              ['Glassdoor', glass, 'glassdoor.co.in'],
              ['AmbitionBox', amb, 'ambitionbox.com'],
            ].map(([label, r, site]) => {
              const rating = r as (typeof c.ratings)[number] | undefined;
              return (
                <div key={label as string} className="rounded-md bg-slate-50 p-3 dark:bg-slate-800/50">
                  <p className="text-xs text-slate-500">{label as string}</p>
                  {rating ? (
                    <>
                      <p className="text-2xl font-semibold tabular-nums">
                        {rating.rating.toFixed(1)}
                        <span className="text-sm font-normal text-slate-500"> / 5</span>
                      </p>
                      <p className="text-xs">
                        {rating.reviews != null ? `${rating.reviews.toLocaleString()} reviews` : 'review count not shown'}
                        <Src href={rating.from} />
                      </p>
                    </>
                  ) : (
                    <p className="text-sm text-slate-500">
                      Not found.{' '}
                      <a className="text-indigo-600 hover:underline dark:text-indigo-400" target="_blank" rel="noreferrer" href={buildGoogleUrl(`site:${site as string} "${c.name}" reviews`, false)}>
                        Search ↗
                      </a>
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </Section>

        <Section title="My fit" right={c.fit ? <span className="rounded bg-slate-100 px-2 py-0.5 text-sm font-semibold tabular-nums dark:bg-slate-800">{c.fit.score}/100</span> : null}>
          {c.fit ? (
            <>
              {c.fit.summary && <p className="mb-2 text-sm">{c.fit.summary}</p>}
              <ul className="list-disc space-y-0.5 pl-5 text-sm">
                {c.fit.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-sm text-slate-500">After the searches finish.</p>
          )}
        </Section>

        <Section title={`Top people by seniority (${c.people.length})`}>
          {c.people.length ? (
            <ol className="space-y-1 text-sm">
              {c.people.map((p) => (
                <li key={p.url} className="flex items-baseline gap-2">
                  <a className="font-medium text-indigo-600 hover:underline dark:text-indigo-400" href={p.url} target="_blank" rel="noreferrer">
                    {p.name}
                  </a>
                  <span className="truncate text-slate-600 dark:text-slate-400">{p.title}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-slate-500">No public LinkedIn profiles found in the results.</p>
          )}
        </Section>

        <Section title="Recruiters and emails">
          {c.recruiters.length > 0 && (
            <ul className="mb-3 space-y-1 text-sm">
              {c.recruiters.map((p) => (
                <li key={p.url}>
                  <a className="font-medium text-indigo-600 hover:underline dark:text-indigo-400" href={p.url} target="_blank" rel="noreferrer">
                    {p.name}
                  </a>{' '}
                  <span className="text-slate-600 dark:text-slate-400">{p.title}</span>
                </li>
              ))}
            </ul>
          )}
          {c.emails.length ? (
            <ul className="space-y-1 text-sm">
              {c.emails.map((e) => (
                <li key={e.value} className="flex items-center gap-1">
                  <code className="text-xs">{e.value}</code>
                  <Copy text={e.value} />
                  <Src href={e.from} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">No email shown in the search results. Emails are only ever taken from results, never guessed.</p>
          )}
          {!c.recruiters.length && !c.emails.length && <p className="mt-1 text-xs text-slate-500">Tip: message a senior person in your function from the list instead.</p>}
        </Section>
      </div>

      <details className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-800">
        <summary className="cursor-pointer font-medium">Searches used ({c.queries.length})</summary>
        <ul className="mt-2 space-y-1">
          {c.queries.map((q) => (
            <li key={q.label}>
              <a className="text-indigo-600 hover:underline dark:text-indigo-400" href={buildGoogleUrl(q.q, false)} target="_blank" rel="noreferrer">
                {q.label}
              </a>{' '}
              <span className="text-xs text-slate-500">{q.blocked ? `stopped: ${q.blocked}` : `${q.results} results`}</span>
            </li>
          ))}
        </ul>
      </details>

      <div className="flex gap-2">
        <Button disabled={running} onClick={onRerun}>
          {running ? 'Researching…' : 'Research again'}
        </Button>
        <Button variant="danger" disabled={running} onClick={onDelete}>
          Delete
        </Button>
      </div>
    </div>
  );
}

export function CompaniesView({ target, onTargetHandled }: { target?: string | null; onTargetHandled?: () => void }) {
  const all = useLiveQuery(() => db.research.orderBy('updatedAt').reverse().toArray(), []);
  const [name, setName] = useState('');
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [error, setError] = useState('');

  const run = async (n: string) => {
    const clean = n.trim();
    if (!clean) return;
    setError('');
    const err = await startResearch(clean);
    if (err) return setError(err);
    setOpenKey(companyKey(clean) || clean.toLowerCase());
    setName('');
  };

  // "Research company" from a job: open the existing research, or start one.
  useEffect(() => {
    if (!target || all === undefined) return;
    const key = companyKey(target) || target.toLowerCase();
    if (all.some((c) => c.key === key)) setOpenKey(key);
    else void run(target);
    onTargetHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, all === undefined]);

  const open = all?.find((c) => c.key === openKey) ?? null;

  return (
    <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
      <aside className="space-y-3">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(name);
          }}
        >
          <label className="flex-1">
            <span className="sr-only">Company name</span>
            <input className={`${inputCls} w-full`} placeholder="Company name, e.g. Razorpay" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <Button variant="primary" type="submit" disabled={!name.trim()}>
            Research
          </Button>
        </form>
        {error && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-400">
            {error}
          </p>
        )}
        <p className="text-xs text-slate-500 dark:text-slate-400">About 9 Google searches in a background tab (1-2 minutes). If Google shows a CAPTCHA, it stops and keeps what it found.</p>
        <ul className="space-y-1">
          {all?.map((c) => (
            <li key={c.key}>
              <button
                type="button"
                onClick={() => setOpenKey(c.key)}
                className={cx('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm', c.key === openKey ? 'bg-indigo-50 dark:bg-indigo-950/40' : 'hover:bg-slate-50 dark:hover:bg-slate-800')}
              >
                <span className="flex-1 truncate font-medium">{c.name}</span>
                <span className="text-xs text-slate-500">{c.status === 'running' ? `${c.step}/${c.steps}` : c.type?.type.split(' ')[0]}</span>
                {c.worth && c.status !== 'running' && <span className={cx('rounded px-1.5 text-xs font-semibold tabular-nums', worthTone(c.worth.score))}>{c.worth.score.toFixed(1)}</span>}
              </button>
            </li>
          ))}
          {all?.length === 0 && <li className="text-sm text-slate-500">No companies researched yet.</li>}
        </ul>
      </aside>
      <div>
        {open ? (
          <Detail
            c={open}
            onRerun={() => void run(open.name)}
            onDelete={() => {
              void db.research.delete(open.id!);
              setOpenKey(null);
            }}
          />
        ) : (
          <p className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 dark:border-slate-700">Type a company name, or press "Research company" on any job.</p>
        )}
      </div>
    </div>
  );
}
