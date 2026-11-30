// Plain-text profile entry: the form in Settings → Import your data keeps every field as a string, and these
// pure functions turn it into the profile object (validated by ProfileSchema) and back, so you never write JSON.

import type { Profile } from './schema';
import { validateProfile, type ValidationResult } from './validate';

export type YesNo = '' | 'yes' | 'no';

export interface AchievementForm {
  title: string;
  context: string;
  action: string;
  result: string;
  /** One per line or comma-separated: "+18% conversion, -35% response time" */
  metrics: string;
  /** Comma-separated: "ai, growth" */
  tags: string;
}

export interface ProfileForm {
  name: string;
  phone: string;
  email: string;
  city: string;
  state: string;
  country: string;
  currentCompany: string;
  currentRole: string;
  yearsOfExperience: string;
  currentCtcLpa: string;
  expectedCtcLpa: string;
  noticePeriodDays: string;
  gender: string;
  linkedinUrl: string;
  portfolioUrl: string;
  /** Comma or newline separated */
  sectors: string;
  /** One per line: "SQL - 3", "Figma, 1.5 years", "A/B testing: 2" */
  skills: string;
  /** One per line: "B.Tech, IIT Delhi, 2021" */
  education: string;
  willingToRelocate: YesNo;
  hybridOk: YesNo;
  remoteOk: YesNo;
  /** Comma or newline separated */
  preferredCities: string;
  achievements: AchievementForm[];
}

export const emptyAchievement = (): AchievementForm => ({ title: '', context: '', action: '', result: '', metrics: '', tags: '' });

export const emptyProfileForm = (): ProfileForm => ({
  name: '',
  phone: '',
  email: '',
  city: '',
  state: '',
  country: 'India',
  currentCompany: '',
  currentRole: '',
  yearsOfExperience: '',
  currentCtcLpa: '',
  expectedCtcLpa: '',
  noticePeriodDays: '',
  gender: '',
  linkedinUrl: '',
  portfolioUrl: '',
  sectors: '',
  skills: '',
  education: '',
  willingToRelocate: '',
  hybridOk: '',
  remoteOk: '',
  preferredCities: '',
  achievements: [emptyAchievement(), emptyAchievement(), emptyAchievement()],
});

// ---- Small parsers -----------------------------------------------------------------------------------------

/** "Fintech, B2B SaaS\nEdtech" → ["Fintech", "B2B SaaS", "Edtech"] */
export const splitList = (s: string) =>
  s
    .split(/[\n,;]/)
    .map((x) => x.trim())
    .filter(Boolean);

const splitLines = (s: string) =>
  s
    .split('\n')
    .map((x) => x.trim().replace(/^[-•*]\s+/, ''))
    .filter(Boolean);

/** "12", "12 LPA", "₹12.5 lakh", "2.5 years" → number; blank → null; junk → NaN (reported as an error). */
export function parseNumber(s: string): number | null {
  const t = s.trim().replace(/,/g, '');
  if (!t) return null;
  const m = /(\d+(?:\.\d+)?)/.exec(t);
  return m ? Number(m[1]) : Number.NaN;
}

/** Notice period: "30", "30 days", "2 months", "Immediate" → days. */
export function parseNoticeDays(s: string): number | null {
  const t = s.trim().toLowerCase();
  if (!t) return null;
  if (/\b(immediate|immediately|0)\b/.test(t) && !/\d*[1-9]/.test(t)) return 0;
  const n = parseNumber(t);
  if (n === null || Number.isNaN(n)) return n;
  if (/month/.test(t)) return Math.round(n * 30);
  if (/week/.test(t)) return Math.round(n * 7);
  return Math.round(n);
}

/** "SQL - 3", "Figma, 1.5 years", "A/B testing: 2", "Python (4 yrs)" → { name, years }. Lines without a number are reported. */
export function parseSkills(s: string): { skills: { name: string; years: number }[]; errors: string[] } {
  const skills: { name: string; years: number }[] = [];
  const errors: string[] = [];
  for (const line of splitLines(s)) {
    const m = /^(.*?)[\s,:\-–(]+(\d+(?:\.\d+)?)\s*(?:\+)?\s*(?:years?|yrs?|y)?\)?\s*$/i.exec(line);
    if (m && m[1]!.trim()) skills.push({ name: m[1]!.trim(), years: Number(m[2]) });
    else errors.push(`Skills: "${line}" needs years, e.g. "${line} - 2"`);
  }
  return { skills, errors };
}

/** "B.Tech, IIT Delhi, 2021" or "MBA | IIM Lucknow | 2024" → { degree, institution, year? }. */
export function parseEducation(s: string): { education: { degree: string; institution: string; year?: number }[]; errors: string[] } {
  const education: { degree: string; institution: string; year?: number }[] = [];
  const errors: string[] = [];
  for (const line of splitLines(s)) {
    // "|" wins when present, so a degree with a comma ("B.Tech, Computer Science | IIT Delhi | 2021") stays whole.
    const parts = line
      .split(line.includes('|') ? /\s*\|\s*/ : /\s*,\s*|\s+[-–]\s+/)
      .map((p) => p.trim())
      .filter(Boolean);
    const yearIdx = parts.findIndex((p) => /^(19|20)\d{2}$/.test(p));
    const year = yearIdx >= 0 ? Number(parts.splice(yearIdx, 1)[0]) : undefined;
    if (parts.length < 2) {
      errors.push(`Education: "${line}" should be "Degree, Institution, Year"`);
      continue;
    }
    education.push({ degree: parts[0]!, institution: parts.slice(1).join(', '), ...(year ? { year } : {}) });
  }
  return { education, errors };
}

const yesNo = (v: YesNo) => (v === 'yes' ? true : v === 'no' ? false : null);
const fromBool = (v: boolean | null | undefined): YesNo => (v === true ? 'yes' : v === false ? 'no' : '');
const opt = (s: string) => (s.trim() ? s.trim() : undefined);

const withScheme = (u: string) => {
  const t = u.trim();
  if (!t) return undefined;
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
};

// Friendlier names for schema paths in error messages.
const LABELS: Record<string, string> = {
  name: 'Full name',
  phone: 'Phone',
  email: 'Email',
  'location.city': 'City',
  currentCompany: 'Current company',
  currentRole: 'Current role',
  yearsOfExperience: 'Years of experience',
  currentCtcLpa: 'Current CTC',
  expectedCtcLpa: 'Expected CTC',
  noticePeriodDays: 'Notice period',
  linkedinUrl: 'LinkedIn URL',
  portfolioUrl: 'Portfolio URL',
  achievements: 'Achievements',
  gender: 'Gender',
  'relocation.willingToRelocate': 'Willing to relocate',
  'relocation.hybridOk': 'Okay with hybrid',
  'relocation.remoteOk': 'Okay with remote',
};

/** "currentCtcLpa is blank: …" → "Current CTC is blank: …" */
const friendlyWarning = (w: string) => w.replace(/^([A-Za-z.]+)(?= is )/, (p) => LABELS[p] ?? p);

function friendly(err: string): string {
  const m = /^([A-Za-z.]+)(\[(\d+)\])?(\.([A-Za-z]+))?: (.*)$/.exec(err);
  if (!m) return err;
  const [, path, , idx, , sub, rest] = m;
  if (path === 'achievements' && idx !== undefined) return `Achievement ${Number(idx) + 1}${sub ? ` → ${sub}` : ''}: ${rest}`;
  const label = LABELS[path!] ?? path;
  return `${label}: ${rest}`;
}

// ---- Form ⇄ profile ----------------------------------------------------------------------------------------

/** Form strings → validated profile. Empty achievement cards are ignored. */
export function profileFromForm(f: ProfileForm): ValidationResult<Profile> {
  const errors: string[] = [];
  const num = (label: string, s: string, required = false) => {
    const n = parseNumber(s);
    if (Number.isNaN(n)) errors.push(`${label}: "${s}" is not a number`);
    else if (n === null && required) errors.push(`${label}: is required`);
    return n === null || Number.isNaN(n) ? null : n;
  };
  const years = num('Years of experience', f.yearsOfExperience, true);
  const notice = parseNoticeDays(f.noticePeriodDays);
  if (Number.isNaN(notice)) errors.push(`Notice period: "${f.noticePeriodDays}" is not a number of days`);
  const skills = parseSkills(f.skills);
  const education = parseEducation(f.education);
  errors.push(...skills.errors, ...education.errors);

  const achievements = f.achievements
    .filter((a) => Object.values(a).some((v) => v.trim()))
    .map((a) => ({
      title: a.title.trim(),
      ...(a.context.trim() ? { context: a.context.trim() } : {}),
      action: a.action.trim(),
      result: a.result.trim(),
      metrics: splitLines(a.metrics).flatMap((l) => (l.includes(',') && !/\d,\d/.test(l) ? splitList(l) : [l])),
      tags: splitList(a.tags).map((t) => t.toLowerCase()),
    }));

  const data = {
    name: f.name.trim(),
    phone: f.phone.trim(),
    email: f.email.trim(),
    location: { city: f.city.trim(), ...(f.state.trim() ? { state: f.state.trim() } : {}), country: f.country.trim() || 'India' },
    currentCompany: f.currentCompany.trim(),
    currentRole: f.currentRole.trim(),
    yearsOfExperience: years ?? 0,
    currentCtcLpa: num('Current CTC', f.currentCtcLpa),
    expectedCtcLpa: num('Expected CTC', f.expectedCtcLpa),
    noticePeriodDays: Number.isNaN(notice) ? null : notice,
    gender: opt(f.gender) ?? null,
    ...(withScheme(f.linkedinUrl) ? { linkedinUrl: withScheme(f.linkedinUrl) } : {}),
    ...(withScheme(f.portfolioUrl) ? { portfolioUrl: withScheme(f.portfolioUrl) } : {}),
    sectors: splitList(f.sectors),
    skills: skills.skills,
    achievements,
    education: education.education,
    relocation: {
      willingToRelocate: yesNo(f.willingToRelocate),
      preferredCities: splitList(f.preferredCities),
      hybridOk: yesNo(f.hybridOk),
      remoteOk: yesNo(f.remoteOk),
    },
  };

  const v = validateProfile(data);
  if (!v.ok) return { ok: false, errors: [...errors, ...v.errors.map(friendly)] };
  if (errors.length) return { ok: false, errors };
  return { ...v, warnings: v.warnings.map(friendlyWarning) };
}

/** Stored profile → form strings, so the form opens with what you imported earlier. */
export function profileToForm(p: Profile): ProfileForm {
  const n = (v: number | null | undefined) => (v == null ? '' : String(v));
  const ach = p.achievements.map((a) => ({
    title: a.title,
    context: a.context ?? '',
    action: a.action,
    result: a.result,
    metrics: a.metrics.join('\n'),
    tags: a.tags.join(', '),
  }));
  while (ach.length < 3) ach.push(emptyAchievement());
  return {
    name: p.name,
    phone: p.phone,
    email: p.email,
    city: p.location.city,
    state: p.location.state ?? '',
    country: p.location.country,
    currentCompany: p.currentCompany,
    currentRole: p.currentRole,
    yearsOfExperience: n(p.yearsOfExperience),
    currentCtcLpa: n(p.currentCtcLpa),
    expectedCtcLpa: n(p.expectedCtcLpa),
    noticePeriodDays: n(p.noticePeriodDays),
    gender: p.gender ?? '',
    linkedinUrl: p.linkedinUrl ?? '',
    portfolioUrl: p.portfolioUrl ?? '',
    sectors: p.sectors.join(', '),
    skills: p.skills.map((s) => `${s.name} - ${s.years}`).join('\n'),
    education: p.education
      .map((e) => {
        const parts = [e.degree, e.institution, e.year].filter((x) => x != null);
        return parts.join(/,/.test(`${e.degree}${e.institution}`) ? ' | ' : ', ');
      })
      .join('\n'),
    willingToRelocate: fromBool(p.relocation.willingToRelocate),
    hybridOk: fromBool(p.relocation.hybridOk),
    remoteOk: fromBool(p.relocation.remoteOk),
    preferredCities: p.relocation.preferredCities.join(', '),
    achievements: ach,
  };
}

// ---- Paste a block of "Label: value" lines ---------------------------------------------------------------

type ScalarKey = Exclude<keyof ProfileForm, 'achievements' | 'willingToRelocate' | 'hybridOk' | 'remoteOk'>;

const KEYS: [RegExp, ScalarKey | 'willingToRelocate' | 'hybridOk' | 'remoteOk'][] = [
  [/^(full )?name$/, 'name'],
  [/^(phone|mobile|contact)( number| no)?$/, 'phone'],
  [/^e-?mail( address| id)?$/, 'email'],
  [/^(current )?city$|^location$/, 'city'],
  [/^state$/, 'state'],
  [/^country$/, 'country'],
  [/^(current )?(company|employer|organi[sz]ation)$/, 'currentCompany'],
  [/^(current )?(role|title|designation|position)$/, 'currentRole'],
  [/^(total )?(years of )?(work )?experience( years)?$|^yoe$/, 'yearsOfExperience'],
  [/^current (ctc|salary|package)/, 'currentCtcLpa'],
  [/^expected (ctc|salary|package)/, 'expectedCtcLpa'],
  [/^notice( period)?/, 'noticePeriodDays'],
  [/^gender$/, 'gender'],
  [/^linked ?in/, 'linkedinUrl'],
  [/^(portfolio|website|github|personal site)/, 'portfolioUrl'],
  [/^(sectors?|industr(y|ies)|domains?)$/, 'sectors'],
  [/^skills?( and tools)?$|^tools$/, 'skills'],
  [/^education$/, 'education'],
  [/^(preferred )?cities$|^preferred (cities|locations?)$/, 'preferredCities'],
  [/^(willing to )?relocat/, 'willingToRelocate'],
  [/^hybrid/, 'hybridOk'],
  [/^remote/, 'remoteOk'],
];

const ACH_KEYS: [RegExp, keyof AchievementForm][] = [
  [/^(achievement|project|story)( \d+)?$|^title$/, 'title'],
  [/^(context|situation|problem)$/, 'context'],
  [/^(action|what i did|task)$/, 'action'],
  [/^(result|outcome|impact)$/, 'result'],
  [/^metrics?$/, 'metrics'],
  [/^tags?$/, 'tags'],
];

/**
 * Fill the form from pasted text like:
 *   Name: Aarav Sharma
 *   Skills:
 *   SQL - 3
 *   Figma - 1
 *   Achievement: Checkout revamp
 *   Action: …
 *   Result: …
 * A label on its own line takes the indented/following lines until the next label. Returns the fields it set.
 */
export function fillFromText(text: string, base: ProfileForm): { form: ProfileForm; filled: string[] } {
  const form: ProfileForm = { ...base, achievements: [] };
  const filled = new Set<string>();
  let cur: { key: string; ach: boolean } | null = null;
  let ach: AchievementForm | null = null;

  const set = (key: string, isAch: boolean, value: string, append: boolean) => {
    if (isAch) {
      if (!ach) return;
      const k = key as keyof AchievementForm;
      ach[k] = append && ach[k] ? `${ach[k]}\n${value}` : value;
      return;
    }
    if (key === 'willingToRelocate' || key === 'hybridOk' || key === 'remoteOk') {
      const v = value.trim().toLowerCase();
      form[key] = /^(y|yes|true|ok|open)/.test(v) ? 'yes' : /^(n|no|false|not)/.test(v) ? 'no' : '';
    } else {
      const k = key as ScalarKey;
      form[k] = append && form[k] && filled.has(k) ? `${form[k]}\n${value}` : value;
    }
    filled.add(key);
  };

  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^([A-Za-z][A-Za-z /()-]{1,40}?)\s*[:=–]\s*(.*)$/.exec(line);
    const label = m ? m[1]!.toLowerCase().replace(/[()]/g, '').replace(/\s+/g, ' ').trim() : '';
    const achHit = m ? ACH_KEYS.find(([re]) => re.test(label)) : undefined;
    const hit = m && !achHit ? KEYS.find(([re]) => re.test(label)) : undefined;
    if (achHit) {
      if (achHit[1] === 'title' || !ach) {
        ach = emptyAchievement();
        form.achievements.push(ach);
        filled.add('achievements');
      }
      cur = { key: achHit[1], ach: true };
      if (m![2]!.trim()) set(achHit[1], true, m![2]!.trim(), false);
    } else if (hit) {
      ach = null;
      cur = { key: hit[1], ach: false };
      if (m![2]!.trim()) set(hit[1], false, m![2]!.trim(), false);
    } else if (cur) {
      set(cur.key, cur.ach, line.replace(/^[-•*]\s+/, ''), true);
    }
  }
  if (!form.achievements.length) form.achievements = base.achievements;
  while (form.achievements.length < 3) form.achievements.push(emptyAchievement());
  return { form, filled: [...filled] };
}
