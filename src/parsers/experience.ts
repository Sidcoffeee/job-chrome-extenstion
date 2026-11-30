export interface ExperienceRange {
  min: number | null;
  max: number | null;
  /** The text that produced the range, for the score reasons / audit. */
  evidence: string;
}

const NUM = String.raw`(\d{1,2}(?:\.\d)?)`;
const YRS = String.raw`(?:years?|yrs?|y\.?o\.?e)`;

const PATTERNS: { re: RegExp; build: (m: RegExpExecArray) => [number | null, number | null] }[] = [
  // "2-4 years", "2 to 4 yrs", "(2-5 Yrs)", "1–3+ years"
  { re: new RegExp(String.raw`${NUM}\s*(?:-|to)\s*${NUM}\s*\+?\s*${YRS}`, 'gi'), build: (m) => [Number(m[1]), Number(m[2])] },
  // "minimum 2 years", "at least 3 yrs", "min. 2 years"
  { re: new RegExp(String.raw`(?:minimum|min\.?|at\s*least|atleast)\s*(?:of\s*)?${NUM}\s*\+?\s*${YRS}`, 'gi'), build: (m) => [Number(m[1]), null] },
  // "3+ years"
  { re: new RegExp(String.raw`${NUM}\s*\+\s*${YRS}`, 'gi'), build: (m) => [Number(m[1]), null] },
  // "Experience: 2 years", "2 years of product experience"
  { re: new RegExp(String.raw`(?:experience|exp)\s*[:\-–]?\s*${NUM}\s*${YRS}`, 'gi'), build: (m) => [Number(m[1]), Number(m[1])] },
  { re: new RegExp(String.raw`${NUM}\s*${YRS}\s*(?:of\s+)?(?:[a-z/&-]+\s+){0,3}?(?:experience|exp\b|work)`, 'gi'), build: (m) => [Number(m[1]), null] },
];

const EXP_CONTEXT = /experience|exp\b|exp:|yoe|work(ed|ing)? in|background/i;

/**
 * Pull a years-of-experience range out of a title + description.
 * Prefers matches near the word "experience"; ignores implausible numbers (company age etc. above 25).
 */
export function parseExperience(text: string): ExperienceRange | null {
  const s = text.replace(/[–—]/g, '-');
  type Cand = { min: number | null; max: number | null; idx: number; near: boolean; evidence: string; prio: number };
  const cands: Cand[] = [];
  PATTERNS.forEach(({ re, build }, prio) => {
    re.lastIndex = 0;
    for (let m = re.exec(s); m; m = re.exec(s)) {
      const [min, max] = build(m);
      if (min == null || min > 25 || (max != null && (max > 30 || max < min))) continue;
      const window = s.slice(Math.max(0, m.index - 60), m.index + m[0].length + 60);
      cands.push({ min, max, idx: m.index, near: EXP_CONTEXT.test(window), evidence: m[0].trim(), prio });
    }
  });
  if (cands.length === 0) {
    if (/\bfreshers?\b|\bentry[- ]level\b|\bnew grad/i.test(s)) return { min: 0, max: 1, evidence: 'fresher / entry level' };
    return null;
  }
  cands.sort((a, b) => Number(b.near) - Number(a.near) || a.idx - b.idx || a.prio - b.prio);
  const best = cands[0]!;
  return { min: best.min, max: best.max, evidence: best.evidence };
}
