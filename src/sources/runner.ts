import type { JobHunterDB } from '../db/schema';
import { addFoundJob, getSettings, logEvent, saveSettings } from '../db/repo';
import type { Job, Run, RunTask, SourceRunResult } from '../db/types';
import type { SourceId } from '../lib/settings';
import { canonicalizeUrl, dedupeKey } from '../parsers/dedupe';
import { evaluateJob } from '../parsers/scorer';
import { truncate } from '../parsers/text';
import { HostBlockedError, HttpError, SourcePausedError, type Fetcher } from './http';
import type { LLMProvider } from '../llm/types';
import { classifyPosts } from './posts';
import type { GoogleSearchResult } from './types';
import { buildTasks } from './registry';
import type { RawJob, SourceTask } from './types';

/** A run still marked "running" after this long is considered abandoned and resumed (or closed). */
export const RESUME_WINDOW_MS = 12 * 3600_000;

export interface RunOptions {
  trigger: Run['trigger'];
  enabledSources: SourceId[];
  fetcher: Fetcher;
  now?: () => number;
  onProgress?: (run: Run) => void;
  /** Local LLM for classifying posts (Reddit, Google). Optional: rules-only without it. */
  llm?: LLMProvider;
  /** Google search in the user's Chrome (service worker). */
  googleSearch?: (q: string) => Promise<GoogleSearchResult>;
}

export function summarize(tasks: RunTask[]): SourceRunResult[] {
  const by = new Map<string, SourceRunResult & { errors: string[] }>();
  for (const t of tasks) {
    const s = by.get(t.source) ?? { source: t.source, fetched: 0, found: 0, newCount: 0, errors: [] };
    s.fetched! += t.fetched;
    s.found += t.found;
    s.newCount += t.newCount;
    if (t.error) s.errors.push(`${t.label}: ${t.error}`);
    if (t.needsAttention) s.needsAttention = true;
    by.set(t.source, s);
  }
  return [...by.values()].map(({ errors, ...s }) => (errors.length ? { ...s, error: errors.slice(0, 5).join(' · ') + (errors.length > 5 ? ` · +${errors.length - 5} more` : '') } : s));
}

function describeError(e: unknown): { error: string; needsAttention: boolean } {
  if (e instanceof HostBlockedError || e instanceof SourcePausedError) return { error: e.message, needsAttention: true };
  if (e instanceof HttpError && e.status === 404) return { error: 'not found (404): check the slug / name', needsAttention: false };
  return { error: e instanceof Error ? e.message : String(e), needsAttention: false };
}

/** Convert, score and store one source's postings. Returns counts. Idempotent: duplicates are skipped by addFoundJob. */
export async function ingest(db: JobHunterDB, raws: RawJob[], now: number): Promise<{ found: number; newCount: number }> {
  const settings = await getSettings(db);
  let found = 0;
  let newCount = 0;
  for (const r of raws) {
    if (!r.url || !r.title) continue;
    const ev = evaluateJob({ title: r.title, location: r.location, text: r.description, postedAt: r.postedAt, curated: r.curated }, settings.criteria, now);
    if (!ev.accept) {
      if (r.description) await enrichExisting(db, { canonicalUrl: canonicalizeUrl(r.url), description: truncate(r.description, 12_000), expMin: ev.expMin, expMax: ev.expMax }, false);
      continue;
    }
    found++;
    const job: Omit<Job, 'id' | 'status' | 'lastEventType' | 'lastEventAt'> = {
      canonicalUrl: canonicalizeUrl(r.url),
      dedupeKey: dedupeKey(r.company, r.title, r.location),
      title: r.title.trim(),
      company: r.company.trim(),
      location: r.location.trim() || '—',
      expMin: ev.expMin,
      expMax: ev.expMax,
      source: r.source,
      applyMethod: r.applyMethod,
      ...(r.applyUrl ? { applyUrl: r.applyUrl } : {}),
      ...(r.applyEmail ? { applyEmail: r.applyEmail } : {}),
      ...(r.rawText ? { rawText: truncate(r.rawText, 20_000) } : {}),
      ...(r.description ? { description: truncate(r.description, 12_000) } : {}),
      ...(r.postedAt ? { postedAt: r.postedAt } : {}),
      foundAt: now,
      score: ev.score,
      scoreReasons: [...ev.reasons, ...(r.notes ?? [])],
    };
    try {
      if ((await addFoundJob(db, job)) != null) newCount++;
      else if (r.description) await enrichExisting(db, job, ev.accept);
    } catch (e) {
      // ConstraintError = a concurrent insert of the same URL; treat as a duplicate.
      if (!(e instanceof Error && e.name === 'ConstraintError')) throw e;
    }
  }
  return { found, newCount };
}

/**
 * A job seen again with a description it lacked (e.g. a LinkedIn job card, then its detail pane): store the
 * description and re-score. If the fuller text now fails the criteria (say, "5+ years"), the job is auto-skipped.
 */
async function enrichExisting(db: JobHunterDB, job: Pick<Job, 'canonicalUrl' | 'description' | 'expMin' | 'expMax'> & Partial<Pick<Job, 'score' | 'scoreReasons'>>, stillAccepted: boolean) {
  const existing = job.canonicalUrl ? await db.jobs.where('canonicalUrl').equals(job.canonicalUrl).first() : undefined;
  if (!existing || existing.description) return;
  await db.jobs.update(existing.id!, { description: job.description, expMin: job.expMin, expMax: job.expMax, ...(stillAccepted && job.score != null ? { score: job.score, scoreReasons: job.scoreReasons } : {}) });
  if (!stillAccepted && existing.status === 'found') await logEvent(db, existing.id!, 'skipped', { reason: 'auto-skipped: full description fails your criteria' });
}

/**
 * Run (or resume) discovery. Each task's result is written to the run record as soon as it finishes, so a run
 * interrupted by Chrome closing resumes at the first pending task. Per-host blocks (429/403) skip the rest of that host.
 */
export async function runDiscovery(db: JobHunterDB, opts: RunOptions): Promise<Run> {
  const now = opts.now ?? Date.now;
  const settings = await getSettings(db);
  const all = buildTasks(settings, opts.enabledSources);
  const byKey = new Map(all.map((t) => [t.key, t]));

  let run = await findResumableRun(db, now());
  if (!run) {
    const tasks: RunTask[] = all.map((t) => ({ key: t.key, source: t.source, label: t.label, status: 'pending', fetched: 0, found: 0, newCount: 0 }));
    const id = (await db.runs.add({ startedAt: now(), trigger: opts.trigger, status: 'running', sources: [], tasks })) as number;
    run = (await db.runs.get(id))!;
  }
  const runId = run.id!;
  const tasks = run.tasks ?? [];
  const blockedSources = new Set<string>();
  const classify = async (posts: Parameters<typeof classifyPosts>[1]) => (await classifyPosts(db, posts, settings.criteria, opts.llm)).raws;

  for (const t of tasks) {
    if (t.status !== 'pending') continue;
    const def: SourceTask | undefined = byKey.get(t.key);
    if (!def) {
      Object.assign(t, { status: 'skipped', error: 'source turned off or removed since this run started' });
    } else if (settings.paused[t.source as SourceId]) {
      const p = settings.paused[t.source as SourceId]!;
      Object.assign(t, { status: 'skipped', error: `paused since ${new Date(p.at).toLocaleDateString()}: ${p.reason}. Resume in Settings → Sources`, needsAttention: true });
    } else if (blockedSources.has(t.source)) {
      Object.assign(t, { status: 'skipped', error: 'skipped: host blocked earlier in this run', needsAttention: true });
    } else {
      try {
        const raws = await def.run({ fetcher: opts.fetcher, settings, now: now(), classify, googleSearch: opts.googleSearch });
        const counts = await ingest(db, raws, now());
        Object.assign(t, { status: 'done', fetched: raws.length, ...counts });
      } catch (e) {
        const d = describeError(e);
        Object.assign(t, { status: 'error', ...d });
        if (e instanceof HostBlockedError || e instanceof SourcePausedError) blockedSources.add(t.source);
        if (e instanceof SourcePausedError) {
          settings.paused = { ...settings.paused, [t.source]: { at: now(), reason: e.reason } };
          await saveSettings(db, { paused: settings.paused });
        }
      }
    }
    await db.runs.update(runId, { tasks, sources: summarize(tasks) });
    opts.onProgress?.({ ...run, tasks, sources: summarize(tasks) });
  }

  const sources = summarize(tasks);
  const errored = tasks.filter((t) => t.status === 'error' || t.needsAttention).length;
  const status: Run['status'] = tasks.length > 0 && errored === tasks.length ? 'failed' : errored ? 'partial' : 'ok';
  await db.runs.update(runId, { finishedAt: now(), status, sources, tasks });
  return (await db.runs.get(runId))!;
}

async function findResumableRun(db: JobHunterDB, now: number): Promise<Run | undefined> {
  const running = await db.runs.where('status').equals('running').toArray();
  let resumable: Run | undefined;
  for (const r of running) {
    if (!resumable && now - r.startedAt < RESUME_WINDOW_MS && r.tasks?.some((t) => t.status === 'pending')) resumable = r;
    else if (r !== resumable) await db.runs.update(r.id!, { status: 'failed', finishedAt: now, sources: [...(r.sources ?? []), { source: 'runner', found: 0, newCount: 0, error: 'run was interrupted and abandoned' }] });
  }
  return resumable;
}

/** For the startup catch-up: when did the last run finish? */
export async function lastFinishedRunAt(db: JobHunterDB): Promise<number | undefined> {
  const last = await db.runs.orderBy('startedAt').reverse().filter((r) => r.finishedAt != null).first();
  return last?.finishedAt;
}
