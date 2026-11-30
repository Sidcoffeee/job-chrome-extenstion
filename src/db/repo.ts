import type { JobHunterDB } from './schema';
import type { EventType, FileId, Job, JobEvent, JobStatus, Run, StoredFile } from './types';
import { mergeSettings, type Settings } from '../lib/settings';
import type { Profile } from '../profile/schema';

// All writes go through here so that every status change is also an event ("anything I use is tracked").

const EVENT_STATUS: Partial<Record<EventType, JobStatus>> = {
  form_filled: 'form_filled',
  email_drafted: 'email_drafted',
  applied: 'applied',
  failed: 'failed',
  skipped: 'skipped',
};

export async function logEvent(db: JobHunterDB, jobId: number, type: EventType, meta?: Record<string, unknown>, ts = Date.now()) {
  return db.transaction('rw', db.jobs, db.events, async () => {
    const job = await db.jobs.get(jobId);
    if (!job) throw new Error(`Job ${jobId} not found`);
    const ev: JobEvent = { jobId, type, ts, ...(meta ? { meta } : {}) };
    const id = await db.events.add(ev);
    const patch: Partial<Job> = { lastEventType: type, lastEventAt: ts };
    const next = EVENT_STATUS[type];
    if (next) patch.status = next;
    await db.jobs.update(jobId, patch);
    return id;
  });
}

export async function setStatus(db: JobHunterDB, jobId: number, status: JobStatus, note?: string) {
  return db.transaction('rw', db.jobs, db.events, async () => {
    const job = await db.jobs.get(jobId);
    if (!job) throw new Error(`Job ${jobId} not found`);
    if (job.status === status) return;
    const ts = Date.now();
    await db.events.add({ jobId, type: 'status_changed', ts, meta: { from: job.status, to: status, ...(note ? { note } : {}) } });
    await db.jobs.update(jobId, { status, lastEventType: 'status_changed', lastEventAt: ts });
  });
}

export async function bulkSkip(db: JobHunterDB, jobIds: number[]) {
  return db.transaction('rw', db.jobs, db.events, async () => {
    for (const id of jobIds) await setStatus(db, id, 'skipped', 'bulk skip');
  });
}

export async function addNote(db: JobHunterDB, jobId: number, text: string) {
  const trimmed = text.trim();
  if (!trimmed) return;
  return logEvent(db, jobId, 'note', { text: trimmed });
}

/** Insert a newly found job plus its `found` event. Returns the id, or null if it is a duplicate. */
export async function addFoundJob(db: JobHunterDB, job: Omit<Job, 'id' | 'status' | 'lastEventType' | 'lastEventAt'>) {
  return db.transaction('rw', db.jobs, db.events, async () => {
    if (job.canonicalUrl && (await db.jobs.where('canonicalUrl').equals(job.canonicalUrl).count()) > 0) return null;
    if ((await db.jobs.where('dedupeKey').equals(job.dedupeKey).count()) > 0) return null;
    const ts = job.foundAt;
    const id = (await db.jobs.add({ ...job, status: 'found', lastEventType: 'found', lastEventAt: ts })) as number;
    await db.events.add({ jobId: id, type: 'found', ts, meta: { source: job.source } });
    return id;
  });
}

// ---- Settings, profile, files ---------------------------------------------

export async function getSettings(db: JobHunterDB): Promise<Settings> {
  const rec = await db.settings.get('app');
  return mergeSettings(rec?.value);
}

export async function saveSettings(db: JobHunterDB, patch: Partial<Settings>) {
  const cur = await getSettings(db);
  await db.settings.put({ key: 'app', value: { ...cur, ...patch } });
}

export async function saveProfile(db: JobHunterDB, data: Profile) {
  await db.profile.put({ id: 'me', importedAt: Date.now(), data });
}

export async function saveFile(db: JobHunterDB, file: Omit<StoredFile, 'importedAt'>) {
  await db.files.put({ ...file, importedAt: Date.now() });
}

export async function getFile(db: JobHunterDB, id: FileId) {
  return db.files.get(id);
}

// ---- Runs -----------------------------------------------------------------

export async function startRun(db: JobHunterDB, trigger: Run['trigger']): Promise<number> {
  return (await db.runs.add({ startedAt: Date.now(), trigger, status: 'running', sources: [] })) as number;
}

export async function finishRun(db: JobHunterDB, id: number, sources: Run['sources']) {
  const anyErr = sources.some((s) => s.error || s.needsAttention);
  const allErr = sources.length > 0 && sources.every((s) => s.error);
  await db.runs.update(id, { finishedAt: Date.now(), sources, status: allErr ? 'failed' : anyErr ? 'partial' : 'ok' });
}

export async function clearAll(db: JobHunterDB) {
  await db.transaction('rw', [db.jobs, db.events, db.answers, db.runs, db.profile, db.files, db.settings, db.seen, db.research], async () => {
    await Promise.all([db.jobs.clear(), db.events.clear(), db.answers.clear(), db.runs.clear(), db.profile.clear(), db.files.clear(), db.settings.clear(), db.seen.clear(), db.research.clear()]);
  });
}

// ---- Form assistant: fills, confirmations, answer bank -----------------------

export interface FormFillMeta {
  url: string;
  adapter: string;
  green: number;
  blue: number;
  yellow: number;
  fields: { label: string; value: string; source: string; color: string }[];
  coverLetter?: string;
}

/** Fills of the same page within 30 minutes (Easy Apply steps, refills) update one form_filled event. */
export async function recordFormFill(db: JobHunterDB, jobId: number, meta: FormFillMeta, now = Date.now()) {
  return db.transaction('rw', db.jobs, db.events, async () => {
    const last = await db.events.where('[jobId+ts]').between([jobId, now - 30 * 60_000], [jobId, Infinity]).reverse().toArray();
    const prev = last.find((e) => e.type === 'form_filled' && (e.meta as Partial<FormFillMeta> | undefined)?.adapter === meta.adapter);
    if (!prev) return logEvent(db, jobId, 'form_filled', { ...meta }, now);
    const old = prev.meta as unknown as FormFillMeta;
    // Merge by label: later steps add fields, refills replace them.
    const byLabel = new Map(old.fields.map((f) => [f.label, f]));
    for (const f of meta.fields) byLabel.set(f.label, f);
    const fields = [...byLabel.values()];
    const merged: FormFillMeta = {
      ...old,
      url: meta.url,
      fields,
      green: fields.filter((f) => f.color === 'green').length,
      blue: fields.filter((f) => f.color === 'blue').length,
      yellow: fields.filter((f) => f.color === 'yellow').length,
      coverLetter: meta.coverLetter ?? old.coverLetter,
    };
    await db.events.update(prev.id!, { meta: { ...merged }, ts: now });
    const job = await db.jobs.get(jobId);
    await db.jobs.update(jobId, { lastEventType: 'form_filled', lastEventAt: now, ...(job && job.status !== 'applied' ? { status: 'form_filled' as const } : {}) });
    return prev.id!;
  });
}

/** A confirmation page was seen after a fill: mark applied (once). */
export async function recordApplied(db: JobHunterDB, jobId: number, meta: Record<string, unknown>) {
  const job = await db.jobs.get(jobId);
  if (!job || job.status === 'applied') return false;
  await logEvent(db, jobId, 'applied', meta);
  return true;
}

/** Upsert answer-bank entries. A manual answer is never overwritten by a generated one. */
export async function saveAnswers(db: JobHunterDB, entries: Omit<import('./types').Answer, 'id'>[]) {
  return db.transaction('rw', db.answers, async () => {
    let n = 0;
    for (const e of entries) {
      if (!e.questionNormalized || !e.answer.trim()) continue;
      const cur = await db.answers.where('questionNormalized').equals(e.questionNormalized).first();
      if (cur && cur.source === 'manual' && e.source !== 'manual') continue;
      if (cur) await db.answers.update(cur.id!, { question: e.question, answer: e.answer, source: e.source, updatedAt: e.updatedAt });
      else await db.answers.add({ ...e });
      n++;
    }
    return n;
  });
}
