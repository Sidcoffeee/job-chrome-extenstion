// Company research: pure parsers over Google result snippets. Every value keeps the result it came from, so the
// UI can show "where did this come from". Nothing here fetches; see ./run.ts.

import type { GoogleResultItem } from '../sources/types';

export interface Sourced<T> {
  value: T;
  /** URL of the search result the value was read from. */
  from: string;
}

export interface Rating {
  site: 'glassdoor' | 'ambitionbox';
  rating: number;
  reviews: number | null;
  from: string;
}

export interface Person {
  name: string;
  title: string;
  url: string;
  /** Higher = more senior (founder/CXO 100 … intern 5). */
  seniority: number;
  recruiter: boolean;
}

export const COMPANY_TYPES = ['Early-stage startup', 'Funded startup', 'Unicorn / late-stage startup', 'Mid-size company', 'Large Indian company', 'MNC', 'Local / SME', 'Lala company (family-run)', 'Government / PSU', 'Unknown'] as const;
export type CompanyType = (typeof COMPANY_TYPES)[number];

const text = (r: GoogleResultItem) => `${r.title} ${r.snippet}`;
const num = (s: string) => {
  const t = s.replace(/,/g, '').trim().toLowerCase();
  const m = /^(\d+(?:\.\d+)?)\s*(k|lakh|l|m)?\+?$/.exec(t);
  if (!m) return Number.NaN;
  const n = Number(m[1]);
  return m[2] === 'k' ? n * 1000 : m[2] === 'lakh' || m[2] === 'l' ? n * 100_000 : m[2] === 'm' ? n * 1_000_000 : n;
};

// ---- Employee count --------------------------------------------------------------------------------------

export interface SizeRange {
  min: number;
  max: number | null;
  label: string;
}

/** "51-200 employees", "1,001-5,000 employees", "10,001+ employees", "1k-5k Employees", "Company size: 11-50" → range. */
export function parseSize(s: string): SizeRange | null {
  const t = s.replace(/–|—/g, '-');
  const re = /(\d[\d,.]*\s*[kK]?)\s*(?:-|to)\s*(\d[\d,.]*\s*[kK]?)\s*(?:employees|employee|people|staff)|(\d[\d,.]*\s*[kK]?)\s*\+\s*(?:employees|employee|people)|company size:?\s*(\d[\d,.]*)\s*(?:-|to)\s*(\d[\d,.]*)|(?:employees|employee count|headcount|team size)\s*[:\-]?\s*(\d[\d,.]*\s*[kK]?)\s*(?:-|to)\s*(\d[\d,.]*\s*[kK]?)/i;
  const m = re.exec(t);
  if (!m) return null;
  if (m[3]) {
    const min = num(m[3]);
    return Number.isFinite(min) ? { min, max: null, label: `${fmt(min)}+` } : null;
  }
  const a = num(m[1] ?? m[4] ?? m[6] ?? '');
  const b = num(m[2] ?? m[5] ?? m[7] ?? '');
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
  return { min: a, max: b, label: `${fmt(a)}-${fmt(b)}` };
}

const fmt = (n: number) => (n >= 1000 && n % 1000 === 0 ? `${n / 1000}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

/** Most common size range across results (LinkedIn/AmbitionBox snippets usually agree). */
export function findSize(results: GoogleResultItem[]): Sourced<SizeRange> | null {
  const hits: Sourced<SizeRange>[] = [];
  for (const r of results) {
    const s = parseSize(text(r));
    if (s) hits.push({ value: s, from: r.url });
  }
  if (!hits.length) return null;
  const pref = hits.find((h) => /linkedin\.com\/company/.test(h.from)) ?? hits.find((h) => /ambitionbox/.test(h.from));
  return pref ?? hits[0]!;
}

// ---- Ratings ---------------------------------------------------------------------------------------------

/**
 * Review ratings as Google shows them: "Rating: 3.8 · 1,234 reviews", "3.9/5 based on 1.2k reviews",
 * "rated 4.1 out of 5", "★★★★☆ 3.8 (245)".
 */
export function parseRating(s: string): { rating: number; reviews: number | null } | null {
  const t = s.replace(/\s+/g, ' ');
  const r =
    /rating:?\s*(\d(?:\.\d)?)\s*(?:\/\s*5|out of 5)?/i.exec(t) ??
    /\b(\d(?:\.\d)?)\s*(?:\/\s*5|out of 5|stars?)\b/i.exec(t) ??
    /rated\s*(\d(?:\.\d)?)/i.exec(t) ??
    /[★⭐]+[☆]*\s*(\d(?:\.\d)?)/.exec(t);
  if (!r) return null;
  const rating = Number(r[1]);
  if (!(rating > 0 && rating <= 5)) return null;
  const v = /(\d[\d,.]*\s*[kK]?)\+?\s*(?:reviews?|ratings?|votes?)/i.exec(t) ?? /\((\d[\d,]*)\)/.exec(t);
  const reviews = v ? num(v[1]!.replace(/\s/g, '')) : Number.NaN;
  return { rating, reviews: Number.isFinite(reviews) ? Math.round(reviews) : null };
}

/** Rating for one review site, only from that site's own result URLs and about this company. */
export function findRating(results: GoogleResultItem[], site: Rating['site'], company: string): Rating | null {
  const host = site === 'glassdoor' ? /glassdoor\./ : /ambitionbox\.com/;
  const key = companyKey(company);
  for (const r of results) {
    if (!host.test(r.url)) continue;
    if (key && !companyKey(`${r.title} ${r.url}`).includes(key.slice(0, Math.max(4, Math.min(key.length, 10))))) continue;
    const p = parseRating(text(r));
    if (p) return { site, ...p, from: r.url };
  }
  return null;
}

// ---- People ----------------------------------------------------------------------------------------------

const SENIORITY: [RegExp, number][] = [
  [/\b(founder|co-?founder|ceo|chief executive|managing director|\bmd\b|owner|president|chairman)\b/i, 100],
  [/\b(cto|cpo|coo|cfo|cmo|cbo|chro|chief)\b/i, 90],
  [/\b(svp|evp|senior vice president|vice president|\bvp\b)\b/i, 80],
  [/\b(director|head of|head -|\bhead\b|general manager|\bgm\b|country manager|partner)\b/i, 70],
  [/\b(principal|staff|lead|group product manager|senior manager|associate director)\b/i, 55],
  [/\b(manager|senior)\b/i, 40],
  [/\b(engineer|analyst|associate|specialist|executive|consultant|designer|developer|recruiter)\b/i, 25],
  [/\b(intern|trainee|fresher|student)\b/i, 5],
];
const RECRUITER = /\b(recruit\w*|talent acquisition|\bta\b|hr\b|human resources|people (partner|ops|operations)|hiring|talent partner|staffing)\b/i;

/** "Priya Mehta - Head of Product - Acme | LinkedIn" → person; only LinkedIn profiles that mention this company. */
export function parsePeople(results: GoogleResultItem[], company: string): Person[] {
  const key = companyKey(company);
  const out: Person[] = [];
  const seen = new Set<string>();
  for (const r of results) {
    if (!/linkedin\.com\/in\//.test(r.url)) continue;
    const title = r.title.replace(/\s*\|\s*LinkedIn.*$/i, '').trim();
    const parts = title.split(/\s+[-–—|]\s+/).map((p) => p.trim()).filter(Boolean);
    const name = parts[0] ?? '';
    if (!name || name.length > 60 || /\d/.test(name)) continue;
    const role = parts.slice(1).filter((p) => companyKey(p) !== key).join(' · ') || /(?:^|\. )([^.]*?)\s+at\s+/i.exec(r.snippet)?.[1] || '';
    const about = companyKey(`${title} ${r.snippet}`);
    if (key && !about.includes(key)) continue;
    const id = r.url.replace(/[?#].*$/, '').replace(/\/$/, '');
    if (seen.has(id)) continue;
    seen.add(id);
    const roleText = `${role} ${parts.slice(1).join(' ')}`;
    const seniority = SENIORITY.find(([re]) => re.test(roleText))?.[1] ?? 15;
    out.push({ name, title: role || '(title not shown)', url: id, seniority, recruiter: RECRUITER.test(roleText) });
  }
  return out;
}

/** Ten most senior people, recruiters listed separately. */
export function topPeople(people: Person[], n = 10): { top: Person[]; recruiters: Person[] } {
  const sorted = [...people].sort((a, b) => b.seniority - a.seniority);
  return { top: sorted.filter((p) => !p.recruiter).slice(0, n), recruiters: people.filter((p) => p.recruiter).slice(0, n) };
}

// ---- Website and emails ----------------------------------------------------------------------------------

const AGGREGATORS =
  /(linkedin|glassdoor|ambitionbox|indeed|naukri|crunchbase|tracxn|zaubacorp|tofler|wikipedia|facebook|instagram|twitter|x\.com|youtube|justdial|indiamart|economictimes|inc42|yourstory|livemint|moneycontrol|google|apollo\.io|zoominfo|rocketreach|signalhire|lusha|contactout|owler|craft\.co|cbinsights|pitchbook|dnb\.com|bloomberg|reuters|medium|quora|reddit|github|play\.google|apps\.apple|wellfound|angel\.co|instahyre|iimjobs|hirist|cutshort|foundit|shine|monster|timesjobs|internshala)\./i;

export function companyKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/\b(private|pvt|limited|ltd|llp|inc|corp|corporation|technologies|technology|tech|solutions|services|india|labs|software|systems|co)\b\.?/g, ' ')
    .replace(/[^a-z0-9]/g, '');
}

/** The company's own site: a result host that contains the company's name and is not a job board / news / data site. */
export function guessWebsite(results: GoogleResultItem[], company: string): Sourced<string> | null {
  const key = companyKey(company);
  if (key.length < 3) return null;
  for (const r of results) {
    let host: string;
    try {
      host = new URL(r.url).hostname.replace(/^www\./, '');
    } catch {
      continue;
    }
    if (AGGREGATORS.test(host)) continue;
    const base = host.split('.').slice(0, -1).join('');
    if (companyKey(base).includes(key.slice(0, Math.min(key.length, 8))) || key.includes(companyKey(base))) return { value: host, from: r.url };
  }
  return null;
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const ROLE_MAILBOX = /^(hr|careers?|jobs?|talent|recruit\w*|hiring|people|ta)\b/i;

/** Emails shown in the results. Ones on the company's domain (or HR/careers mailboxes) first. Never guessed. */
export function findEmails(results: GoogleResultItem[], domain?: string): Sourced<string>[] {
  const out: Sourced<string>[] = [];
  const seen = new Set<string>();
  for (const r of results) {
    for (const m of text(r).matchAll(EMAIL)) {
      const e = m[0].replace(/\.$/, '').toLowerCase();
      if (seen.has(e) || /\.(png|jpg|jpeg|gif|webp|svg)$/.test(e) || /example\.|sentry|wixpress|@(gmail|yahoo|outlook|hotmail)\.com$/.test(e) && !ROLE_MAILBOX.test(e)) continue;
      seen.add(e);
      out.push({ value: e, from: r.url });
    }
  }
  const score = (e: string) => (domain && e.endsWith(`@${domain}`) ? 2 : 0) + (ROLE_MAILBOX.test(e) ? 1 : 0);
  return out.sort((a, b) => score(b.value) - score(a.value)).slice(0, 8);
}

// ---- Facts for type classification -----------------------------------------------------------------------

export interface CompanyFacts {
  founded?: number;
  funding?: string;
  unicorn: boolean;
  mnc: boolean;
  psu: boolean;
  family: boolean;
  listed: boolean;
  hq?: string;
}

export function findFacts(results: GoogleResultItem[]): CompanyFacts {
  const all = results.map(text).join(' \n ');
  const founded = /\b(?:founded|established|incorporated|since)\s*(?:in|:)?\s*((?:19|20)\d{2})\b/i.exec(all)?.[1];
  const funding =
    /\b(series [a-h]\b|seed round|pre-seed|pre-series [a-h]|angel round|bootstrapped|ipo)/i.exec(all)?.[1] ??
    /\braised\s+(?:\$|usd|inr|rs\.?|₹)?\s*[\d.]+\s*(?:million|mn|m|crore|cr|billion|bn)\b/i.exec(all)?.[0];
  const hq = /\b(?:headquarters|headquartered in|hq)\s*:?\s*(?:in\s+)?([A-Z][A-Za-z .]+?)(?:[,.;·|]|\s{2}|$)/.exec(all)?.[1]?.trim();
  return {
    founded: founded ? Number(founded) : undefined,
    funding: funding ? funding.replace(/\s+/g, ' ') : undefined,
    unicorn: /\bunicorn\b|\bdecacorn\b/i.test(all),
    mnc: /\b(foreign mnc|multinational|mnc\b|global (company|leader|headquarters)|fortune 500|offices in \d{2,} countries|subsidiary of)\b/i.test(all),
    psu: /\b(psu|public sector undertaking|government of india enterprise|a government of|central public sector|navratna|maharatna|miniratna)\b/i.test(all),
    family: /\b(family[- ]owned|family[- ]run|family business|proprietorship|proprietor|& sons|and sons|traders|trading co|enterprises|udyog|textiles|exports|distributor|wholesale)\b/i.test(all),
    listed: /\b(nse|bse|nasdaq|nyse|listed company|publicly traded|public company)\b/i.test(all),
    hq,
  };
}

/** Company type from size + facts. Rules, not the LLM, so the label is explainable. */
export function classifyType(size: SizeRange | null, f: CompanyFacts): { type: CompanyType; why: string } {
  const n = size ? (size.max ?? size.min * 2) : null;
  const young = f.founded !== undefined && f.founded >= new Date().getFullYear() - 12;
  if (f.psu) return { type: 'Government / PSU', why: 'Results describe it as a public-sector / government enterprise' };
  if (f.mnc && (n === null || n >= 500)) return { type: 'MNC', why: 'Results call it a multinational / global company' };
  if (f.unicorn) return { type: 'Unicorn / late-stage startup', why: 'Results mention unicorn status' };
  if (f.funding && !/bootstrapped|ipo/i.test(f.funding) && (n === null || n <= 2000)) {
    return n !== null && n <= 50 ? { type: 'Early-stage startup', why: `Funding (${f.funding}) and ${size!.label} employees` } : { type: 'Funded startup', why: `Funding mentioned: ${f.funding}` };
  }
  if (n !== null && n >= 5000) return { type: f.mnc ? 'MNC' : 'Large Indian company', why: `${size!.label} employees` };
  if (f.family && (n === null || n <= 500)) return { type: 'Lala company (family-run)', why: 'Family-owned / trading / proprietorship signals and no funding found' };
  if (n !== null && n > 200) return { type: 'Mid-size company', why: `${size!.label} employees` };
  if (n !== null && young) return { type: 'Early-stage startup', why: `Founded ${f.founded}, ${size!.label} employees` };
  if (n !== null) return { type: 'Local / SME', why: `${size!.label} employees, no funding or MNC signals found` };
  return { type: 'Unknown', why: 'Not enough in the search results' };
}

// ---- Scores ----------------------------------------------------------------------------------------------

export interface FitInput {
  sectors: string[];
  skills: string[];
  role: string;
}

/** 0-100 fit from overlap of your sectors / skills / role with what the results say the company does. */
export function fitScore(p: FitInput, companyText: string, people: Person[]): { score: number; reasons: string[] } {
  const t = companyText.toLowerCase();
  const reasons: string[] = [];
  let score = 30;
  const sectorHits = p.sectors.filter((s) => s.trim() && t.includes(s.toLowerCase()));
  if (sectorHits.length) {
    score += 25;
    reasons.push(`Same sector: ${sectorHits.join(', ')}`);
  } else if (p.sectors.length) reasons.push(`None of your sectors (${p.sectors.slice(0, 3).join(', ')}) show up for this company`);
  const skillHits = p.skills.filter((s) => s.length > 1 && new RegExp(`\\b${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(t));
  if (skillHits.length) {
    score += Math.min(20, skillHits.length * 7);
    reasons.push(`Your skills mentioned: ${skillHits.slice(0, 5).join(', ')}`);
  }
  const roleWord = /product/i.test(p.role) ? /product/i : new RegExp(p.role.split(/\s+/).filter((w) => w.length > 3)[0] ?? 'zzzz', 'i');
  const sameFunction = people.filter((x) => roleWord.test(x.title));
  if (sameFunction.length) {
    score += Math.min(20, 8 + sameFunction.length * 4);
    reasons.push(`${sameFunction.length} people in a role like yours (${sameFunction[0]!.title})`);
  } else reasons.push('No one in a role like yours found in the results');
  if (/\b(product|platform|saas|app|software)\b/.test(t)) {
    score += 5;
    reasons.push('Builds its own product/software');
  }
  return { score: Math.max(0, Math.min(100, score)), reasons };
}

/**
 * Worth joining, 0-10: reviews (rating, weighted by how many reviews back it) 50%, your fit 30%,
 * stability from type/size 20%. Each part is shown in the UI.
 */
export function worthScore(ratings: Rating[], fit: number, type: CompanyType): { score: number; parts: { label: string; value: number; max: number }[] } {
  const withCount = ratings.filter((r) => r.rating > 0);
  let reviewPart = 2.5; // unknown → neutral
  if (withCount.length) {
    const w = withCount.map((r) => Math.min(1, Math.log10((r.reviews ?? 10) + 1) / 3)); // 1000+ reviews = full weight
    const avg = withCount.reduce((s, r, i) => s + r.rating * w[i]!, 0) / Math.max(0.0001, w.reduce((a, b) => a + b, 0));
    const confidence = Math.max(...w);
    // 3.0/5 → 1.5, 4.5/5 → 5; blend towards neutral when there are few reviews.
    const raw = Math.max(0, Math.min(5, ((avg - 2.5) / 2) * 5));
    reviewPart = raw * confidence + 2.5 * (1 - confidence);
  }
  const fitPart = (fit / 100) * 3;
  const STABILITY: Record<CompanyType, number> = {
    MNC: 2,
    'Large Indian company': 2,
    'Government / PSU': 2,
    'Unicorn / late-stage startup': 1.6,
    'Mid-size company': 1.5,
    'Funded startup': 1.2,
    'Early-stage startup': 0.8,
    'Local / SME': 0.8,
    'Lala company (family-run)': 0.5,
    Unknown: 1,
  };
  const stab = STABILITY[type];
  const score = Math.round((reviewPart + fitPart + stab) * 10) / 10;
  return {
    score,
    parts: [
      { label: withCount.length ? 'Employee reviews' : 'Employee reviews (none found, neutral)', value: Math.round(reviewPart * 10) / 10, max: 5 },
      { label: 'Your fit', value: Math.round(fitPart * 10) / 10, max: 3 },
      { label: `Stability (${type})`, value: stab, max: 2 },
    ],
  };
}
