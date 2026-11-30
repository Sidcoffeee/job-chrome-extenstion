import type { Criteria } from '../lib/settings';
import { parseExperience } from './experience';
import { analyzeLocation, checkAllowedLocation } from './location';
import { matchTitle } from './title';

export interface ScoreInput {
  title: string;
  location: string;
  /** Description / post body; used for experience. */
  text?: string;
  postedAt?: number;
  /** Source is a curated PM job board: vague titles ("Multiple roles") are kept at low priority. */
  curated?: boolean;
}

export interface Evaluation {
  accept: boolean;
  score: number;
  reasons: string[];
  rejectReason?: string;
  expMin: number | null;
  expMax: number | null;
  locationTags: string[];
}

const DAY = 86_400_000;

/**
 * Score 0-100: title (max 45) + experience (max 30) + location (max 20) + freshness (max 5).
 * Rejects: non-target titles, seniority above target, minimum experience above the range, locations outside India.
 */
export function evaluateJob(input: ScoreInput, criteria: Criteria, now = Date.now()): Evaluation {
  const reasons: string[] = [];
  const loc = analyzeLocation(input.location, criteria);
  const exp = parseExperience(`${input.title}\n${input.text ?? ''}`);
  const base = { expMin: exp?.min ?? null, expMax: exp?.max ?? null, locationTags: loc.tags };
  const reject = (why: string): Evaluation => ({ accept: false, score: 0, reasons: [why], rejectReason: why, ...base });

  // Title
  const t = matchTitle(input.title, criteria);
  let titlePts = t.points;
  if (t.tier === 'excluded') return reject(t.reason);
  if (t.tier === 'none') {
    if (!input.curated) return reject(t.reason);
    titlePts = 15;
    reasons.push(`Title "${input.title.trim()}" is vague, kept because the source only lists PM jobs`);
  } else reasons.push(t.reason);

  // Experience
  let expPts: number;
  if (!exp) {
    expPts = 15;
    reasons.push('Experience: not stated');
  } else {
    const lo = exp.min ?? 0;
    const hi = exp.max ?? Math.max(lo, criteria.expMax);
    const label = exp.max == null ? `${lo}+` : `${lo}–${exp.max}`;
    if (lo > criteria.expMax) return reject(`Experience ${label} yrs: minimum is above your ${criteria.expMax}`);
    if (hi < criteria.expMin) {
      expPts = 10;
      reasons.push(`Experience ${label} yrs: below your range`);
    } else if (lo >= criteria.expMax) {
      expPts = 22;
      reasons.push(`Experience ${label} yrs: minimum at the top of your range`);
    } else {
      expPts = 30;
      reasons.push(`Experience ${label} yrs overlaps ${criteria.expMin}–${criteria.expMax}`);
    }
  }

  // Location
  const allowed = checkAllowedLocation(loc, criteria.allowedLocations);
  if (!allowed.ok) return reject(allowed.reason);
  reasons.push(allowed.reason);

  // Freshness
  let freshPts = 0;
  if (input.postedAt) {
    const age = (now - input.postedAt) / DAY;
    freshPts = age <= 3 ? 5 : age <= 14 ? 3 : age <= 30 ? 1 : 0;
    if (freshPts) reasons.push(`Posted ${Math.max(0, Math.round(age))} day(s) ago`);
  }

  const score = Math.max(0, Math.min(100, titlePts + expPts + allowed.points + freshPts));
  return { accept: true, score, reasons, ...base };
}
