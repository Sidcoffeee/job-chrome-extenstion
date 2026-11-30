import { useState } from 'react';
import { db } from '../../db/schema';
import { getSettings, logEvent } from '../../db/repo';
import type { Job, JobEvent } from '../../db/types';
import { draftEmail } from '../../forms/email';
import { createProvider } from '../../llm/providers';
import { Button, inputCls } from '../components/ui';

/** Recruiter email as plain text to copy into your mail app (no Gmail automation). */
export function EmailSection({ job, events }: { job: Job; events: JobEvent[] }) {
  const last = events.find((e) => e.type === 'email_drafted');
  const [recruiter, setRecruiter] = useState('');
  const [subject, setSubject] = useState((last?.meta?.subject as string | undefined) ?? '');
  const [body, setBody] = useState((last?.meta?.body as string | undefined) ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const generate = async () => {
    setBusy(true);
    setMsg('');
    try {
      const [settings, profile, template] = await Promise.all([getSettings(db), db.profile.get('me'), db.files.get('emailTemplate')]);
      if (!profile) throw new Error('Import your profile first (Settings → Import your data).');
      const d = await draftEmail({ profile: profile.data, job, template: template?.text, recruiterName: recruiter, llm: createProvider(settings.llm) });
      setSubject(d.subject);
      setBody(d.body);
      setMsg(d.note ?? (d.whyFitSource === 'llm' ? 'The "why I fit" paragraph was written by your local LLM: review it.' : ''));
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    await navigator.clipboard.writeText(`${body}`);
    await logEvent(db, job.id!, 'email_drafted', { subject, body, to: job.applyEmail });
    setMsg('Copied. Paste it into your email, attach resume.pdf, and send it yourself.');
  };

  return (
    <section aria-labelledby="sec-email" className="mb-5">
      <h3 id="sec-email" className="mb-2 text-sm font-semibold">
        Email to recruiter
      </h3>
      {job.applyEmail && <p className="mb-2 text-sm">To: <span className="select-all font-medium">{job.applyEmail}</span></p>}
      <div className="mb-2 flex flex-wrap items-end gap-2">
        <label className="text-sm">
          <span className="block text-xs text-slate-500">Recruiter name (optional)</span>
          <input className={inputCls} placeholder="Hiring Team" value={recruiter} onChange={(e) => setRecruiter(e.target.value)} />
        </label>
        <Button onClick={() => void generate()} disabled={busy}>
          {busy ? 'Writing…' : body ? 'Write again' : 'Write email'}
        </Button>
      </div>
      {body && (
        <div className="space-y-2">
          <label className="block text-sm">
            <span className="block text-xs text-slate-500">Subject</span>
            <input className={`${inputCls} w-full`} value={subject} onChange={(e) => setSubject(e.target.value)} />
          </label>
          <label className="block text-sm">
            <span className="block text-xs text-slate-500">Body (edit freely)</span>
            <textarea className={`${inputCls} w-full font-mono text-xs`} rows={12} value={body} onChange={(e) => setBody(e.target.value)} />
          </label>
          <div className="flex gap-2">
            <Button variant="primary" onClick={() => void copy()}>
              Copy body
            </Button>
            <Button variant="ghost" onClick={() => void navigator.clipboard.writeText(subject)}>
              Copy subject
            </Button>
            {job.status !== 'applied' && (
              <Button
                className="ml-auto"
                onClick={async () => {
                  await logEvent(db, job.id!, 'applied', { via: 'email', to: job.applyEmail });
                  setMsg('Marked as applied (email sent).');
                }}
              >
                Mark as sent
              </Button>
            )}
          </div>
        </div>
      )}
      {msg && (
        <p role="status" className="mt-1 text-xs text-slate-600 dark:text-slate-400">
          {msg}
        </p>
      )}
    </section>
  );
}
