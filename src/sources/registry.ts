import type { Settings, SourceId } from '../lib/settings';
import { ATS_ADAPTERS } from './ats';
import { fetchHn, fetchSubreddit, SUBREDDITS } from './community';
import { fetchFintechPm, fetchHimalayas, fetchRemoteOk, fetchWeWorkRemotely } from './feeds';
import { fetchGoogleQuery, MAX_QUERIES_PER_RUN } from './google';
import type { SourceTask } from './types';

/** Sources fetched by a discovery run. linkedinCapture is not a run source: it reads pages as you browse them. */
export const RUNNABLE_SOURCES: SourceId[] = [
  'greenhouse', 'lever', 'ashby', 'workable', 'smartrecruiters', 'reddit', 'hn', 'remoteok', 'weworkremotely', 'himalayas', 'fintechpm', 'googleQuery',
];

/** Hosts each source talks to; requested as optional host permissions when the source is turned on. */
export const SOURCE_ORIGINS: Record<SourceId, string[]> = {
  greenhouse: ['https://boards-api.greenhouse.io/*'],
  lever: ['https://api.lever.co/*'],
  ashby: ['https://api.ashbyhq.com/*'],
  workable: ['https://apply.workable.com/*'],
  smartrecruiters: ['https://api.smartrecruiters.com/*'],
  reddit: ['https://www.reddit.com/*'],
  hn: ['https://hn.algolia.com/*'],
  remoteok: ['https://remoteok.com/*'],
  weworkremotely: ['https://weworkremotely.com/*'],
  himalayas: ['https://himalayas.app/*'],
  fintechpm: ['https://thefintechpm.my.canva.site/*', 'https://docs.google.com/*'],
  googleQuery: ['https://www.google.com/*'],
  linkedinCapture: ['https://www.linkedin.com/*'],
};

/** Expand enabled sources into resumable tasks (one per company for ATS boards, one per subreddit). */
export function buildTasks(settings: Settings, enabled: SourceId[]): SourceTask[] {
  const tasks: SourceTask[] = [];
  const on = new Set(enabled.filter((s) => RUNNABLE_SOURCES.includes(s)));
  const seen = new Set<string>();
  for (const c of settings.companies) {
    if (!c.enabled || !on.has(c.ats)) continue;
    const key = `${c.ats}:${c.slug.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    tasks.push({ key, source: c.ats, label: c.name, run: (ctx) => ATS_ADAPTERS[c.ats](ctx, c) });
  }
  if (on.has('reddit')) for (const sub of SUBREDDITS) tasks.push({ key: `reddit:${sub}`, source: 'reddit', label: `r/${sub}`, run: (ctx) => fetchSubreddit(ctx, sub) });
  if (on.has('hn')) tasks.push({ key: 'hn', source: 'hn', label: 'HN Who is hiring', run: fetchHn });
  if (on.has('remoteok')) tasks.push({ key: 'remoteok', source: 'remoteok', label: 'RemoteOK', run: fetchRemoteOk });
  if (on.has('weworkremotely')) tasks.push({ key: 'weworkremotely', source: 'weworkremotely', label: 'WeWorkRemotely', run: fetchWeWorkRemotely });
  if (on.has('himalayas')) tasks.push({ key: 'himalayas', source: 'himalayas', label: 'Himalayas', run: fetchHimalayas });
  if (on.has('fintechpm')) tasks.push({ key: 'fintechpm', source: 'fintechpm', label: 'The Fintech PM', run: fetchFintechPm });
  if (on.has('googleQuery')) {
    settings.queries
      .filter((q) => q.enabled)
      .slice(0, MAX_QUERIES_PER_RUN)
      .forEach((q, i) => tasks.push({ key: `google:${i}:${q.q.slice(0, 60)}`, source: 'googleQuery', label: `Google: ${q.q.slice(0, 50)}`, run: (ctx) => fetchGoogleQuery(ctx, q.q) }));
  }
  return tasks;
}
