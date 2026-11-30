import type { Criteria } from '../lib/settings';

// Title matching. Order matters: excluded seniority → low priority → target → none.

const ABBREVIATIONS: [RegExp, string][] = [
  [/\bapm\b/g, 'associate product manager'],
  [/\bspm\b/g, 'senior product manager'],
  [/\bgpm\b/g, 'group product manager'],
  [/\bpm\b/g, 'product manager'],
  [/\bpo\b/g, 'product owner'],
];

export function normalizeTitle(raw: string): string {
  let s = raw
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\bsr\b\.?/g, 'senior')
    .replace(/\bjr\b\.?/g, 'junior')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9+]+/g, ' ')
    .replace(/\b(manager|owner|associate|analyst)s\b/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  for (const [re, full] of ABBREVIATIONS) s = s.replace(re, full);
  return s;
}

const EXCLUDED = /\b(lead|principal|staff|director|head|vp|vice president|chief|cpo|group product|intern|internship|trainee)\b/;
const LOW_PREFIX = /\b(senior|junior)\b/;

export type TitleTier = 'target' | 'low' | 'excluded' | 'none';
export interface TitleMatch {
  tier: TitleTier;
  points: number;
  reason: string;
  matched?: string;
}

const contains = (hay: string, needle: string) => needle.length > 0 && ` ${hay} `.includes(` ${needle} `);

export function matchTitle(title: string, criteria: Pick<Criteria, 'titles' | 'lowPriorityTitles'>): TitleMatch {
  const t = normalizeTitle(title);
  const targets = criteria.titles.map(normalizeTitle).filter(Boolean);
  const lows = criteria.lowPriorityTitles.map(normalizeTitle).filter(Boolean);
  const hitTarget = targets.filter((x) => contains(t, x)).sort((a, b) => b.length - a.length)[0];
  const hitLow = lows.filter((x) => contains(t, x)).sort((a, b) => b.length - a.length)[0];

  if (EXCLUDED.test(t) && (hitTarget || hitLow)) {
    return { tier: 'excluded', points: 0, reason: `Title "${title.trim()}" is above or outside the target level` };
  }
  if (hitLow || (hitTarget && LOW_PREFIX.test(t))) {
    const m = hitLow ?? hitTarget!;
    return { tier: 'low', points: 20, reason: `Title: low-priority match "${m}"`, matched: m };
  }
  if (hitTarget) {
    const base = hitTarget.includes('associate') ? 45 : 40;
    const exact = t === hitTarget;
    return {
      tier: 'target',
      points: exact ? base : base - 3,
      reason: exact ? `Title: exact match "${hitTarget}"` : `Title contains "${hitTarget}"`,
      matched: hitTarget,
    };
  }
  return { tier: 'none', points: 0, reason: `Title "${title.trim()}" is not a target role` };
}

/** Find the first target/low-priority role phrase anywhere in free text (for posts without a title field). */
export function findRoleInText(text: string, criteria: Pick<Criteria, 'titles' | 'lowPriorityTitles'>): string | undefined {
  const norm = normalizeTitle(text);
  const all = [...criteria.titles, ...criteria.lowPriorityTitles]
    .map((raw) => ({ raw, n: normalizeTitle(raw) }))
    .filter((x) => x.n && contains(norm, x.n))
    .sort((a, b) => b.n.length - a.n.length);
  return all[0]?.raw;
}
