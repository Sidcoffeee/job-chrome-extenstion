import type { Criteria } from '../lib/settings';

// Canonical Indian city → spellings seen in postings.
const INDIAN_CITIES: [string, string[]][] = [
  ['Bengaluru', ['bengaluru', 'bangalore', 'blr']],
  ['Mumbai', ['mumbai', 'bombay', 'navi mumbai', 'thane']],
  ['Delhi', ['delhi', 'new delhi', 'delhi ncr', 'ncr']],
  ['Gurugram', ['gurugram', 'gurgaon']],
  ['Noida', ['noida', 'greater noida']],
  ['Pune', ['pune']],
  ['Hyderabad', ['hyderabad', 'secunderabad']],
  ['Chennai', ['chennai', 'madras']],
  ['Kolkata', ['kolkata', 'calcutta']],
  ['Ahmedabad', ['ahmedabad', 'gandhinagar', 'gift city']],
  ['Jaipur', ['jaipur']],
  ['Chandigarh', ['chandigarh', 'mohali', 'panchkula']],
  ['Kochi', ['kochi', 'cochin']],
  ['Thiruvananthapuram', ['thiruvananthapuram', 'trivandrum']],
  ['Indore', ['indore']],
  ['Coimbatore', ['coimbatore']],
  ['Lucknow', ['lucknow']],
  ['Bhubaneswar', ['bhubaneswar']],
  ['Nagpur', ['nagpur']],
  ['Surat', ['surat']],
  ['Vadodara', ['vadodara', 'baroda']],
  ['Mysuru', ['mysuru', 'mysore']],
  ['Mangaluru', ['mangaluru', 'mangalore']],
  ['Visakhapatnam', ['visakhapatnam', 'vizag']],
  ['Goa', ['goa', 'panaji']],
  ['Faridabad', ['faridabad']],
  ['Ghaziabad', ['ghaziabad']],
];

const FOREIGN = [
  'united states', 'usa', 'us', 'u.s.', 'america', 'americas', 'north america', 'canada', 'toronto', 'vancouver', 'united kingdom', 'uk', 'england',
  'london', 'europe', 'eu', 'emea', 'germany', 'berlin', 'munich', 'france', 'paris', 'netherlands', 'amsterdam', 'spain', 'madrid', 'barcelona',
  'ireland', 'dublin', 'poland', 'portugal', 'lisbon', 'sweden', 'switzerland', 'zurich', 'singapore', 'dubai', 'uae', 'abu dhabi', 'saudi',
  'riyadh', 'qatar', 'israel', 'tel aviv', 'australia', 'sydney', 'melbourne', 'new zealand', 'japan', 'tokyo', 'korea', 'seoul', 'china',
  'hong kong', 'taiwan', 'brazil', 'mexico', 'latam', 'argentina', 'colombia', 'philippines', 'manila', 'indonesia', 'jakarta', 'vietnam',
  'malaysia', 'kuala lumpur', 'thailand', 'bangkok', 'south africa', 'nigeria', 'lagos', 'kenya', 'nairobi', 'egypt', 'turkey', 'istanbul',
  'san francisco', 'sf', 'bay area', 'new york', 'nyc', 'seattle', 'austin', 'boston', 'chicago', 'los angeles', 'denver', 'atlanta', 'miami',
  'washington', 'pst', 'est', 'cet', 'ny', 'ca', 'tx', 'wa',
];

export type LocationVerdict = 'india_city' | 'india' | 'remote_global' | 'remote_unknown' | 'unknown' | 'reject';

export interface LocationAnalysis {
  /** Canonical tags for filtering: Indian cities, "India", "Remote". */
  tags: string[];
  verdict: LocationVerdict;
  points: number;
  reason: string;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const word = (needle: string) => new RegExp(`(^|[^a-z])${esc(needle)}($|[^a-z])`, 'i');
const CITY_RES = INDIAN_CITIES.map(([canon, alts]) => [canon, alts.map(word)] as const);
const FOREIGN_RES = FOREIGN.map((f) => [f, f.length <= 3 ? new RegExp(`(^|[^A-Za-z])${esc(f.toUpperCase())}($|[^A-Za-z])`) : word(f)] as const);

export function analyzeLocation(raw: string | undefined, criteria?: Pick<Criteria, 'allowedLocations' | 'rejectLocationPatterns'>): LocationAnalysis {
  const text = (raw ?? '').trim();
  const lower = text.toLowerCase();
  const tags: string[] = [];
  for (const [canon, res] of CITY_RES) if (res.some((r) => r.test(lower))) tags.push(canon);
  const cityFound = tags.length > 0;
  const extraAllowed = (criteria?.allowedLocations ?? []).find(
    (a) => !['remote', 'india'].includes(a.toLowerCase()) && word(a.toLowerCase()).test(lower) && !tags.includes(a),
  );
  if (extraAllowed && !cityFound) tags.push(extraAllowed);
  const india = cityFound || !!extraAllowed || /\bindia\b|\bindian\b|,\s*IN$|\(IN\)/i.test(text);
  if (india) tags.push('India');
  const remote = /\bremote\b|work from home|\bwfh\b|anywhere|worldwide|\bglobal\b|distributed/i.test(text);
  if (remote) tags.push('Remote');

  const rejected = (criteria?.rejectLocationPatterns ?? []).find((p) => p.trim() && lower.includes(p.toLowerCase()));
  if (rejected) return { tags, verdict: 'reject', points: 0, reason: `Location says "${rejected}"` };

  if (cityFound) return { tags, verdict: 'india_city', points: 20, reason: `Location: ${tags.filter((t) => t !== 'India' && t !== 'Remote').join(', ')}` };
  if (india) return { tags, verdict: 'india', points: 18, reason: remote ? 'Location: remote, India allowed' : 'Location: India' };

  const foreign = FOREIGN_RES.filter(([, re]) => re.test(text)).map(([f]) => f);
  const global = /anywhere|worldwide|\bglobal\b|\bapac\b|\basia\b/i.test(text);
  if (remote && global && !/only/i.test(text)) return { tags, verdict: 'remote_global', points: 15, reason: 'Location: remote, worldwide/APAC' };
  if (foreign.length) return { tags, verdict: 'reject', points: 0, reason: `Location outside India (${foreign.slice(0, 2).join(', ')})` };
  if (remote) return { tags, verdict: 'remote_unknown', points: 8, reason: 'Location: remote, region not stated' };
  if (!text) return { tags, verdict: 'unknown', points: 5, reason: 'Location not stated' };
  return { tags, verdict: 'unknown', points: 5, reason: `Location "${text}" not recognised` };
}

/** Canonical city names (for the dashboard location filter). */
export const INDIAN_CITY_NAMES = INDIAN_CITIES.map(([c]) => c);

export const NCR_CITIES = ['Delhi', 'Gurugram', 'Noida', 'Faridabad', 'Ghaziabad'];

export interface AllowedLocations {
  cities: Set<string>;
  anyIndia: boolean;
  remote: boolean;
}

/**
 * Interpret the user's allowed-location list. Special entries: "Delhi NCR" (all NCR cities), "India" (any Indian
 * city), "Remote" (remote roles open to India). Anything else is matched as a city name or alias.
 */
export function expandAllowed(list: string[]): AllowedLocations {
  const out: AllowedLocations = { cities: new Set(), anyIndia: false, remote: false };
  for (const raw of list) {
    const e = raw.trim().toLowerCase();
    if (!e) continue;
    if (e === 'india') out.anyIndia = true;
    else if (e === 'remote') out.remote = true;
    else if (e === 'delhi ncr' || e === 'ncr') NCR_CITIES.forEach((c) => out.cities.add(c));
    else {
      const canon = CITY_RES.find(([, res]) => res.some((r) => r.test(e)))?.[0];
      out.cities.add(canon ?? raw.trim());
    }
  }
  return out;
}

/** Apply the allowed list on top of the location analysis. */
export function checkAllowedLocation(a: LocationAnalysis, allowedList: string[]): { ok: boolean; points: number; reason: string } {
  if (a.verdict === 'reject') return { ok: false, points: 0, reason: a.reason };
  const allowed = expandAllowed(allowedList);
  const cities = a.tags.filter((t) => t !== 'India' && t !== 'Remote');
  const hit = cities.filter((c) => allowed.cities.has(c));
  if (hit.length) return { ok: true, points: 20, reason: `Location: ${hit.join(', ')} (in your list)` };
  if (allowed.anyIndia && (a.verdict === 'india_city' || (a.verdict === 'india' && !a.tags.includes('Remote')))) {
    return { ok: true, points: a.points, reason: a.reason };
  }
  if (allowed.remote && a.tags.includes('Remote')) return { ok: true, points: a.points, reason: a.reason };
  const wanted = [...(allowed.cities.size ? [`${[...allowed.cities].join('/')}`] : []), ...(allowed.anyIndia ? ['India'] : []), ...(allowed.remote ? ['Remote'] : [])].join(', ');
  const where = cities.length ? cities.join(', ') : a.tags.includes('Remote') ? 'Remote' : a.verdict === 'unknown' ? 'not stated' : a.tags.join(', ') || 'unknown';
  return { ok: false, points: 0, reason: `Location ${where} is outside your list (${wanted || 'empty list'})` };
}
