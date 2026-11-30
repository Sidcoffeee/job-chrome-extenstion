import { decodeEntities, htmlToText, parseCsv } from '../parsers/text';
import { canonicalizeUrl } from '../parsers/dedupe';
import { applyMethodFor, isoToMs, type RawJob, type SourceContext } from './types';

// RemoteOK, WeWorkRemotely, Himalayas, and The Fintech PM job page.

interface RemoteOkJob {
  id?: string;
  legal?: string;
  position?: string;
  company?: string;
  location?: string;
  description?: string;
  url?: string;
  apply_url?: string;
  date?: string;
  epoch?: number;
}

export async function fetchRemoteOk({ fetcher }: SourceContext): Promise<RawJob[]> {
  const data = await fetcher.json<RemoteOkJob[]>('https://remoteok.com/api');
  return data
    .filter((j) => !j.legal && j.position && j.url)
    .map((j) => ({
      source: 'remoteok' as const,
      url: j.url!,
      title: decodeEntities(j.position!),
      company: decodeEntities(j.company ?? 'Unknown'),
      location: `Remote${j.location ? `; ${j.location}` : ''}`,
      description: htmlToText(j.description),
      postedAt: isoToMs(j.epoch ?? j.date),
      applyUrl: j.apply_url ?? j.url,
      applyMethod: 'other' as const,
    }));
}

/** Tiny RSS reader: enough for WWR (no DOMParser in service workers / Node). */
export function parseRssItems(xml: string): Record<string, string>[] {
  const items: Record<string, string>[] = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const rec: Record<string, string> = {};
    for (const f of m[1]!.matchAll(/<([a-zA-Z:_]+)[^>]*>([\s\S]*?)<\/\1>/g)) {
      const raw = f[2]!.trim();
      const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(raw);
      rec[f[1]!] = cdata ? cdata[1]! : decodeEntities(raw);
    }
    items.push(rec);
  }
  return items;
}

export async function fetchWeWorkRemotely({ fetcher }: SourceContext): Promise<RawJob[]> {
  const xml = await fetcher.text('https://weworkremotely.com/categories/remote-product-jobs.rss');
  return parseRssItems(xml).map((it) => {
    const [company, ...rest] = (it.title ?? '').split(':');
    return {
      source: 'weworkremotely' as const,
      url: it.link ?? it.guid ?? '',
      title: rest.join(':').trim() || (it.title ?? ''),
      company: (company ?? 'Unknown').trim(),
      location: ['Remote', it.region, it.country].filter(Boolean).join('; '),
      description: htmlToText(it.description),
      postedAt: isoToMs(it.pubDate),
      applyUrl: it.link,
      applyMethod: 'other' as const,
    };
  });
}

interface HimalayasJob {
  title: string;
  companyName?: string;
  locationRestrictions?: string[];
  pubDate?: number | string;
  applicationLink?: string;
  guid?: string;
  description?: string;
  seniority?: string[];
}

export async function fetchHimalayas({ fetcher }: SourceContext): Promise<RawJob[]> {
  const out: RawJob[] = [];
  for (const q of ['product manager', 'product owner']) {
    const data = await fetcher.json<{ jobs: HimalayasJob[] }>(`https://himalayas.app/jobs/api/search?q=${encodeURIComponent(q)}&country=India&page=1`);
    for (const j of data.jobs ?? []) {
      const url = j.guid ?? j.applicationLink;
      if (!url) continue;
      out.push({
        source: 'himalayas',
        url,
        title: j.title,
        company: j.companyName ?? 'Unknown',
        location: ['Remote', ...(j.locationRestrictions ?? [])].join('; '),
        description: [j.seniority?.length ? `Seniority: ${j.seniority.join(', ')}` : '', htmlToText(j.description)].filter(Boolean).join('\n'),
        postedAt: isoToMs(j.pubDate),
        applyUrl: j.applicationLink ?? url,
        applyMethod: 'other',
      });
    }
  }
  return out;
}

export const FINTECHPM_PAGE = 'https://thefintechpm.my.canva.site/jobs';

/** Google Sheet ids (and tab gids) embedded in the Canva page. Tolerant of escaping and iframe wrappers. */
export function findSheetRefs(html: string): { id: string; gid?: string }[] {
  const decoded = decodeURIComponent(decodeEntities(html).replace(/%(?![0-9a-f]{2})/gi, '%25'));
  const refs = new Map<string, { id: string; gid?: string }>();
  for (const m of decoded.matchAll(/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})(?:\/[^\s"'<>]*?[#?&]gid=(\d+))?/g)) {
    const key = `${m[1]}:${m[2] ?? ''}`;
    if (!refs.has(key)) refs.set(key, { id: m[1]!, gid: m[2] });
  }
  return [...refs.values()];
}

/** The free sheet is only refreshed occasionally; rows listed longer ago than this are ignored. */
export const FINTECHPM_MAX_AGE_DAYS = 45;

/**
 * Rows of a published sheet whose header has Company / Role / Location / Link-like columns.
 * "Jobs Updated on Feb 26, 2026" divider rows date the rows below them (used as postedAt).
 */
export function sheetRowsToJobs(csv: string, sheetUrl: string, opts: { now?: number; maxAgeDays?: number } = {}): RawJob[] {
  const cutoff = opts.maxAgeDays != null ? (opts.now ?? Date.now()) - opts.maxAgeDays * 86_400_000 : -Infinity;
  const rows = parseCsv(csv);
  const headerIdx = rows.findIndex((r) => r.some((c) => /company/i.test(c)) && r.some((c) => /role|title|position/i.test(c)));
  if (headerIdx < 0) throw new Error('Sheet has no Company/Role header row');
  const h = rows[headerIdx]!.map((c) => c.toLowerCase());
  const col = (re: RegExp) => h.findIndex((c) => re.test(c));
  const ci = col(/company/);
  const ri = col(/role|title|position/);
  const li = col(/location|city/);
  const ui = col(/link|url|apply/);
  const out: RawJob[] = [];
  let sectionDate: number | undefined;
  for (const r of rows.slice(headerIdx + 1)) {
    const divider = /updated on\s+([A-Za-z]{3,9}\.? \d{1,2},? \d{4})/i.exec(r.join(' '));
    if (divider) {
      const t = Date.parse(divider[1]!.replace('.', ''));
      if (Number.isFinite(t)) sectionDate = t;
      continue;
    }
    if (sectionDate !== undefined && sectionDate < cutoff) continue;
    const company = r[ci]?.trim();
    const title = r[ri]?.trim();
    const link = ui >= 0 ? r[ui]?.trim() : '';
    if (!company || !title || company.length > 80) continue; // banner/notes rows
    const url = link && /^https?:\/\//.test(link) ? link : `${sheetUrl}#${encodeURIComponent(`${company}|${title}`)}`;
    out.push({
      source: 'fintechpm',
      url,
      title,
      company,
      location: li >= 0 ? (r[li]?.trim() ?? '') : '',
      applyUrl: link || undefined,
      applyMethod: applyMethodFor(link, undefined),
      ...(sectionDate !== undefined ? { postedAt: sectionDate } : {}),
      curated: true,
    });
  }
  return out;
}

export async function fetchFintechPm({ fetcher, now }: SourceContext): Promise<RawJob[]> {
  const html = await fetcher.text(FINTECHPM_PAGE);
  const refs = findSheetRefs(html);
  if (refs.length === 0) throw new Error('Could not find the jobs sheet on the Fintech PM page (layout may have changed)');
  const out: RawJob[] = [];
  const seen = new Set<string>();
  for (const ref of refs.slice(0, 3)) {
    const csvUrl = `https://docs.google.com/spreadsheets/d/${ref.id}/gviz/tq?tqx=out:csv${ref.gid ? `&gid=${ref.gid}` : ''}`;
    const csv = await fetcher.text(csvUrl);
    for (const j of sheetRowsToJobs(csv, `https://docs.google.com/spreadsheets/d/${ref.id}`, { now, maxAgeDays: FINTECHPM_MAX_AGE_DAYS })) {
      const k = canonicalizeUrl(j.url);
      if (!seen.has(k)) {
        seen.add(k);
        out.push(j);
      }
    }
  }
  return out;
}
