// Text normalisation and matching a value to a field's option list. Pure functions.

/** "Current CTC (in LPA) *" → "current ctc in lpa". Used as the answer-bank key. */
export function normalizeQuestion(label: string): string {
  return label
    .toLowerCase()
    .replace(/\(optional\)|\brequired\b/g, ' ')
    .replace(/[*:?!.,;'"“”‘’()[\]{}]/g, ' ')
    .replace(/[\s_-]+/g, ' ')
    .trim();
}

// ---- Fuzzy question matching (reworded questions → your saved answer) ------------------------------------

const STOP = new Set(
  'a an the and or but of to in on at for with from by as is are was were be been being do does did done you your yours we our us i me my it its this that these those which what who whom whose when where how why can could would should will shall may might must have has had any some one please briefly kindly us there here so if than then into about over such per each other more most very just also e g eg etc many much long often'.split(' '),
);
// Words every application question uses: they count, but half as much, and never make a match on their own.
const GENERIC = new Set('work job role experience example share describe tell explain give time specific situation detail details thing things way answer question like approach year month week day number total level'.split(' '));
// Phrase → canonical token, applied before tokenising.
const PHRASES: [RegExp, string][] = [
  [/\bartificial intelligence\b|\bgen ?ai\b|\bgenerative ai\b|\bllms?\b|\bchat ?gpt\b|\bai\b/g, ' ai '],
  [/\bday to day\b|\bdaily\b|\beveryday\b|\bday by day\b|\broutine\b/g, ' daily '],
  [/\bproduct manag\w*|\bpm\b/g, ' product '],
  [/\bstudies\b|\bstudy\w*|\bacademic\w*|\bcollege\b|\buniversity\b|\bcoursework\b/g, ' study '],
  [/\bcv\b|\bcurriculum vitae\b/g, ' resume '],
  [/\bfavou?rite\b|\blove\b|\blike most\b/g, ' favorite '],
  [/\bstrengths?\b/g, ' strength '],
  [/\bweakness(es)?\b/g, ' weakness '],
  [/\bchallenges?\b|\bchallenging\b|\bdifficult\w*\b|\btough\b|\bhard\b/g, ' challenge '],
  [/\bproud\w*\b|\baccomplish\w*\b|\bachiev\w*\b/g, ' achievement '],
  [/\bfail\w*\b|\bmistakes?\b/g, ' failure '],
  [/\bimprov\w*\b|\bbetter\b|\benhanc\w*\b/g, ' improve '],
  [/\bprioriti\w*\b|\bpriorit\w*\b/g, ' prioritize '],
  [/\bstakeholders?\b/g, ' stakeholder '],
];

function stem(w: string): string {
  if (w.length < 3) return w;
  let s = w;
  if (s.endsWith('ies') && s.length > 4) s = `${s.slice(0, -3)}y`;
  else if (s.endsWith('ing') && s.length > 4) s = s.slice(0, -3);
  else if (s.endsWith('ed') && s.length > 3) s = s.slice(0, -2);
  else if (/(ss|x|ch|sh)es$/.test(s)) s = s.slice(0, -2);
  else if (s.endsWith('s') && !s.endsWith('ss') && s.length > 3) s = s.slice(0, -1);
  if (s.endsWith('e') && s.length > 2) s = s.slice(0, -1);
  return s;
}

/** Content words of a question, with synonyms folded and light stemming ("tools" = "tool", "using" = "use"). */
export function questionTokens(q: string): string[] {
  let s = ` ${normalizeQuestion(q).replace(/[/&+]/g, ' ')} `;
  for (const [re, to] of PHRASES) s = s.replace(re, to);
  const out = new Set<string>();
  for (const w of s.split(/\s+/)) {
    if (!w || STOP.has(w) || /^\d+$/.test(w)) continue;
    out.add(stem(w));
  }
  return [...out];
}

const weight = (t: string) => (GENERIC.has(t) || [...GENERIC].some((g) => stem(g) === t) ? 0.5 : 1);
const isGeneric = (t: string) => weight(t) < 1;

/** Weighted Dice overlap of two questions' content words (0..1) and how many specific (non-generic) words they share. */
export function questionSimilarity(a: string, b: string): { score: number; sharedSpecific: number } {
  const ta = questionTokens(a);
  const tb = new Set(questionTokens(b));
  const wa = ta.reduce((s, t) => s + weight(t), 0);
  const wb = [...tb].reduce((s, t) => s + weight(t), 0);
  if (!wa || !wb) return { score: 0, sharedSpecific: 0 };
  let shared = 0;
  let sharedSpecific = 0;
  for (const t of ta)
    if (tb.has(t)) {
      shared += weight(t);
      if (!isGeneric(t)) sharedSpecific++;
    }
  return { score: (2 * shared) / (wa + wb), sharedSpecific };
}

/**
 * The saved question closest to `question`, if close enough to be the same question reworded:
 * weighted overlap ≥ 0.5 and at least 2 specific words in common ("AI", "tool"), so "years of Python" never
 * matches "years of Java".
 */
export function findSimilarQuestion<T extends { question: string }>(question: string, saved: T[], minScore = 0.5): { item: T; score: number } | undefined {
  let best: { item: T; score: number } | undefined;
  for (const item of saved) {
    const { score, sharedSpecific } = questionSimilarity(question, item.question);
    if (score >= minScore && sharedSpecific >= 2 && (!best || score > best.score)) best = { item, score };
  }
  return best;
}

const norm = (s: string) =>normalizeQuestion(s).replace(/\s+/g, ' ');

const YES = /^(yes|y|true|i do|i am|i will|i can|sure|absolutely|yes i am|yes i do|yes i can|yes i will)\b/;
const NO = /^(no|n|false|i don t|i do not|i am not|i won t|not)\b/;

export function isYesOption(o: string) {
  return YES.test(norm(o));
}
export function isNoOption(o: string) {
  return NO.test(norm(o));
}

/** Option for a yes/no answer, or undefined if the options are not a yes/no pair. */
export function pickYesNo(options: string[], yes: boolean): string | undefined {
  return options.find((o) => (yes ? isYesOption(o) : isNoOption(o)));
}

/**
 * Numeric range written in an option: "1-3 years" → [1,3], "Less than 1 year" → [0,1), "5+ years" → [5,∞),
 * "Immediate" → [0,0], "15 days or less" → [0,15], "2 months" → [2,2]. Units are returned so callers can convert.
 */
export function parseBucket(option: string): { min: number; max: number; maxExclusive?: boolean; unit?: 'days' | 'weeks' | 'months' | 'years' | 'lpa' } | null {
  const s = option.toLowerCase().replace(/,/g, '');
  const unit = /\bday/.test(s) ? 'days' : /\bweek/.test(s) ? 'weeks' : /\bmonth/.test(s) ? 'months' : /\b(year|yr)/.test(s) ? 'years' : /\b(lpa|lakh|lac)/.test(s) ? 'lpa' : undefined;
  if (/\b(immediate|immediately|serving notice|already serving)\b/.test(s) && !/\d/.test(s)) return { min: 0, max: 0, unit: 'days' };
  if (/\b(no|zero|fresher|none)\b/.test(s) && !/\d/.test(s)) return { min: 0, max: 0, unit };
  const nums = [...s.matchAll(/(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
  if (nums.length === 0) return null;
  const [a, b] = nums;
  if (nums.length >= 2 && /\d\s*(-|–|to)\s*\d/.test(s)) return { min: a!, max: b!, unit };
  if (/(less than|under|below|upto|up to|<|or less|or fewer|within|max)/.test(s)) return { min: 0, max: a!, maxExclusive: /(less than|under|below|<)/.test(s), unit };
  if (/(\+|more than|over|above|at least|or more|>|plus)/.test(s)) return { min: a!, max: Number.POSITIVE_INFINITY, unit };
  return { min: a!, max: a!, unit };
}

/** The option whose range contains `n` (n in the unit the caller asks for; options in other units are converted). */
export function pickBucket(options: string[], n: number, unit: 'days' | 'years' | 'lpa'): string | undefined {
  const toUnit = (v: number, from: string | undefined) => {
    if (!from || from === unit) return v;
    if (unit === 'days') return from === 'weeks' ? v * 7 : from === 'months' ? v * 30 : from === 'years' ? v * 365 : v;
    if (unit === 'years') return from === 'months' ? v / 12 : v;
    return v;
  };
  let best: { o: string; width: number } | undefined;
  for (const o of options) {
    const b = parseBucket(o);
    if (!b) continue;
    if (b.unit === 'lpa' && unit !== 'lpa') continue;
    const min = toUnit(b.min, b.unit);
    const max = toUnit(b.max, b.unit);
    const inside = n >= min && (b.maxExclusive ? n < max : n <= max);
    // Point options like "1 month" mean "about": accept within ±20% of a point (30 days vs "1 month").
    const point = min === max && Math.abs(n - min) <= Math.max(1, min * 0.2);
    if (inside || point) {
      const width = max - min;
      if (!best || width < best.width) best = { o, width };
    }
  }
  return best?.o;
}

/** Exact (normalised) match first, then a unique option containing the value, or contained in it. */
export function matchOption(options: string[], value: string): string | undefined {
  const v = norm(value);
  if (!v) return undefined;
  const exact = options.find((o) => norm(o) === v);
  if (exact) return exact;
  const contains = options.filter((o) => {
    const n = norm(o);
    return n.length > 0 && (n.includes(v) || v.includes(n));
  });
  return contains.length === 1 ? contains[0] : undefined;
}

/** Placeholder entries in dropdowns ("Select…", "--", "Choose an option"). */
export function isPlaceholderOption(o: string) {
  return /^(|-+|select.*|choose.*|please select.*|none selected|pick one)$/i.test(o.trim());
}
