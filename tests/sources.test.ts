import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/lib/settings';
import { nextRunAt, needsCatchUp } from '../src/lib/schedule';
import { greenhouse, lever } from '../src/sources/ats';
import { fetchHn } from '../src/sources/community';
import { fetchFintechPm, findSheetRefs, parseRssItems, sheetRowsToJobs } from '../src/sources/feeds';
import { HostBlockedError, PoliteFetcher, type Fetcher } from '../src/sources/http';
import type { SourceContext } from '../src/sources/types';
import { fixtureFetcher } from './helpers';

const fx = (name: string) => readFileSync(new URL(`./fixtures/sources/${name}`, import.meta.url), 'utf8');

const ctx = (fetcher: Fetcher): SourceContext => ({ fetcher, settings: DEFAULT_SETTINGS, now: Date.UTC(2026, 10, 26) });

describe('ATS adapters (saved responses)', () => {
  it('Greenhouse: maps fields and decodes escaped HTML descriptions', async () => {
    const jobs = await greenhouse(ctx(fixtureFetcher({ 'boards-api.greenhouse.io': fx('greenhouse-razorpay.json') })), { name: 'Razorpay', ats: 'greenhouse', slug: 'razorpaysoftwareprivatelimited', enabled: true });
    expect(jobs).toHaveLength(9);
    const apm = jobs.find((j) => j.title.startsWith('Associate Product Manager'))!;
    expect(apm).toMatchObject({ source: 'greenhouse', company: 'Razorpay', location: 'Gurugram', applyMethod: 'ats' });
    expect(apm.description).toContain('• 2-4 years of experience');
    expect(apm.postedAt).toBe(Date.parse('2026-11-24T10:00:00Z'));
  });
  it('Lever: joins all locations and list sections', async () => {
    const jobs = await lever(ctx(fixtureFetcher({ 'api.lever.co': fx('lever-cred.json') })), { name: 'CRED', ats: 'lever', slug: 'cred', enabled: true });
    const po = jobs.find((j) => j.title.startsWith('Product Owner'))!;
    expect(po.location).toBe('Bengaluru; Gurugram');
    expect(po.description).toContain('• Strong SQL');
    expect(po.applyUrl).toBe('https://jobs.lever.co/cred/synthetic-1/apply');
  });
});

describe('The Fintech PM page', () => {
  it('finds the embedded sheet (iframe-escaped) and reads rows, skipping banner rows', async () => {
    expect(findSheetRefs(fx('fintechpm-page.html'))).toEqual([{ id: '1UtRGynKIeFrMEAxyuva3Sw7fi1mcorM1hdIFq2-qrVM', gid: '1790709853' }]);
    const f = fixtureFetcher({ 'thefintechpm.my.canva.site': fx('fintechpm-page.html'), 'gviz/tq': fx('fintechpm-sheet.csv') });
    // The fixture's newest section is "Jobs Updated on Feb 26, 2026": stale on Nov 26, fresh on Mar 1.
    expect(await fetchFintechPm(ctx(f))).toEqual([]);
    expect(f.calls[1]).toContain('/gviz/tq?tqx=out:csv&gid=1790709853');
    const jobs = await fetchFintechPm({ ...ctx(f), now: Date.UTC(2026, 2, 1) });
    expect(jobs.length).toBeGreaterThan(10);
    expect(jobs.every((j) => j.curated && j.company.length < 80)).toBe(true);
    expect(new Set(jobs.map((j) => j.postedAt))).toEqual(new Set(['Feb 26, 2026', 'Feb 21, 2026', 'Feb 18, 2026'].map((d) => Date.parse(d))));
    expect(jobs.find((j) => j.company === 'IND Money' && j.title === 'PM')).toMatchObject({ location: 'Gurugram' });
  });
  it('fails clearly when the layout changes', async () => {
    await expect(fetchFintechPm(ctx(fixtureFetcher({ canva: '<html>nothing</html>' })))).rejects.toThrow(/Could not find the jobs sheet/);
    expect(() => sheetRowsToJobs('"a","b"\n"1","2"', 'x')).toThrow(/no Company\/Role header/);
  });
});

describe('feeds and posts', () => {
  it('parses WWR RSS items', () => {
    const items = parseRssItems(fx('wwr.rss'));
    expect(items).toHaveLength(4);
    expect(items[0]!.title).toMatch(/^[^:]+: /);
    expect(items[0]!.description).toBe('<p>Trimmed for fixture</p>');
  });
  it('HN: reads top-level comments of the latest thread and picks the role segment', async () => {
    const f = fixtureFetcher({
      search_by_date: JSON.stringify({ hits: [{ objectID: '1', title: 'Ask HN: Who wants to be hired? (November 2026)' }, { objectID: '2', title: 'Ask HN: Who is hiring? (November 2026)' }] }),
      'query=product%20manager': JSON.stringify({
        hits: [
          { objectID: '10', parent_id: 2, created_at: '2026-11-03T00:00:00Z', comment_text: 'Acme Pay | Associate Product Manager | Gurugram, India | Onsite<p>2-4 years. Apply: <a href="https://acme.example/jobs">https://acme.example/jobs</a>' },
          { objectID: '11', parent_id: 10, comment_text: 'reply, ignored' },
        ],
      }),
      'query=product%20owner': JSON.stringify({ hits: [] }),
    });
    const jobs = await fetchHn(ctx(f));
    expect(jobs).toEqual([
      expect.objectContaining({ company: 'Acme Pay', title: 'Associate Product Manager', location: 'Gurugram, India; Onsite', url: 'https://news.ycombinator.com/item?id=10', applyUrl: 'https://acme.example/jobs' }),
    ]);
  });
});

describe('PoliteFetcher', () => {
  function harness(statuses: number[]) {
    let t = 0;
    const times: number[] = [];
    const inits: RequestInit[] = [];
    const fetcher = new PoliteFetcher({
      now: () => t,
      sleep: async (ms) => {
        t += ms;
      },
      fetchImpl: (async (_u: string, init: RequestInit) => {
        times.push(t);
        inits.push(init);
        return new Response('{}', { status: statuses.shift() ?? 200 });
      }) as typeof fetch,
    });
    return { fetcher, times, inits };
  }
  it('spaces requests to one host by at least 1s (3s for Workable) and sends no cookies', async () => {
    const h = harness([]);
    await Promise.all([h.fetcher.json('https://a.example/1'), h.fetcher.json('https://a.example/2'), h.fetcher.json('https://b.example/1')]);
    await h.fetcher.json('https://apply.workable.com/x');
    await h.fetcher.json('https://apply.workable.com/y');
    expect(h.times.slice(0, 3)).toEqual([0, 0, 1000]);
    expect(h.times[4]! - h.times[3]!).toBe(3000);
    expect(h.inits.every((i) => i.credentials === 'omit')).toBe(true);
  });
  it('stops at 429/403 and refuses further calls to that host, without retrying', async () => {
    const h = harness([429]);
    await expect(h.fetcher.json('https://a.example/1')).rejects.toBeInstanceOf(HostBlockedError);
    await expect(h.fetcher.json('https://a.example/2')).rejects.toBeInstanceOf(HostBlockedError);
    expect(h.times).toHaveLength(1);
  });
  it('retries a 5xx once, then reports it', async () => {
    const h = harness([503, 503]);
    await expect(h.fetcher.json('https://a.example/1')).rejects.toThrow(/HTTP 503/);
    expect(h.times).toHaveLength(2);
  });
});

describe('schedule', () => {
  it('next run is today if the time is still ahead, else tomorrow', () => {
    const now = new Date(2026, 10, 26, 7, 0).getTime();
    expect(new Date(nextRunAt(now, '08:30')).getHours()).toBe(8);
    expect(new Date(nextRunAt(now, '08:30')).getDate()).toBe(26);
    expect(new Date(nextRunAt(now, '06:00')).getDate()).toBe(27);
  });
  it('catches up after more than 24h', () => {
    expect(needsCatchUp(100 * 3600_000, undefined)).toBe(true);
    expect(needsCatchUp(100 * 3600_000, 90 * 3600_000)).toBe(false);
    expect(needsCatchUp(100 * 3600_000, 70 * 3600_000)).toBe(true);
  });
});
