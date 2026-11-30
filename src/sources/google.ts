import { analyzeLocation } from '../parsers/location';
import type { CapturedPost } from '../parsers/postParser';
import { SourcePausedError } from './http';
import type { GoogleResultItem, GoogleSearchResult, RawJob, SourceContext } from './types';

// Google-query discovery: each saved query is opened once a day in a background tab of the user's own Chrome
// (last 24 hours only), the rendered results are read, and the tab is closed. No search API is used.
// A CAPTCHA or consent wall pauses the source until the user resumes it in Settings; it is never retried automatically.

export const MAX_QUERIES_PER_RUN = 10;
export const GOOGLE_GAP_MS = 8000;

/** `recent`: last 24 hours only (job discovery). Company research searches all time. */
export function buildGoogleUrl(q: string, recent = true): string {
  return `https://www.google.com/search?${new URLSearchParams({ q, ...(recent ? { tbs: 'qdr:d' } : {}), hl: 'en', gl: 'in', num: '20', pws: '0' })}`;
}

/**
 * Runs INSIDE the Google results tab via chrome.scripting.executeScript, so it must be self-contained
 * (no imports, no closures). Exported so tests can call it on a saved results page.
 */
export function extractGoogleResults(doc: Document = document): GoogleSearchResult {
  const body = doc.body?.textContent ?? '';
  const host = doc.location?.host ?? '';
  if (doc.querySelector('#captcha-form, form[action*="sorry"], #recaptcha') || /unusual traffic from your computer/i.test(body) || /\/sorry\//.test(doc.location?.pathname ?? '')) {
    return { blocked: 'Google showed a CAPTCHA ("unusual traffic")', results: [] };
  }
  if (host.startsWith('consent.') || doc.querySelector('form[action*="consent.google"]')) {
    return { blocked: 'Google showed a consent page', results: [] };
  }
  const root = doc.querySelector('#rso') ?? doc.querySelector('#search') ?? doc.body;
  const results: { title: string; url: string; snippet: string }[] = [];
  const seen = new Set<string>();
  for (const h3 of Array.from(root?.querySelectorAll('a h3, h3 a') ?? [])) {
    const a = (h3.closest('a') ?? h3.querySelector('a')) as HTMLAnchorElement | null;
    const href = a?.getAttribute('href') ?? '';
    let url = href;
    const redirect = /^\/url\?(.*)$/.exec(href);
    if (redirect) url = new URLSearchParams(redirect[1]).get('q') ?? '';
    if (!/^https?:\/\//.test(url) || /^https?:\/\/(www\.)?google\./.test(url) || seen.has(url)) continue;
    seen.add(url);
    const title = (h3.textContent ?? '').trim();
    const box = h3.closest('div.g, div.MjjYud, div[data-hveid], div[data-sokoban-container]') ?? a?.parentElement?.parentElement;
    const snippetEl = box?.querySelector('.VwiC3b, [data-sncf], div[style*="-webkit-line-clamp"], span.aCOpRe');
    let snippet = (snippetEl?.textContent ?? box?.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (snippet.startsWith(title)) snippet = snippet.slice(title.length).trim();
    results.push({ title, url, snippet: snippet.slice(0, 500) });
  }
  return { blocked: null, results };
}

/** Job-page titles as Google shows them, e.g. "Acme hiring Associate Product Manager in Gurugram, Haryana, India | LinkedIn". */
export function parseJobPageTitle(title: string, url: string): { title: string; company: string; location?: string } | null {
  const t = title.replace(/\s+/g, ' ').trim();
  let m: RegExpExecArray | null;
  if (/linkedin\.com\/jobs\/view/.test(url) && (m = /^(.+?) hiring (.+?)(?: in (.+?))?(?: \| LinkedIn)?$/.exec(t))) return { company: m[1]!, title: m[2]!, location: m[3] };
  if (/greenhouse\.io/.test(url) && (m = /^(?:Job Application for )?(.+?) at (.+?)$/.exec(t))) return { title: m[1]!, company: m[2]! };
  if (/lever\.co/.test(url) && (m = /^(.+?) - (.+)$/.exec(t))) return { company: m[1]!, title: m[2]! };
  if (/ashbyhq\.com/.test(url) && (m = /^(.+?) @ (.+)$/.exec(t))) return { title: m[1]!, company: m[2]! };
  return null;
}

const JOB_PAGE = /linkedin\.com\/jobs\/view|greenhouse\.io|lever\.co|ashbyhq\.com/;

/** Split results into job pages (converted directly) and posts (sent through the hiring-post classifier). */
export function splitGoogleResults(items: GoogleResultItem[]): { jobs: RawJob[]; posts: CapturedPost[] } {
  const jobs: RawJob[] = [];
  const posts: CapturedPost[] = [];
  for (const it of items) {
    const parsed = JOB_PAGE.test(it.url) ? parseJobPageTitle(it.title, it.url) : null;
    if (parsed) {
      const loc = parsed.location ?? analyzeLocation(it.snippet).tags.filter((t) => t !== 'India').join(', ');
      jobs.push({
        source: 'googleQuery',
        url: it.url,
        title: parsed.title,
        company: parsed.company,
        location: loc,
        description: it.snippet,
        applyUrl: it.url,
        applyMethod: 'ats',
        notes: ['Found via Google (last 24h)'],
      });
    } else {
      posts.push({ source: 'google', url: it.url, title: it.title.replace(/ \| LinkedIn$/, ''), text: it.snippet });
    }
  }
  return { jobs, posts };
}

export async function fetchGoogleQuery(ctx: SourceContext, q: string): Promise<RawJob[]> {
  if (!ctx.googleSearch) throw new Error('Google queries only run inside Chrome (needs the service worker)');
  const res = await ctx.googleSearch(q);
  if (res.blocked) throw new SourcePausedError('googleQuery', res.blocked);
  const { jobs, posts } = splitGoogleResults(res.results);
  const fromPosts = posts.length && ctx.classify ? await ctx.classify(posts) : [];
  return [...jobs, ...fromPosts];
}

export const SUGGESTED_QUERIES = [
  'site:linkedin.com/posts ("hiring" OR "we\'re hiring") ("Associate Product Manager" OR "APM" OR "Product Manager") (Gurugram OR Gurgaon OR Noida OR Delhi)',
  'site:linkedin.com/jobs/view ("Associate Product Manager" OR "Product Manager") (Gurugram OR Noida OR "New Delhi")',
  '(site:jobs.lever.co OR site:boards.greenhouse.io OR site:job-boards.greenhouse.io OR site:jobs.ashbyhq.com) ("Associate Product Manager" OR "Product Manager") (Gurugram OR Gurgaon OR Noida OR Delhi)',
];
