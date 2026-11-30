import { analyzeLocation } from './location';
import { normalizeTitle } from './title';

const TRACKING_PARAMS = /^(utm_.*|ref|refid|trackingid|lipi|lici|rcm|gh_src|source|lever-source|lever-origin|src|fbclid|gclid|mc_.*)$/i;

/** Stable URL for dedupe: lowercase host, no fragment, no tracking params, no trailing slash; LinkedIn job URLs reduced to the job id. */
export function canonicalizeUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return raw.trim();
  }
  u.hash = '';
  u.hostname = u.hostname.toLowerCase().replace(/^m\./, 'www.');
  const li = /linkedin\.com$/.test(u.hostname) && /\/jobs\/view\/(?:[^/]*-)?(\d+)/.exec(u.pathname);
  if (li) return `https://www.linkedin.com/jobs/view/${li[1]}`;
  for (const k of [...u.searchParams.keys()]) if (TRACKING_PARAMS.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  let s = u.toString();
  if (s.endsWith('/') && u.pathname !== '/') s = s.slice(0, -1);
  if (s.endsWith('?')) s = s.slice(0, -1);
  return s;
}

export function normalizeCompany(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(private|pvt|limited|ltd|inc|llp|llc|corp|corporation|technologies|technology|tech|labs|solutions|software|india|co)\b\.?/g, ' ')
    .replace(/[^a-z0-9]+/g, '')
    .trim();
}

/** Second dedupe pass: same company + normalised title + primary location = same job posted in two places. */
export function dedupeKey(company: string, title: string, location: string): string {
  const tags = analyzeLocation(location).tags;
  const loc = tags.find((t) => t !== 'India' && t !== 'Remote') ?? tags[0] ?? location.toLowerCase().replace(/[^a-z]+/g, '');
  return `${normalizeCompany(company)}|${normalizeTitle(title)}|${loc.toLowerCase()}`;
}
