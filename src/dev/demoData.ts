import type { JobHunterDB } from '../db/schema';
import { addFoundJob, finishRun, logEvent, setStatus, startRun } from '../db/repo';
import type { Job } from '../db/types';

// Fake jobs so the dashboard can be exercised before discovery exists (milestone 2).
// Every demo URL starts with DEMO_PREFIX so "Remove demo data" can find them.
export const DEMO_PREFIX = 'https://example.com/jobhunter-demo/';

const DAY = 86_400_000;

type Seed = Omit<Job, 'id' | 'status' | 'lastEventType' | 'lastEventAt' | 'dedupeKey' | 'foundAt'> & { daysAgo: number };

const SEEDS: Seed[] = [
  { canonicalUrl: `${DEMO_PREFIX}1`, title: 'Associate Product Manager', company: 'Demo Payments', location: 'Bengaluru', expMin: 1, expMax: 3, source: 'greenhouse', applyMethod: 'ats', applyUrl: `${DEMO_PREFIX}1/apply`, score: 92, scoreReasons: ['Title: exact match "Associate Product Manager"', 'Experience 1–3 overlaps 1–3', 'Location: Bengaluru'], daysAgo: 0 },
  { canonicalUrl: `${DEMO_PREFIX}2`, title: 'Associate Product Manager', company: 'Demo Credit', location: 'Noida', expMin: 2, expMax: 4, source: 'linkedin-post', applyMethod: 'email', applyEmail: 'talent@demo-credit.example', rawText: 'We are hiring! Associate Product Manager. Experience: 2-4 years. Location: Noida. Interested? Share your resume at talent@demo-credit.example', score: 84, scoreReasons: ['Title: exact match', 'Experience 2–4 overlaps 1–3', 'Location: Noida'], daysAgo: 1 },
  { canonicalUrl: `${DEMO_PREFIX}3`, title: 'Associate Product Managers', company: 'Demo Biz', location: 'Gurugram (Hybrid)', expMin: 2, expMax: 5, source: 'linkedin-post', applyMethod: 'form_link', applyUrl: 'https://lnkd.in/demo', rawText: "We're hiring at Demo Biz: Associate Product Managers. Gurugram (Hybrid) | 2-5 years. Apply here: https://lnkd.in/demo", score: 78, scoreReasons: ['Title: plural match', 'Experience 2–5 overlaps 1–3', 'Location: Gurugram'], daysAgo: 2 },
  { canonicalUrl: `${DEMO_PREFIX}4`, title: 'Product Owner', company: 'Demo Insure', location: 'Pune', expMin: 3, expMax: 6, source: 'lever', applyMethod: 'ats', applyUrl: `${DEMO_PREFIX}4/apply`, score: 61, scoreReasons: ['Title: exact match "Product Owner"', 'Experience 3–6: minimum at the top of range', 'Location: Pune'], daysAgo: 4 },
  { canonicalUrl: `${DEMO_PREFIX}5`, title: 'Product Analyst', company: 'Demo Lending', location: 'Remote (India)', expMin: 1, expMax: 2, source: 'reddit', applyMethod: 'other', score: 45, scoreReasons: ['Title: low-priority match "Product Analyst"', 'Experience 1–2 overlaps 1–3', 'Location: remote, India allowed'], daysAgo: 6 },
  { canonicalUrl: `${DEMO_PREFIX}6`, title: 'Product Manager, Growth', company: 'Demo Wealth', location: 'Mumbai', expMin: null, expMax: null, source: 'hn', applyMethod: 'ats', applyUrl: `${DEMO_PREFIX}6/apply`, score: 58, scoreReasons: ['Title: contains "Product Manager"', 'Experience: not stated', 'Location: Mumbai'], daysAgo: 9 },
];

export async function loadDemoData(db: JobHunterDB): Promise<number> {
  const now = Date.now();
  const ids: number[] = [];
  for (const { daysAgo, ...s } of SEEDS) {
    const id = await addFoundJob(db, {
      ...s,
      dedupeKey: `demo|${s.company}|${s.title}|${s.location}`.toLowerCase(),
      foundAt: now - daysAgo * DAY,
    });
    if (id != null) ids.push(id);
  }
  if (ids.length === SEEDS.length) {
    const [a, b, c, d] = ids as [number, number, number, number];
    await setStatus(db, a, 'saved');
    await logEvent(db, a, 'opened');
    await logEvent(db, b, 'email_drafted', { to: 'talent@demo-credit.example' });
    await logEvent(db, c, 'failed', { reason: 'upload_needed' });
    await logEvent(db, d, 'form_filled', { green: 11, blue: 2, yellow: 1 });
    await logEvent(db, d, 'applied', { detectedBy: 'confirmation page' });
  }
  const r1 = await startRun(db, 'manual');
  await finishRun(db, r1, [
    { source: 'greenhouse', found: 12, newCount: 1 },
    { source: 'lever', found: 7, newCount: 1 },
    { source: 'reddit', found: 3, newCount: 1 },
    { source: 'googleQuery', found: 0, newCount: 0, error: 'Demo: Google showed a consent wall', needsAttention: true },
  ]);
  return ids.length;
}

export async function removeDemoData(db: JobHunterDB): Promise<number> {
  return db.transaction('rw', db.jobs, db.events, async () => {
    const demo = await db.jobs.filter((j) => (j.canonicalUrl ?? '').startsWith(DEMO_PREFIX)).toArray();
    const ids = demo.map((j) => j.id!);
    await db.events.where('jobId').anyOf(ids).delete();
    await db.jobs.bulkDelete(ids);
    return ids.length;
  });
}
