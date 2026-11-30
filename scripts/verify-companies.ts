// Probe candidate companies on every supported ATS and keep slugs whose board lists at least one India job.
// Usage: npm run verify-companies   (writes src/defaults/companies.json and docs/company-seed-report.md)
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ATS_ADAPTERS } from '../src/sources/ats';
import { PoliteFetcher, HttpError } from '../src/sources/http';
import { analyzeLocation } from '../src/parsers/location';
import { DEFAULT_SETTINGS } from '../src/lib/settings';
import { ATS_KINDS, type AtsKind, type Company } from '../src/lib/userData';

// Usage: tsx scripts/verify-companies.ts [candidates.json ...]; results merge into the existing seed file.
const files = process.argv.slice(2).length ? process.argv.slice(2) : [fileURLToPath(new URL('./company-candidates.json', import.meta.url))];
const candidates = files.flatMap((f) => JSON.parse(readFileSync(f, 'utf8')) as [string, string[]][]);
const seedUrl = new URL('../src/defaults/companies.json', import.meta.url);
const reportUrl = new URL('../docs/company-seed-report.md', import.meta.url);
let previous: Company[] = [];
try { previous = JSON.parse(readFileSync(seedUrl, 'utf8')); } catch { /* first run */ }
const fetcher = new PoliteFetcher({ minIntervalMs: 1000 });
const ctx = { fetcher, settings: DEFAULT_SETTINGS, now: Date.now() };

type Hit = { ats: AtsKind; slug: string; jobs: number; india: number };
const results: { name: string; hits: Hit[]; notes: string[] }[] = [];

await Promise.all(
  candidates.map(async ([name, slugs]) => {
    const rec = { name, hits: [] as Hit[], notes: [] as string[] };
    results.push(rec);
    await Promise.all(
      ATS_KINDS.filter((k) => !(process.env.SKIP_ATS ?? '').split(',').includes(k)).map(async (ats) => {
        for (const slug of slugs) {
          try {
            const jobs = await ATS_ADAPTERS[ats](ctx, { name, ats, slug, enabled: true });
            const india = jobs.filter((j) => analyzeLocation(j.location).tags.includes('India')).length;
            if (jobs.length) rec.hits.push({ ats, slug, jobs: jobs.length, india });
            if (india) return;
          } catch (e) {
            if (!(e instanceof HttpError && e.status === 404)) rec.notes.push(`${ats}/${slug}: ${e instanceof Error ? e.message : e}`);
          }
        }
      }),
    );
  }),
);

results.sort((a, b) => a.name.localeCompare(b.name));
const seed: Company[] = previous.filter((p) => !candidates.some(([n]) => n === p.name));
const lines = ['# Company seed report', '', `Probed ${candidates.length} companies on ${new Date().toISOString().slice(0, 10)}. A slug is kept only if its board lists at least one job located in India.`, '', '| Company | Result |', '|---|---|'];
for (const r of results) {
  const best = r.hits.filter((h) => h.india > 0).sort((a, b) => b.india - a.india)[0];
  if (best) {
    seed.push({ name: r.name, ats: best.ats, slug: best.slug, enabled: true });
    lines.push(`| ${r.name} | ✅ ${best.ats}/\`${best.slug}\` (${best.jobs} jobs, ${best.india} in India) |`);
  } else {
    const other = r.hits.map((h) => `${h.ats}/${h.slug}: ${h.jobs} jobs, 0 in India`).join('; ');
    lines.push(`| ${r.name} | ❌ not found on Greenhouse/Lever/Ashby/Workable/SmartRecruiters${other ? ` (rejected: ${other})` : ''}${r.notes.length ? ` — ${r.notes.join('; ')}` : ''} |`);
  }
}
writeFileSync(new URL('../src/defaults/companies.json', import.meta.url), JSON.stringify(seed, null, 2) + '\n');
writeFileSync(new URL('../docs/company-seed-report.md', import.meta.url), lines.join('\n') + '\n');
console.log(`kept ${seed.length} of ${candidates.length}`);
console.log(lines.slice(6).join('\n'));
