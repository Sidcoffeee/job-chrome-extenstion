import type { ApplyMethod } from '../db/types';
import type { Company } from '../lib/userData';
import type { Settings, SourceId } from '../lib/settings';
import type { Fetcher } from './http';
import type { CapturedPost } from '../parsers/postParser';

/** What every source adapter returns. Scoring, dedupe and storage happen in the runner. */
export type JobSourceId = SourceId | 'linkedin-post' | 'linkedin-jobs';

export interface RawJob {
  source: JobSourceId;
  url: string;
  title: string;
  company: string;
  location: string;
  description?: string;
  postedAt?: number;
  applyUrl?: string;
  applyEmail?: string;
  applyMethod: ApplyMethod;
  /** Keep the original post text for audit (posts, comments). */
  rawText?: string;
  /** Curated PM-only source: vague titles are kept at low priority. */
  curated?: boolean;
  /** Extra audit lines (e.g. how a post was classified), appended to the score reasons. */
  notes?: string[];
}

export interface SourceContext {
  fetcher: Fetcher;
  settings: Settings;
  now: number;
  /** Classify free-form posts (regex + local LLM), skipping posts seen before. Provided by the runner. */
  classify?: (posts: CapturedPost[]) => Promise<RawJob[]>;
  /** Run a Google query in the user's Chrome (service worker only). */
  googleSearch?: (query: string) => Promise<GoogleSearchResult>;
}

export interface GoogleResultItem {
  title: string;
  url: string;
  snippet: string;
}
export type GoogleSearchResult = { blocked: string | null; results: GoogleResultItem[] };

/** One unit of work in a run. ATS sources get one task per company so a run can resume mid-way. */
export interface SourceTask {
  key: string;
  source: SourceId;
  label: string;
  run: (ctx: SourceContext) => Promise<RawJob[]>;
}

export type AtsAdapter = (ctx: SourceContext, company: Company) => Promise<RawJob[]>;

export const isoToMs = (s: string | number | undefined | null): number | undefined => {
  if (s == null || s === '') return undefined;
  const n = typeof s === 'number' ? (s < 1e12 ? s * 1000 : s) : Date.parse(s);
  return Number.isFinite(n) ? n : undefined;
};

export function applyMethodFor(url: string | undefined, email: string | undefined, fallback: ApplyMethod = 'other'): ApplyMethod {
  if (url && /docs\.google\.com\/forms|forms\.gle|lnkd\.in|typeform\.com|tally\.so|jotform/i.test(url)) return 'form_link';
  if (url && /greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|smartrecruiters\.com/i.test(url)) return 'ats';
  if (email && !url) return 'email';
  if (email) return 'email';
  return fallback;
}
