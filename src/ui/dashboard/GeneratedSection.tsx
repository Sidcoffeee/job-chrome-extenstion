import { useState } from 'react';
import { db } from '../../db/schema';
import { getSettings, logEvent, type FormFillMeta } from '../../db/repo';
import type { Job, JobEvent } from '../../db/types';
import { writeCoverLetter } from '../../forms/engine';
import { createProvider } from '../../llm/providers';
import { Button, cx, fmtDateTime } from '../components/ui';

const DOT = { green: 'bg-green-600', blue: 'bg-blue-600', yellow: 'bg-yellow-500' } as const;
const SOURCE_LABEL: Record<string, string> = { profile: 'profile', bank: 'answer bank', llm: 'generated', resume: 'resume', none: 'left for you' };

/** What the form assistant filled for this job (latest fill), and its cover letters. */
export function GeneratedSection({ job, events }: { job: Job; events: JobEvent[] }) {
  const fill = events.find((e) => e.type === 'form_filled');
  const meta = fill?.meta as FormFillMeta | undefined;
  const letterEvent = events.find((e) => typeof e.meta?.coverLetter === 'string');
  const letter = letterEvent?.meta?.coverLetter as string | undefined;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [edited, setEdited] = useState<string | null>(null);
  const text = edited ?? letter ?? '';

  const generate = async () => {
    setBusy(true);
    setError('');
    try {
      const [settings, profile, style] = await Promise.all([getSettings(db), db.profile.get('me'), db.files.get('coverLetterStyle')]);
      if (!profile) throw new Error('Import your profile first (Settings → Import your data).');
      const r = await writeCoverLetter(createProvider(settings.llm), profile.data, { title: job.title, company: job.company, description: job.description ?? job.rawText }, style?.text);
      if (!r.letter) throw new Error(r.error ?? 'no letter');
      await logEvent(db, job.id!, 'note', { text: 'Cover letter generated', coverLetter: r.letter });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="sec-gen" className="mb-5">
      <h3 id="sec-gen" className="mb-2 text-sm font-semibold">
        Generated answers & cover letter
      </h3>
      {meta ? (
        <div className="mb-3">
          <p className="mb-1 text-xs text-slate-500">
            Last fill {fmtDateTime(fill!.ts)}: {meta.green} from profile, {meta.blue} generated, {meta.yellow} left for you.
          </p>
          <ul className="max-h-64 space-y-1 overflow-auto rounded-md bg-slate-50 p-2 text-xs dark:bg-slate-950">
            {meta.fields.map((f) => (
              <li key={f.label} className="flex gap-2">
                <span aria-hidden="true" className={cx('mt-1 inline-block h-2 w-2 shrink-0 rounded-full', DOT[f.color as keyof typeof DOT] ?? DOT.yellow)} />
                <span>
                  <span className="font-medium">{f.label || '(no label)'}</span>
                  <span className="text-slate-500"> · {SOURCE_LABEL[f.source] ?? f.source}</span>
                  {f.value && <span className="block whitespace-pre-wrap break-words text-slate-700 dark:text-slate-300">{f.value.length > 300 ? `${f.value.slice(0, 300)}…` : f.value}</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="mb-2 text-sm text-slate-500">No form filled yet. Open the application page and click the JobHunter icon → Fill this page.</p>
      )}
      {letter && (
        <div className="mb-2">
          <div className="mb-1 flex items-center gap-2">
            <span className="text-xs text-slate-500">Cover letter ({letter.trim().split(/\s+/).length} words, {fmtDateTime(letterEvent!.ts)})</span>
            <Button
              variant="ghost"
              className="ml-auto"
              onClick={() => {
                void navigator.clipboard.writeText(text);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
          <label className="block">
            <span className="sr-only">Cover letter (editable)</span>
            <textarea className="h-60 w-full rounded-md border border-slate-300 bg-slate-50 p-3 text-xs dark:border-slate-700 dark:bg-slate-950" value={text} onChange={(e) => setEdited(e.target.value)} />
          </label>
          {edited !== null && edited !== letter && (
            <Button
              variant="ghost"
              onClick={async () => {
                await logEvent(db, job.id!, 'note', { text: 'Cover letter edited', coverLetter: edited });
                setEdited(null);
              }}
            >
              Save edit
            </Button>
          )}
        </div>
      )}
      <Button onClick={() => void generate()} disabled={busy} title="Uses your local LLM, your profile facts and cover-letter-style.md">
        {busy ? 'Writing…' : letter ? 'Write another cover letter' : 'Write cover letter'}
      </Button>
      {error && (
        <p role="alert" className="mt-1 text-xs text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
    </section>
  );
}
