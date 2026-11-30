import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { db } from '../../db/schema';
import { getSettings, saveFile, saveProfile, saveSettings } from '../../db/repo';
import type { FileId } from '../../db/types';
import { parseJsonText, validateProfile } from '../../profile/validate';
import { validateCompanies, validateEmailTemplate, validateQueries, validateResume, validateStyleNotes } from '../../lib/userData';
import { Button, Card, fmtDateTime, inputCls, Messages } from '../components/ui';
import { ProfileFormSection } from './ProfileFormSection';

type Outcome = { ok?: string; errors?: string[]; warnings?: string[] };

interface RowProps {
  label: string;
  fileName: string;
  accept: string;
  status?: string;
  help: string;
  onFile: (f: File) => Promise<Outcome>;
}

function ImportRow({ label, fileName, accept, status, help, onFile }: RowProps) {
  const ref = useRef<HTMLInputElement>(null);
  const [out, setOut] = useState<Outcome>({});
  const [busy, setBusy] = useState(false);
  const inputId = `file-${fileName}`;
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-56 flex-1">
          <label htmlFor={inputId} className="font-medium">
            {label} <code className="text-xs text-slate-500">{fileName}</code>
          </label>
          <p className="text-xs text-slate-500 dark:text-slate-400">{help}</p>
        </div>
        <span className={status ? 'text-sm text-emerald-700 dark:text-emerald-400' : 'text-sm text-slate-500'}>{status ?? 'Not imported'}</span>
        <Button variant="primary" disabled={busy} onClick={() => ref.current?.click()} aria-describedby={`${inputId}-msg`}>
          {status ? 'Replace…' : 'Choose file…'}
        </Button>
        <input
          id={inputId}
          ref={ref}
          type="file"
          accept={accept}
          className="sr-only"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            setBusy(true);
            try {
              setOut(await onFile(f));
            } catch (err) {
              setOut({ errors: [err instanceof Error ? err.message : String(err)] });
            } finally {
              setBusy(false);
            }
          }}
        />
      </div>
      <div id={`${inputId}-msg`}>
        <Messages {...out} />
      </div>
    </li>
  );
}

async function importJson<T>(f: File, validate: (d: unknown) => { ok: true; value: T; warnings: string[] } | { ok: false; errors: string[] }) {
  const parsed = parseJsonText(await f.text());
  if (!parsed.ok) return { ok: false as const, errors: [parsed.error] };
  return validate(parsed.value);
}

async function importText(id: FileId, f: File, validate: (t: string) => { ok: true; warnings: string[] } | { ok: false; errors: string[] }): Promise<Outcome> {
  const text = await f.text();
  const v = validate(text);
  if (!v.ok) return { errors: v.errors };
  await saveFile(db, { id, name: f.name, mimeType: f.type || 'text/markdown', size: f.size, text });
  return { ok: `Imported ${f.name}.`, warnings: v.warnings };
}

/** Paste box for a text template (email template, cover-letter style), saved like an imported .md file. */
function TextPaste({ id, label, help, placeholder, validate, stored }: { id: FileId; label: string; help: string; placeholder: string; validate: (t: string) => { ok: true; warnings: string[] } | { ok: false; errors: string[] }; stored?: string }) {
  const [text, setText] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [out, setOut] = useState<Outcome>({});
  useEffect(() => {
    if (loaded || stored === undefined) return;
    setText(stored);
    setLoaded(true);
  }, [stored, loaded]);
  const inputId = `paste-${id}`;
  return (
    <div className="py-3">
      <label htmlFor={inputId} className="block font-medium">
        {label}
      </label>
      <p className="text-xs text-slate-500 dark:text-slate-400">{help}</p>
      <textarea id={inputId} rows={7} className={`${inputCls} mt-1 w-full`} placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} />
      <Button
        variant="primary"
        className="mt-1"
        onClick={async () => {
          const v = validate(text);
          if (!v.ok) return setOut({ errors: v.errors });
          await saveFile(db, { id, name: `${id === 'emailTemplate' ? 'email-template' : 'cover-letter-style'}.md`, mimeType: 'text/markdown', size: new Blob([text]).size, text });
          setOut({ ok: `${label} saved.`, warnings: v.warnings });
        }}
      >
        Save
      </Button>
      <Messages {...out} />
    </div>
  );
}

export function ImportSection() {
  const profile = useLiveQuery(() => db.profile.get('me'));
  const files = useLiveQuery(() => db.files.toArray(), []);
  const settings = useLiveQuery(() => getSettings(db));
  const fileStatus = (id: FileId) => {
    const f = files?.find((x) => x.id === id);
    return f ? `${f.name} · ${(f.size / 1024).toFixed(0)} KB · ${fmtDateTime(f.importedAt)}` : undefined;
  };
  const storedText = (id: FileId) => (files === undefined ? undefined : (files.find((x) => x.id === id)?.text ?? ''));

  return (
    <Card id="import" title="Your data">
      <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">
        Everything here is stored in this browser only. Nothing is uploaded anywhere.
        {profile && <span className="text-emerald-700 dark:text-emerald-400"> Profile saved {fmtDateTime(profile.importedAt)}.</span>}
      </p>

      <h3 className="mb-2 text-sm font-semibold">Profile</h3>
      <ProfileFormSection stored={profile === undefined ? undefined : (profile ?? null)} />

      <ul className="mt-4 divide-y divide-slate-200 border-t border-slate-200 dark:divide-slate-800 dark:border-slate-800">
        <ImportRow
          label="Resume"
          fileName="resume.pdf"
          accept="application/pdf,.pdf"
          help="The single PDF attached to every application. Max 5 MB."
          status={fileStatus('resume')}
          onFile={async (f) => {
            const bytes = await f.arrayBuffer();
            const v = validateResume(bytes, f.name);
            if (!v.ok) return { errors: v.errors };
            await saveFile(db, { id: 'resume', name: f.name, mimeType: 'application/pdf', size: f.size, data: bytes });
            return { ok: `Imported ${f.name}.` };
          }}
        />
      </ul>
      {files?.some((f) => f.id === 'resume') && <ResumePreviewButton />}

      <div className="divide-y divide-slate-200 border-t border-slate-200 dark:divide-slate-800 dark:border-slate-800">
        <TextPaste
          id="emailTemplate"
          label="Recruiter email template"
          help="Paste your email. Placeholders: {{company}} {{role}} {{recruiter_name}} {{location}} {{why_fit}} {{my_name}}"
          placeholder={'Hi {{recruiter_name}},\n\nI saw the {{role}} opening at {{company}}. {{why_fit}}\n\nResume attached.\n\nThanks,\n{{my_name}}'}
          validate={validateEmailTemplate}
          stored={storedText('emailTemplate')}
        />
        <TextPaste
          id="coverLetterStyle"
          label="Cover-letter style notes"
          help="How generated cover letters should sound: tone, length, structure, things to avoid."
          placeholder={'150-200 words. Plain, direct, no clichés.\nOpen with one concrete result. End with one line on why this company.'}
          validate={validateStyleNotes}
          stored={storedText('coverLetterStyle')}
        />
      </div>

      <details className="mt-3 rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-800">
        <summary className="cursor-pointer font-medium">Import from files (JSON / Markdown)</summary>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Only if you already have the files. Companies and queries can also be added one by one in their own sections below.</p>
      <ul className="divide-y divide-slate-200 dark:divide-slate-800">
        <ImportRow
          label="Profile"
          fileName="profile.json"
          accept="application/json,.json"
          help="Your facts. Schema: docs/profile.schema.json. Blank sensitive fields stay blank on forms."
          status={profile ? `${profile.data.name} · ${fmtDateTime(profile.importedAt)}` : undefined}
          onFile={async (f) => {
            const v = await importJson(f, validateProfile);
            if (!v.ok) return { errors: v.errors };
            await saveProfile(db, v.value);
            return { ok: `Profile for ${v.value.name} imported. Reload this page to see it in the form above.`, warnings: v.warnings };
          }}
        />
        <ImportRow
          label="Email template"
          fileName="email-template.md"
          accept=".md,.txt,text/markdown,text/plain"
          help="Placeholders: {{company}} {{role}} {{recruiter_name}} {{location}} {{why_fit}} {{my_name}}"
          status={fileStatus('emailTemplate')}
          onFile={(f) => importText('emailTemplate', f, validateEmailTemplate)}
        />
        <ImportRow
          label="Cover-letter style"
          fileName="cover-letter-style.md"
          accept=".md,.txt,text/markdown,text/plain"
          help="Tone and structure notes for generated cover letters."
          status={fileStatus('coverLetterStyle')}
          onFile={(f) => importText('coverLetterStyle', f, validateStyleNotes)}
        />
        <ImportRow
          label="Companies"
          fileName="companies.json"
          accept="application/json,.json"
          help='List of { "name", "ats": greenhouse|lever|ashby|workable|smartrecruiters, "slug", "enabled"? }'
          status={settings && settings.companies.length ? `${settings.companies.length} companies` : undefined}
          onFile={async (f) => {
            const v = await importJson(f, validateCompanies);
            if (!v.ok) return { errors: v.errors };
            await saveSettings(db, { companies: v.value });
            return { ok: `Imported ${v.value.length} companies.`, warnings: v.warnings };
          }}
        />
        <ImportRow
          label="Google queries"
          fileName="queries.json"
          accept="application/json,.json"
          help='List of query strings, or { "q", "enabled" } objects.'
          status={settings && settings.queries.length ? `${settings.queries.length} queries` : undefined}
          onFile={async (f) => {
            const v = await importJson(f, validateQueries);
            if (!v.ok) return { errors: v.errors };
            await saveSettings(db, { queries: v.value });
            return { ok: `Imported ${v.value.length} queries.` };
          }}
        />
      </ul>
      </details>
    </Card>
  );
}

function ResumePreviewButton() {
  return (
    <Button
      variant="ghost"
      className="mt-2"
      onClick={async () => {
        const f = await db.files.get('resume');
        if (!f?.data) return;
        const url = URL.createObjectURL(new Blob([f.data], { type: 'application/pdf' }));
        window.open(url, '_blank', 'noopener');
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }}
    >
      Open stored resume ↗
    </Button>
  );
}
