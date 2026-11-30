import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { JobHunterDB } from '../src/db/schema';
import { getSettings, saveSettings } from '../src/db/repo';
import { ingestCaptured } from '../src/sources/posts';
import { runDiscovery } from '../src/sources/runner';
import { fixtureFetcher } from './helpers';
import { fakeLLM } from './llm.test';
import { post } from './postParser.test';

// Milestone 3 integration test: captured posts + job cards → classifier (fake LLM) → scorer → DB; Google pause.

const dbs: JobHunterDB[] = [];
const fresh = () => {
  const d = new JobHunterDB(`posts-${Math.random()}`);
  dbs.push(d);
  return d;
};
afterEach(async () => {
  for (const d of dbs.splice(0)) await d.delete();
});
const yes = (extra = {}) => JSON.stringify({ isHiringPost: true, isTargetRole: true, title: null, company: null, location: null, expMin: null, expMax: null, reason: 'APM opening', ...extra });

describe('ingestCaptured (LinkedIn passive capture path)', () => {
  it('stores the two hiring posts with apply details, drops noise, and never re-classifies a seen post', async () => {
    const db = fresh();
    const posts = ['email-apply.txt', 'link-apply.txt', 'noise-whatsapp.txt', 'noise-open-to-work.txt'].map(post);
    const llm = fakeLLM([yes(), yes()]);
    const res = await ingestCaptured(db, { posts, jobs: [] }, llm);
    expect(res).toMatchObject({ posts: 4, matched: 2, newCount: 2, skippedSeen: 0 });
    expect(llm.prompts).toHaveLength(2); // noise never reaches the LLM

    const jobs = await db.jobs.orderBy('id').toArray();
    expect(jobs[0]).toMatchObject({ source: 'linkedin-post', company: 'KreditPe', location: 'Noida', applyMethod: 'email', applyEmail: 'priya.k@kreditpe.in', expMin: 2, expMax: 4 });
    expect(jobs[0]!.rawText).toMatch(/^Author: Priya Kapoor — Talent Acquisition at KreditPe/);
    expect(jobs[1]).toMatchObject({ company: 'FreechargeBiz', location: 'Gurugram (Hybrid)', applyMethod: 'form_link', applyUrl: 'https://lnkd.in/gX9bQ2kz', expMin: 2, expMax: 5 });
    expect(jobs[1]!.scoreReasons.some((r) => r.startsWith('Gemini Nano: hiring post'))).toBe(true);
    expect(await db.seen.count()).toBe(4);

    const again = await ingestCaptured(db, { posts, jobs: [] }, llm);
    expect(again).toMatchObject({ skippedSeen: 4, newCount: 0 });
    expect(llm.prompts).toHaveLength(2);
  });

  it('job cards: NCR kept, Bengaluru dropped; a later description with "5+ years" auto-skips the job', async () => {
    const db = fresh();
    const card = (id: number, location: string, description?: string) => ({
      source: 'linkedin-jobs' as const,
      url: `https://www.linkedin.com/jobs/view/${id}`,
      title: 'Product Manager',
      company: 'Beta',
      location,
      applyMethod: 'other' as const,
      ...(description ? { description } : {}),
    });
    const first = await ingestCaptured(db, { posts: [], jobs: [card(1, 'Noida, Uttar Pradesh, India'), card(2, 'Bengaluru, Karnataka, India')] });
    expect(first).toMatchObject({ matched: 1, newCount: 1 });
    const id = (await db.jobs.toArray())[0]!.id!;
    await ingestCaptured(db, { posts: [], jobs: [card(1, 'Noida, Uttar Pradesh, India', 'You have 5+ years of product management experience.')] });
    const job = (await db.jobs.get(id))!;
    expect(job).toMatchObject({ status: 'skipped', expMin: 5 });
    expect((await db.events.where('jobId').equals(id).last())?.meta).toMatchObject({ reason: expect.stringMatching(/auto-skipped/) });
  });
});

describe('Google queries in a run', () => {
  it('a CAPTCHA pauses the source (persisted), skips its other queries, and later runs skip it until resumed', async () => {
    const db = fresh();
    await saveSettings(db, { queries: [{ q: 'q1', enabled: true }, { q: 'q2', enabled: true }] });
    let searches = 0;
    const googleSearch = async () => {
      searches++;
      return { blocked: 'Google showed a CAPTCHA ("unusual traffic")', results: [] };
    };
    const run = await runDiscovery(db, { trigger: 'alarm', enabledSources: ['googleQuery'], fetcher: fixtureFetcher({}), googleSearch });
    expect(run.tasks!.map((t) => t.status)).toEqual(['error', 'skipped']);
    expect(searches).toBe(1);
    expect((await getSettings(db)).paused.googleQuery?.reason).toMatch(/CAPTCHA/);

    const next = await runDiscovery(db, { trigger: 'alarm', enabledSources: ['googleQuery'], fetcher: fixtureFetcher({}), googleSearch });
    expect(searches).toBe(1);
    expect(next.tasks![0]).toMatchObject({ status: 'skipped', needsAttention: true, error: expect.stringMatching(/^paused since .*Resume in Settings/) });
  });

  it('results become jobs (job pages directly, posts via the classifier) and pass the NCR filter', async () => {
    const db = fresh();
    await saveSettings(db, { queries: [{ q: 'apm ncr', enabled: true }] });
    const results = [
      { title: 'Acme Pay hiring Associate Product Manager in Gurugram, Haryana, India | LinkedIn', url: 'https://www.linkedin.com/jobs/view/4400000001', snippet: 'Experience: 1-3 years.' },
      { title: 'Gamma hiring Product Manager in Bengaluru, Karnataka, India | LinkedIn', url: 'https://www.linkedin.com/jobs/view/4400000009', snippet: '' },
      { title: "Rahul Mehta on LinkedIn: We're hiring at FreechargeBiz: Associate Product Managers", url: 'https://www.linkedin.com/posts/x-activity-1', snippet: readFileSync(new URL('./fixtures/posts/link-apply.txt', import.meta.url), 'utf8') },
    ];
    const run = await runDiscovery(db, { trigger: 'manual', enabledSources: ['googleQuery'], fetcher: fixtureFetcher({}), googleSearch: async () => ({ blocked: null, results }), llm: fakeLLM([yes()]) });
    expect(run.status).toBe('ok');
    const titles = (await db.jobs.toArray()).map((j) => `${j.company}|${j.title}|${j.source}`).sort();
    expect(titles).toEqual(['Acme Pay|Associate Product Manager|googleQuery', 'FreechargeBiz|Associate Product Manager|googleQuery']);
  });
});
