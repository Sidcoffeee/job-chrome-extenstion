// Deterministic answers from the profile: label synonyms → profile fields, then option rules (buckets, yes/no).
// No model is involved here. A sensitive question whose profile value is null is answered "leave blank" and never
// reaches the LLM.

import { analyzeLocation, NCR_CITIES } from '../parsers/location';
import type { Profile } from '../profile/schema';
import { isPlaceholderOption, matchOption, normalizeQuestion, pickBucket, pickYesNo } from './options';
import type { FieldDescriptor } from './types';

/** Questions only ever answered from profile values (or left blank). Never sent to the LLM. */
const SENSITIVE =
  /\b(gender|sex|pronoun|ctc|salary|compensation|remuneration|pay ?package|stipend|notice period|relocat|disabilit|handicap|veteran|race|ethnic|caste|religio|marital|married|date of birth|dob|age|visa|sponsor|work authori[sz]ation|authori[sz]ed to work|citizenship|nationality|criminal|convict|aadhaa?r|pan card|pan number|passport|background check)\b/;

export function isSensitive(text: string) {
  return SENSITIVE.test(normalizeQuestion(text));
}

/** Result of the rule pass. `null` = no rule knows this question (the engine may try the bank / LLM). */
export type RuleResult =
  | { kind: 'value'; value: string | boolean | string[]; note: string }
  | { kind: 'blank'; note: string }
  | { kind: 'coverLetter' }
  | { kind: 'resume' }
  | null;

type Raw = { v: string | number | boolean; note: string; unit?: 'days' | 'years' | 'lpa'; list?: string[] } | { blank: string };

/** Words that mean a "name" field is about something or someone other than the applicant. */
const OTHER_ENTITY =
  /\b(college|colleges|university|universities|institut\w*|school|company|companies|employer|organi[sz]ation|org|father|mother|parent|parents|spouse|husband|wife|guardian|nominee|referr\w*|referee|reference|manager|supervisor|recruiter|hr|project|team|product|startup|course|degree|program|programme|bank|branch|account|business|brand|app|website|event|campus|club|emergency|contact person|current role|designation)\b/;

const GENERIC_EXPERIENCE = /^(work|working|professional|industry|total|overall|full ?time|corporate|post qualification|job)$/;

const splitName = (name: string) => {
  const parts = name.trim().split(/\s+/);
  return { first: parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0]!, last: parts.length > 1 ? parts.at(-1)! : '' };
};

/** Years for a skill named in a question ("SQL", "Mixpanel", "product management"). */
export function skillYears(profile: Profile, subject: string): { name: string; years: number } | undefined {
  const s = normalizeQuestion(subject).replace(/\b(tools?|platforms?|software|the|a|an)\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return undefined;
  const words = (x: string) => new Set(normalizeQuestion(x).split(' ').filter((w) => w.length > 1));
  for (const sk of profile.skills) {
    const n = normalizeQuestion(sk.name);
    if (n === s) return sk;
  }
  for (const sk of profile.skills) {
    const n = normalizeQuestion(sk.name);
    const sw = words(s);
    // "product analytics mixpanel" ⊇ "mixpanel"; "a b testing" = "a b testing"
    if ([...sw].every((w) => words(n).has(w)) || (n.length > 2 && new RegExp(`(^| )${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`).test(s))) return sk;
  }
  return undefined;
}

/** "how many years of experience do you have with sql" → "sql"; undefined when no subject is named. */
export function experienceSubject(l: string): string | undefined {
  const m =
    /experience(?: do you have| you have)?(?: working)? (?:with|in|using|on|of|doing|as an?)\s+(.+?)(?:\s+do you have)?$/.exec(l) ??
    /(?:years?|yrs) of (.+?) experience/.exec(l) ??
    /\b(?:used|using|worked (?:with|on|in)|work(?:ing)? with)\s+(.+?)\s+for\b/.exec(l);
  const subj = m?.[1]?.replace(/\b(currently|so far|overall|total)\b/g, '').trim();
  return subj || undefined;
}

function yearsFor(profile: Profile, l: string): Raw {
  const subject = experienceSubject(l);
  if (!subject || GENERIC_EXPERIENCE.test(subject)) return { v: profile.yearsOfExperience, note: 'Total experience (profile)', unit: 'years' };
  const sk = skillYears(profile, subject);
  if (sk) return { v: sk.years, note: `Skill "${sk.name}" (profile)`, unit: 'years' };
  return { blank: `No years for "${subject}" in your profile skills` };
}

const ctcUnit = (l: string) => (/\b(lpa|lakh|lakhs|lac|lacs)\b/.test(l) ? 'lpa' : /\b(inr|rupees?|rs|in numbers|absolute|₹)\b/.test(l) || l.includes('₹') ? 'inr' : 'unknown');

function money(lpa: number | null | undefined, what: string, l: string, field: FieldDescriptor): Raw {
  if (lpa == null) return { blank: `${what} is blank in your profile` };
  if (field.kind === 'select' || field.kind === 'radio') return { v: lpa, note: `${what} ${lpa} LPA (profile)`, unit: 'lpa' };
  const unit = ctcUnit(l);
  if (unit === 'lpa') return { v: field.kind === 'number' ? lpa : `${lpa} LPA`, note: `${what} (profile, lakhs per annum)` };
  if (unit === 'inr') return { v: Math.round(lpa * 100_000), note: `${what} ${lpa} LPA converted to rupees (profile)` };
  if (field.kind === 'number') return { blank: `Unit not stated. Your profile: ${what} ${lpa} LPA (= ₹${(lpa * 100_000).toLocaleString('en-IN')}). Enter it in the unit the form wants.` };
  return { v: `${lpa} LPA`, note: `${what} (profile)` };
}

function notice(days: number | null | undefined, l: string, field: FieldDescriptor): Raw {
  if (days == null) return { blank: 'Notice period is blank in your profile' };
  if (field.kind === 'select' || field.kind === 'radio') return { v: days, note: `Notice period ${days} days (profile)`, unit: 'days' };
  if (/\bmonths?\b/.test(l)) return { v: Math.round((days / 30) * 10) / 10, note: `Notice period ${days} days in months (profile)` };
  if (/\bweeks?\b/.test(l)) return { v: Math.round((days / 7) * 10) / 10, note: `Notice period ${days} days in weeks (profile)` };
  if (field.kind === 'number' || /\bdays?\b/.test(l)) return { v: days, note: 'Notice period in days (profile)' };
  return { v: days === 0 ? 'Immediate' : `${days} days`, note: 'Notice period (profile)' };
}

const bool = (b: boolean | null | undefined, what: string): Raw => (b == null ? { blank: `${what} is blank in your profile` } : { v: b, note: `${what} (profile)` });

/** "Are you currently based in Delhi NCR?" → compare with the profile city. */
function basedIn(profile: Profile, l: string): Raw | null {
  if (!/\b(based|located|living|live|reside|residing|currently in)\b/.test(l)) return null;
  const asked = analyzeLocation(l).tags.filter((t) => t !== 'India' && t !== 'Remote');
  if (!asked.length) return null;
  const mine = analyzeLocation(profile.location.city).tags.filter((t) => t !== 'India' && t !== 'Remote');
  const ncr = /\bncr\b/.test(l);
  const yes = mine.some((c) => asked.includes(c) || (ncr && NCR_CITIES.includes(c)));
  return { v: yes, note: `You live in ${profile.location.city} (profile)` };
}

/** Yes/no "Do you have 2+ years of experience in X?" */
const isQuestion = (label: string) => /\?\s*\*?\s*$/.test(label.trim());

function yearsAtLeast(profile: Profile, l: string, label: string): Raw | null {
  if (!/^(do|have|are|is|would|did)\b/.test(l) && !isQuestion(label)) return null;
  const m = /(?:at least|minimum(?: of)?|min|more than|over)?\s*(\d+(?:\.\d+)?)\s*\+?\s*(?:years?|yrs)/.exec(l);
  if (!m || !/\b(experience|used|using|worked|working)\b/.test(l)) return null;
  const need = Number(m[1]);
  const strict = /more than|over/.test(m[0]);
  const y = yearsFor(profile, l);
  if ('blank' in y) return y;
  const have = Number(y.v);
  return { v: strict ? have > need : have >= need, note: `${have} years vs ${need}${strict ? '+' : ''} asked (${y.note})` };
}

/** Find the deterministic answer for a field, before formatting for its kind. */
function rawAnswer(field: FieldDescriptor, profile: Profile): Raw | 'coverLetter' | 'resume' | null {
  const l = normalizeQuestion(field.label);
  const p = profile;
  const { first, last } = splitName(p.name);

  if (field.hint === 'recordEmail') return { v: true, note: 'Records your signed-in Google account email; check it is the address you apply with' };

  if (field.kind === 'file') return /cover/.test(l) ? null : /resume|cv|curriculum|attach|upload/.test(l) || !l ? 'resume' : null;
  if (/\bcover(ing)? letter\b/.test(l)) return 'coverLetter';

  if (/\b(e ?mail|email address)\b/.test(l) && !/\b(alternate|secondary|referr|manager)\b/.test(l)) return { v: p.email, note: 'Email (profile)' };
  if (/\b(phone|mobile|contact number|whatsapp|cell)\b/.test(l) && !/\b(alternate|code)\b/.test(l)) return { v: p.phone, note: 'Phone (profile)' };
  // Your name only when the label is about you, never "college name", "father's name", "referrer name"…
  const isMyName = !OTHER_ENTITY.test(l);
  if (isMyName && /\b(first name|given name|forename)\b/.test(l)) return { v: first, note: 'First name (profile)' };
  if (isMyName && /\b(last name|surname|family name)\b/.test(l)) return last ? { v: last, note: 'Last name (profile)' } : { blank: 'Your profile name has a single word' };
  if (isMyName && /\b(middle name)\b/.test(l)) return { blank: 'Middle name is not in your profile' };
  if (isMyName && (/^(your )?(full |legal |complete )?name( in full)?$/.test(l) || /^(candidate|applicant|candidate s|applicant s) (full )?name$/.test(l) || /^name of (the )?(candidate|applicant)$/.test(l) || /^(your )?full (legal )?name\b/.test(l)))
    return { v: p.name, note: 'Name (profile)' };
  if (/\bname\b/.test(l) && !isMyName && !/\b(college|university|institut\w*|school|company|employer|organi[sz]ation)\b/.test(l)) return { blank: 'Not your name, and not in your profile' };
  if (/linked ?in/.test(l)) return p.linkedinUrl ? { v: p.linkedinUrl, note: 'LinkedIn URL (profile)' } : { blank: 'No LinkedIn URL in your profile' };
  if (/\b(portfolio|personal (website|site)|website|blog)\b/.test(l)) return p.portfolioUrl ? { v: p.portfolioUrl, note: 'Portfolio URL (profile)' } : { blank: 'No portfolio URL in your profile' };
  if (/\b(github|twitter|x com)\b/.test(l)) return { blank: 'Not in your profile' };

  // Sensitive fields (profile value or blank).
  if (/\b(expected|desired|expectation)\b.*\b(ctc|salary|compensation|pay)\b|\bsalary expectations?\b/.test(l)) return money(p.expectedCtcLpa, 'Expected CTC', l, field);
  if (/\b(ctc|salary|compensation)\b/.test(l) && !/expected/.test(l)) return money(p.currentCtcLpa, 'Current CTC', l, field);
  if (/\b(notice period|how soon can you (join|start)|joining time|when can you (join|start)|serving notice)\b/.test(l)) return notice(p.noticePeriodDays, l, field);
  if (/\b(gender|sex)\b/.test(l)) return p.gender ? { v: p.gender, note: 'Gender (profile)' } : { blank: 'Gender is blank in your profile' };
  if (/\brelocat/.test(l)) return bool(p.relocation.willingToRelocate, 'Willing to relocate');
  if (/\bhybrid\b/.test(l)) return bool(p.relocation.hybridOk, 'OK with hybrid');
  if (/\bremote\b/.test(l) && (/^(are|would|do|is|can)\b|\b(ok|okay|comfortable|open)\b/.test(l) || isQuestion(field.label))) return bool(p.relocation.remoteOk, 'OK with remote');
  if (/\b(work(ing)? from|wfo|on ?site|in office|office|days a week|commut\w*)\b/.test(l)) return { blank: 'Working from office / commuting is not in your profile: answer it yourself' };

  if (/\b(sectors?|industr(y|ies)|domains?)\b/.test(l) && !/\b(why|describe|explain|tell|years?)\b/.test(l))
    return p.sectors.length ? { v: p.sectors.join(', '), list: p.sectors, note: 'Sectors (profile)' } : { blank: 'No sectors in your profile' };

  const based = basedIn(p, l);
  if (based) return based;
  const atLeast = yearsAtLeast(p, l, field.label);
  if (atLeast) return atLeast;

  if (/\b(current|present|latest|most recent)\b.*\b(company|employer|organi[sz]ation|org)\b|^(company|company name|employer|organi[sz]ation|org)$/.test(l))
    return { v: p.currentCompany, note: 'Current company (profile)' };
  if (/\b(current|present|latest)\b.*\b(role|title|designation|position)\b|^(designation|job title|current title|title)$/.test(l)) return { v: p.currentRole, note: 'Current role (profile)' };
  if (/\b(years?|yrs)\b.*\bexperience\b|\bexperience\b.*\b(years?|yrs)\b|^(total |overall |work )?experience$/.test(l) && !/\b(describe|tell|explain|share)\b/.test(l)) return yearsFor(p, l);

  if (/\b(current (city|location)|city of residence|current residence|where are you (currently )?(based|located)|location city)\b|^(city|location|current location|city town)$/.test(l))
    return { v: p.location.city, note: 'City (profile)' };
  if (/^(state|state province|province|state of residence)$/.test(l)) return p.location.state ? { v: p.location.state, note: 'State (profile)' } : { blank: 'State is not in your profile' };
  if (/^(country|country of residence|current country)$/.test(l)) return { v: p.location.country, note: 'Country (profile)' };

  const edu = p.education[0];
  if (/\b(highest )?(degree|qualification|education)\b/.test(l) && !/\b(year|university|college|institut|school|describe)\b/.test(l))
    return edu ? { v: edu.degree, note: 'Degree (profile)' } : { blank: 'No education in your profile' };
  if (/\b(university|college|institut\w*|school)\b/.test(l) && !/\b(year|degree)\b/.test(l)) return edu ? { v: edu.institution, note: 'Institution (profile)' } : { blank: 'No education in your profile' };
  if (/\b(graduation year|year of (graduation|passing)|passing year|batch|graduat\w* in)\b/.test(l))
    return edu?.year ? { v: String(edu.year), note: 'Graduation year (profile)' } : { blank: 'Graduation year is not in your profile' };

  return null;
}

/** Turn a profile value into what this field accepts (option text, number string, boolean). */
export function formatFor(field: FieldDescriptor, raw: Exclude<Raw, { blank: string }>): RuleResult {
  const opts = (field.options ?? []).filter((o) => !isPlaceholderOption(o));
  const fail = (why: string): RuleResult => ({ kind: 'blank', note: why });
  const { v, note, unit } = raw;

  // A list (sectors): every matching option for multi-select, the first match for single choice, joined for text.
  if (raw.list && field.kind !== 'text' && field.kind !== 'textarea') {
    const picks = [...new Set(raw.list.map((x) => matchOption(opts, x)).filter((x): x is string => !!x))];
    if (!picks.length) return fail(`No option matches ${raw.list.join(', ')} (${note})`);
    return { kind: 'value', value: field.kind === 'checkboxGroup' ? picks : picks[0]!, note };
  }

  if (field.kind === 'checkbox') return typeof v === 'boolean' ? { kind: 'value', value: v, note } : fail(`Not a yes/no answer: ${String(v)}`);
  if (field.kind === 'select' || field.kind === 'radio' || field.kind === 'checkboxGroup' || field.kind === 'combobox') {
    let pick: string | undefined;
    if (field.kind === 'combobox' && opts.length === 0) {
      // Options are not readable: suggest the value, the user picks it.
      return { kind: 'blank', note: `Pick "${typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v)}" (${note})` };
    }
    if (typeof v === 'boolean') pick = pickYesNo(opts, v);
    else if (typeof v === 'number' && unit) pick = pickBucket(opts, v, unit);
    else pick = matchOption(opts, String(v));
    if (!pick) return fail(`No option matches "${typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v)}${unit === 'lpa' ? ' LPA' : unit === 'days' ? ' days' : ''}" (${note})`);
    return { kind: 'value', value: field.kind === 'checkboxGroup' ? [pick] : pick, note };
  }
  if (typeof v === 'boolean') return { kind: 'value', value: v ? 'Yes' : 'No', note };
  if (typeof v === 'number') {
    const n = field.integer ? Math.floor(v) : v;
    return { kind: 'value', value: String(n), note: field.integer && n !== v ? `${note}, rounded down to a whole number` : note };
  }
  if (field.kind === 'number' && !/^-?\d+(\.\d+)?$/.test(v)) return fail(`Field wants a number; profile value is "${v}"`);
  if (field.maxLength && v.length > field.maxLength) return fail(`Profile value is longer than the field allows (${field.maxLength})`);
  return { kind: 'value', value: v, note };
}

export function ruleAnswer(field: FieldDescriptor, profile: Profile): RuleResult {
  let raw = rawAnswer(field, profile);
  // Well-known input names (Lever "org", Greenhouse "first_name") help when the visible label is unusual.
  if (raw === null && field.hint && field.hint !== 'recordEmail') raw = rawAnswer({ ...field, label: field.hint.replace(/^urls\[(.+)\]$/i, '$1').replace(/^org$/i, 'current company') }, profile);
  if (raw === null) return isSensitive(`${field.label} ${field.description ?? ''}`) ? { kind: 'blank', note: 'Sensitive question: fill it yourself' } : null;
  if (raw === 'coverLetter') return { kind: 'coverLetter' };
  if (raw === 'resume') return { kind: 'resume' };
  if ('blank' in raw) return { kind: 'blank', note: raw.blank };
  return formatFor(field, raw);
}
