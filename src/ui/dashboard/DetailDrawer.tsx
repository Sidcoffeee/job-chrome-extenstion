import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { db } from '../../db/schema';
import { addNote, logEvent, setStatus } from '../../db/repo';
import { FAILURE_REASONS, JOB_STATUSES, type FailureReason, type JobEvent, type JobStatus } from '../../db/types';
import { openJobPage } from '../../lib/messages';
import { formatExperience } from '../../lib/filters';
import { Button, fmtDateTime, inputCls, ScorePill, STATUS_LABEL, StatusBadge } from '../components/ui';
import { APPLY_LABEL } from './FilterBar';
import { GeneratedSection } from './GeneratedSection';
import { EmailSection } from './EmailSection';

function describeEvent(e: JobEvent): string {
  const m = e.meta ?? {};
  switch (e.type) {
    case 'status_changed':
      return `Status ${String(m.from)} → ${String(m.to)}${m.note ? ` (${String(m.note)})` : ''}`;
    case 'note':
      return String(m.text ?? '');
    case 'form_filled':
      return `Form filled: ${String(m.green ?? 0)} from profile, ${String(m.blue ?? 0)} generated, ${String(m.yellow ?? 0)} left blank`;
    case 'failed':
      return `Failed${m.reason ? `: ${String(m.reason).replace('_', ' ')}` : ''}`;
    case 'email_drafted':
      return `Email drafted${m.subject ? `: ${String(m.subject)}` : ''}`;
    case 'applied':
      return `Applied${m.detectedBy ? ` (detected: ${String(m.detectedBy)})` : ''}`;
    case 'found':
      return `Found via ${String(m.source ?? 'unknown source')}`;
    default:
      return e.type.replace('_', ' ');
  }
}

export function DetailDrawer({ jobId, onClose, onResearch }: { jobId: number; onClose: () => void; onResearch?: (company: string) => void }) {
  const job = useLiveQuery(() => db.jobs.get(jobId), [jobId]);
  const events = useLiveQuery(() => db.events.where('[jobId+ts]').between([jobId, -Infinity], [jobId, Infinity]).reverse().toArray(), [jobId]);
  const [note, setNote] = useState('');
  const [reason, setReason] = useState<FailureReason>('unsupported_form');
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    opener.current = document.activeElement;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      (opener.current as HTMLElement | null)?.focus?.();
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-20 flex justify-end">
      <div className="absolute inset-0 bg-slate-900/30" aria-hidden="true" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="drawer-title"
        tabIndex={-1}
        className="relative h-full w-full max-w-xl overflow-y-auto bg-white p-6 shadow-xl outline-none dark:bg-slate-900"
      >
        {!job ? (
          <p>Loading…</p>
        ) : (
          <>
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 id="drawer-title" className="text-lg font-semibold">
                  {job.title}
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  {job.company} · {job.location}
                </p>
              </div>
              <Button variant="ghost" onClick={onClose} aria-label="Close details (Esc)">
                ✕
              </Button>
            </div>

            <div className="mb-5 flex flex-wrap items-center gap-3">
              <ScorePill score={job.score} />
              <StatusBadge status={job.status} />
              <label className="ml-auto text-sm">
                <span className="sr-only">Change status</span>
                <select className={inputCls} value={job.status} onChange={(e) => setStatus(db, jobId, e.target.value as JobStatus)}>
                  {JOB_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {STATUS_LABEL[s]}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="mb-5 flex flex-wrap items-center gap-2">
              {onResearch && job.company && (
                <Button onClick={() => onResearch(job.company)} title="Size, industry, products, people, recruiter emails, Glassdoor and AmbitionBox ratings, your fit">
                  Research company
                </Button>
              )}
              {(job.applyUrl || job.canonicalUrl) && (
                <Button variant="primary" onClick={() => void openJobPage(jobId, (job.applyUrl ?? job.canonicalUrl)!)} title="Opens it in a new tab and logs 'opened'. Filling the form in that tab is tracked on this job, and short links (lnkd.in) are resolved to the real form.">
                  Open apply page
                </Button>
              )}
              <label className="ml-auto text-sm">
                <span className="sr-only">Failure reason</span>
                <select className={inputCls} value={reason} onChange={(e) => setReason(e.target.value as FailureReason)}>
                  {FAILURE_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {r.replace('_', ' ')}
                    </option>
                  ))}
                </select>
              </label>
              <Button variant="danger" onClick={() => void logEvent(db, jobId, 'failed', { reason })}>
                Log failure
              </Button>
            </div>

            <section aria-labelledby="sec-parsed" className="mb-5">
              <h3 id="sec-parsed" className="mb-2 text-sm font-semibold">
                Parsed fields
              </h3>
              <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-sm">
                <dt className="text-slate-500">Experience</dt>
                <dd>{formatExperience(job)}</dd>
                <dt className="text-slate-500">Source</dt>
                <dd>{job.source}</dd>
                <dt className="text-slate-500">Apply via</dt>
                <dd>{APPLY_LABEL[job.applyMethod]}</dd>
                {job.applyEmail && (
                  <>
                    <dt className="text-slate-500">Apply email</dt>
                    <dd className="break-all">{job.applyEmail}</dd>
                  </>
                )}
                {job.applyUrl && (
                  <>
                    <dt className="text-slate-500">Apply link</dt>
                    <dd className="break-all">
                      <a className="text-indigo-600 hover:underline dark:text-indigo-400" href={job.applyUrl} target="_blank" rel="noreferrer">
                        {job.applyUrl}
                      </a>
                    </dd>
                  </>
                )}
                {job.canonicalUrl && (
                  <>
                    <dt className="text-slate-500">Posting</dt>
                    <dd className="break-all">
                      <a className="text-indigo-600 hover:underline dark:text-indigo-400" href={job.canonicalUrl} target="_blank" rel="noreferrer">
                        {job.canonicalUrl}
                      </a>
                    </dd>
                  </>
                )}
                <dt className="text-slate-500">Found</dt>
                <dd>{fmtDateTime(job.foundAt)}</dd>
                {job.postedAt && (
                  <>
                    <dt className="text-slate-500">Posted</dt>
                    <dd>{fmtDateTime(job.postedAt)}</dd>
                  </>
                )}
              </dl>
            </section>

            <section aria-labelledby="sec-score" className="mb-5">
              <h3 id="sec-score" className="mb-2 text-sm font-semibold">
                Why this score
              </h3>
              <ul className="list-disc space-y-0.5 pl-5 text-sm">
                {job.scoreReasons.length ? job.scoreReasons.map((r) => <li key={r}>{r}</li>) : <li>No reasons recorded.</li>}
              </ul>
            </section>

            {job.rawText && (
              <section aria-labelledby="sec-raw" className="mb-5">
                <h3 id="sec-raw" className="mb-2 text-sm font-semibold">
                  Raw post text
                </h3>
                <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded-md bg-slate-50 p-3 text-xs dark:bg-slate-950">{job.rawText}</pre>
              </section>
            )}

            {job.description && !job.rawText && (
              <section aria-labelledby="sec-desc" className="mb-5">
                <h3 id="sec-desc" className="mb-2 text-sm font-semibold">
                  Job description
                </h3>
                <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-slate-50 p-3 text-xs dark:bg-slate-950">{job.description}</pre>
              </section>
            )}

            <EmailSection key={`${job.id}-${events ? 1 : 0}`} job={job} events={events ?? []} />
            <GeneratedSection job={job} events={events ?? []} />

            <section aria-labelledby="sec-tl">
              <h3 id="sec-tl" className="mb-2 text-sm font-semibold">
                Timeline
              </h3>
              <form
                className="mb-3 flex gap-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  await addNote(db, jobId, note);
                  setNote('');
                }}
              >
                <label className="flex-1">
                  <span className="sr-only">Add a note</span>
                  <input className={`${inputCls} w-full`} placeholder="Add a note…" value={note} onChange={(e) => setNote(e.target.value)} />
                </label>
                <Button type="submit" disabled={!note.trim()}>
                  Add
                </Button>
              </form>
              <ol className="space-y-2 border-l border-slate-200 pl-4 dark:border-slate-700">
                {(events ?? []).map((e) => (
                  <li key={e.id} className="text-sm">
                    <span className="block text-xs text-slate-500">{fmtDateTime(e.ts)}</span>
                    {describeEvent(e)}
                  </li>
                ))}
              </ol>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
