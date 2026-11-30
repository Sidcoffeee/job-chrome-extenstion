import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { JobHunterDB } from '../src/db/schema';
import { saveSettings } from '../src/db/repo';
import { HostBlockedError } from '../src/sources/http';
import { runDiscovery } from '../src/sources/runner';
import { fixtureFetcher } from './helpers';

// Milestone 2 integration test: tasks → fetch (fixtures) → score → store → dedupe → run log → resume.

const fx = (name: string) => readFileSync(new URL(`./fixtures/sources/${name}`, import.meta.url), 'utf8');
const NOW = Date.UTC(2026, 10, 26, 3);
const dbs: JobHunterDB[] = [];
afterEach(async () => {
  for (const d of dbs.splice(0)) await d.delete();
});

async function setup() {
  const db = new JobHunterDB(`runner-${Math.random()}`);
  dbs.push(db);
  await saveSettings(db, {
    companies: [
      { name: 'Razorpay', ats: 'greenhouse', slug: 'razorpaysoftwareprivatelimited', enabled: true },
      { name: 'CRED', ats: 'lever', slug: 'cred', enabled: true },
      { name: 'Paused Co', ats: 'lever', slug: 'paused', enabled: false },
    ],
  });
  return db;
}

const routes = () => ({
  'boards-api.greenhouse.io': fx('greenhouse-razorpay.json'),
  'api.lever.co/v0/postings/cred': fx('lever-cred.json'),
  'thefintechpm.my.canva.site': fx('fintechpm-page.html'),
  'gviz/tq': fx('fintechpm-sheet.csv'),
});

describe('runDiscovery', () => {
  it('stores only Delhi NCR, 1-3 yr PM roles, logs the run, and is idempotent', async () => {
    const db = await setup();
    const run = await runDiscovery(db, { trigger: 'manual', enabledSources: ['greenhouse', 'lever', 'fintechpm'], fetcher: fixtureFetcher(routes()), now: () => NOW });

    expect(run.status).toBe('ok');
    expect(run.tasks!.map((t) => t.key)).toEqual(['greenhouse:razorpaysoftwareprivatelimited', 'lever:cred', 'fintechpm']); // paused company skipped
    const jobs = await db.jobs.toArray();
    const titles = jobs.map((j) => `${j.company}: ${j.title} @ ${j.location}`);
    // Greenhouse: APM Gurugram kept; Bengaluru PM (location) and Senior PM 6+ yrs (title/exp) rejected.
    expect(titles).toContain('Razorpay: Associate Product Manager - Payments (SYNTHETIC FIXTURE) @ Gurugram');
    expect(titles).not.toContain('Razorpay: Product Manager (SYNTHETIC FIXTURE) @ Bengaluru');
    expect(titles.some((t) => t.includes('Senior Product Manager'))).toBe(false);
    // Lever: multi-city Bengaluru + Gurugram kept.
    expect(titles).toContain('CRED: Product Owner, Rewards (SYNTHETIC FIXTURE) @ Bengaluru; Gurugram');
    // Every stored job is in NCR.
    expect(jobs.every((j) => /gurugram|gurgaon|noida|delhi|ncr|faridabad|ghaziabad/i.test(j.location))).toBe(true);

    const apm = jobs.find((j) => j.title.startsWith('Associate Product Manager'))!;
    expect(apm).toMatchObject({ status: 'found', expMin: 2, expMax: 4, canonicalUrl: 'https://job-boards.greenhouse.io/razorpaysoftwareprivatelimited/jobs/9000001' });
    expect(apm.score).toBeGreaterThanOrEqual(90);
    expect(await db.events.where('jobId').equals(apm.id!).count()).toBe(1);

    const gh = run.sources.find((s) => s.source === 'greenhouse')!;
    expect(gh).toMatchObject({ fetched: 9, found: 1, newCount: 1 });

    const again = await runDiscovery(db, { trigger: 'manual', enabledSources: ['greenhouse', 'lever', 'fintechpm'], fetcher: fixtureFetcher(routes()), now: () => NOW + 1000 });
    expect(again.sources.reduce((a, s) => a + s.newCount, 0)).toBe(0);
    expect(await db.jobs.count()).toBe(jobs.length);
  });

  it('a 429 on one host flags that source and skips its remaining tasks; other sources still run', async () => {
    const db = await setup();
    await saveSettings(db, {
      companies: [
        { name: 'A', ats: 'lever', slug: 'a', enabled: true },
        { name: 'B', ats: 'lever', slug: 'b', enabled: true },
        { name: 'Razorpay', ats: 'greenhouse', slug: 'razorpaysoftwareprivatelimited', enabled: true },
      ],
    });
    const f = fixtureFetcher({
      'api.lever.co': () => {
        throw new HostBlockedError(429, 'https://api.lever.co/v0/postings/a');
      },
      'boards-api.greenhouse.io': fx('greenhouse-razorpay.json'),
    });
    const run = await runDiscovery(db, { trigger: 'alarm', enabledSources: ['lever', 'greenhouse'], fetcher: f, now: () => NOW });
    expect(run.status).toBe('partial');
    expect(run.tasks!.map((t) => t.status)).toEqual(['error', 'skipped', 'done']);
    expect(f.calls.filter((u) => u.includes('lever'))).toHaveLength(1);
    expect(run.sources.find((s) => s.source === 'lever')).toMatchObject({ needsAttention: true });
  });

  it('resumes an interrupted run at its first pending task', async () => {
    const db = await setup();
    const id = (await db.runs.add({
      startedAt: NOW - 60_000,
      trigger: 'alarm',
      status: 'running',
      sources: [],
      tasks: [
        { key: 'greenhouse:razorpaysoftwareprivatelimited', source: 'greenhouse', label: 'Razorpay', status: 'done', fetched: 9, found: 1, newCount: 1 },
        { key: 'lever:cred', source: 'lever', label: 'CRED', status: 'pending', fetched: 0, found: 0, newCount: 0 },
      ],
    })) as number;
    const f = fixtureFetcher(routes());
    const run = await runDiscovery(db, { trigger: 'startup', enabledSources: ['greenhouse', 'lever'], fetcher: f, now: () => NOW });
    expect(run.id).toBe(id);
    expect(f.calls).toEqual(['https://api.lever.co/v0/postings/cred?mode=json']);
    expect(run).toMatchObject({ status: 'ok', trigger: 'alarm' });
    expect(run.sources.find((s) => s.source === 'greenhouse')).toMatchObject({ newCount: 1 });
  });
});
