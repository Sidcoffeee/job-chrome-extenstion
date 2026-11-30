import type { ApplyMethod, Job, JobStatus } from '../db/types';
import { analyzeLocation, NCR_CITIES } from '../parsers/location';

export interface JobFilters {
  statuses: JobStatus[]; // empty = all
  source: string; // '' = all
  applyMethod: ApplyMethod | ''; // '' = all
  minScore: number;
  from: string; // 'YYYY-MM-DD' (local) or ''
  to: string; // inclusive
  search: string;
  /** '' = all; 'Delhi NCR' (any NCR city); a canonical city; 'Remote'; 'India' (any Indian location). */
  location: string;
  company: string; // '' = all
  /** Experience window in years; a job matches when its range overlaps it. '' = no bound. */
  expFrom: number | '';
  expTo: number | '';
  /** Keep jobs that do not state experience when an experience window is set. */
  includeUnknownExp: boolean;
}

export const EMPTY_FILTERS: JobFilters = {
  statuses: [], source: '', applyMethod: '', minScore: 0, from: '', to: '', search: '',
  location: '', company: '', expFrom: '', expTo: '', includeUnknownExp: true,
};

const tagCache = new Map<string, string[]>();
/** Canonical location tags for a job's location text (cached; used by the filter and its dropdown). */
export function locationTags(location: string): string[] {
  let t = tagCache.get(location);
  if (!t) {
    t = analyzeLocation(location).tags;
    if (tagCache.size > 5000) tagCache.clear();
    tagCache.set(location, t);
  }
  return t;
}

export function matchesLocation(location: string, wanted: string): boolean {
  if (!wanted) return true;
  const tags = locationTags(location);
  if (wanted === 'Delhi NCR') return tags.some((t) => NCR_CITIES.includes(t));
  return tags.includes(wanted);
}

export function matchesExperience(j: Pick<Job, 'expMin' | 'expMax'>, from: number | '', to: number | '', includeUnknown: boolean): boolean {
  if (from === '' && to === '') return true;
  if (j.expMin == null && j.expMax == null) return includeUnknown;
  const lo = j.expMin ?? 0;
  const hi = j.expMax ?? Infinity; // "3+" is open-ended
  return (to === '' || lo <= to) && (from === '' || hi >= from);
}

export type SortKey = 'score' | 'title' | 'company' | 'location' | 'source' | 'foundAt' | 'status' | 'lastEventAt';
export interface Sort {
  key: SortKey;
  dir: 'asc' | 'desc';
}

function dayStart(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y!, m! - 1, d!).getTime();
}

const norm = (s: string) => s.toLowerCase().normalize('NFKD');

/** Pure: apply dashboard filters. Search matches title, company, location, source, email and raw text; all words must match. */
export function filterJobs(jobs: Job[], f: JobFilters): Job[] {
  const words = norm(f.search).split(/\s+/).filter(Boolean);
  const from = f.from ? dayStart(f.from) : -Infinity;
  const to = f.to ? dayStart(f.to) + 86_400_000 - 1 : Infinity;
  return jobs.filter((j) => {
    if (f.statuses.length && !f.statuses.includes(j.status)) return false;
    if (f.source && j.source !== f.source) return false;
    if (f.applyMethod && j.applyMethod !== f.applyMethod) return false;
    if (j.score < f.minScore) return false;
    if (j.foundAt < from || j.foundAt > to) return false;
    if (f.company && j.company !== f.company) return false;
    if (!matchesLocation(j.location, f.location)) return false;
    if (!matchesExperience(j, f.expFrom, f.expTo, f.includeUnknownExp)) return false;
    if (words.length) {
      const hay = norm([j.title, j.company, j.location, j.source, j.applyEmail ?? '', j.rawText ?? ''].join(' '));
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  });
}

export function sortJobs(jobs: Job[], s: Sort): Job[] {
  const mul = s.dir === 'asc' ? 1 : -1;
  return [...jobs].sort((a, b) => {
    const av = a[s.key] ?? '';
    const bv = b[s.key] ?? '';
    const c = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv));
    return c * mul || (b.foundAt - a.foundAt);
  });
}

export function formatExperience(j: Pick<Job, 'expMin' | 'expMax'>): string {
  const { expMin: lo, expMax: hi } = j;
  if (lo == null && hi == null) return '—';
  if (lo != null && hi != null) return lo === hi ? `${lo} yrs` : `${lo}–${hi} yrs`;
  if (lo != null) return `${lo}+ yrs`;
  return `≤${hi} yrs`;
}
