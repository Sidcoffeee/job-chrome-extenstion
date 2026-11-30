// Real discovery run outside Chrome, against live public sources, into a throwaway in-memory database.
// Usage: npm run dry-run [-- source1,source2]   (default: all M2 sources except reddit)
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { JobHunterDB } from '../src/db/schema';
import { saveSettings } from '../src/db/repo';
import { formatExperience } from '../src/lib/filters';
import type { SourceId } from '../src/lib/settings';
import { PoliteFetcher } from '../src/sources/http';
import { RUNNABLE_SOURCES } from '../src/sources/registry';
import { runDiscovery } from '../src/sources/runner';

const sources = (process.argv[2]?.split(',') ?? RUNNABLE_SOURCES.filter((s) => s !== 'reddit')) as SourceId[];
const db = new JobHunterDB(`dry-run-${Date.now()}`);
await saveSettings(db, { companies: JSON.parse(readFileSync(new URL('../src/defaults/companies.json', import.meta.url), 'utf8')) });
const started = Date.now();
const run = await runDiscovery(db, {
  trigger: 'manual',
  enabledSources: sources,
  fetcher: new PoliteFetcher(),
  onProgress: (r) => process.stderr.write(`\r${r.tasks!.filter((t) => t.status !== 'pending').length}/${r.tasks!.length} tasks`),
});
console.log(`\nRun ${run.status} in ${Math.round((Date.now() - started) / 1000)}s`);
for (const s of run.sources) console.log(`  ${s.source.padEnd(16)} fetched ${String(s.fetched).padStart(4)}  matched ${String(s.found).padStart(3)}  ${s.error ? `ERR ${s.error}` : ''}`);
const jobs = (await db.jobs.toArray()).sort((a, b) => b.score - a.score);
console.log(`\n${jobs.length} jobs stored:`);
for (const j of jobs) console.log(`  ${String(j.score).padStart(3)}  ${j.title.slice(0, 48).padEnd(48)} ${j.company.slice(0, 18).padEnd(18)} ${j.location.slice(0, 30).padEnd(30)} ${formatExperience(j).padEnd(9)} ${j.source}`);
await db.delete();
