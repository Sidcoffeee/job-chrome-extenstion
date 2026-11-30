import type { ApplyMethod } from '../db/types';
import type { Criteria } from '../lib/settings';
import { parseExperience } from './experience';
import { analyzeLocation } from './location';
import { EMAIL_RE, URL_RE } from './text';
import { findRoleInText, matchTitle } from './title';

// Regex pass over free-form hiring posts (LinkedIn, Reddit, Google snippets). Pure and fast; the local LLM
// (classifyPost) only runs on posts this pass does not throw away.

export interface CapturedPost {
  source: 'linkedin-post' | 'reddit' | 'google';
  url: string;
  text: string;
  author?: string;
  authorHeadline?: string;
  postedAt?: number;
  /** For search results / job pages: the page title. */
  title?: string;
}

export type RegexVerdict = 'hiring' | 'unclear' | 'noise';

export interface ParsedPost {
  verdict: RegexVerdict;
  /** Why the post was discarded, or what is missing. */
  reason: string;
  title?: string;
  company?: string;
  location?: string;
  expMin: number | null;
  expMax: number | null;
  emails: string[];
  urls: string[];
  applyEmail?: string;
  applyUrl?: string;
  applyMethod: ApplyMethod;
  signals: string[];
}

const HIRING_SIGNALS: [RegExp, string][] = [
  [/\bwe('| a)?re hiring\b|\bwe are hiring\b|#hiring\b|\bnow hiring\b|\bis hiring\b|\bhiring (for|at|an?|@)\b/i, 'hiring'],
  [/\b(job )?openings?\b|\bopen (position|role)s?\b|\bvacanc(y|ies)\b|\bopportunity at\b/i, 'opening'],
  [/\bapply (here|now|at|via|through|using|on)\b|\bapplication link\b|\bapply:/i, 'apply'],
  [/\b(share|send|drop|mail|email) (your |me your |us your )?(resume|cv|profile)s?\b/i, 'send resume'],
  [/\binterested (candidates|folks|applicants)\b/i, 'interested candidates'],
];

const JOB_SEEKER = /#?open\s?to\s?work\b|\b(i('| a)?m|i am) (actively )?(looking|searching) for\b|\bactively looking\b|\bseeking (a |an )?(new )?(role|opportunit|job|position)|\bplease refer me\b|\blooking for (a )?referral\b|\bneed (a )?referral\b|\bhire me\b/i;
const ENGAGEMENT = /whatsapp (group|channel|community)|chat\.whatsapp\.com|t\.me\/|telegram (group|channel)|\blike (and|&|\+) share\b|\bcomment ["'“]?(interested|yes|me|done)\b|\bfollow (me|us|our page) for\b|\brepost (this|for)\b|\d{3,}\+? (pm |product )?jobs\b/i;
const CONSUMER_EMAIL = /@(gmail|yahoo|outlook|hotmail|rediffmail|icloud|proton(mail)?)\./i;
const SHORT_OR_FORM = /lnkd\.in|forms\.gle|docs\.google\.com\/forms|typeform\.com|tally\.so|jotform/i;
const ATS_URL = /greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|smartrecruiters\.com|myworkdayjobs\.com|linkedin\.com\/jobs\/view/i;
const NOT_APPLY_URL = /linkedin\.com\/(in|feed|posts|company)\/|chat\.whatsapp|t\.me\/|instagram\.com|youtube\.com|twitter\.com|x\.com\//i;

const clean = (s: string | undefined) =>
  s
    ?.replace(/[*_~`#]+/g, ' ')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}\u{FE0F}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s:|,.–-]+|[\s:|,.!–-]+$/g, '')
    .trim() || undefined;

/** "Label: value" lines, e.g. "Location: Noida". */
function labelled(text: string, labels: string[]): string | undefined {
  const re = new RegExp(`(?:^|\\n)\\s*[^\\w\\n]{0,4}\\s*(?:${labels.join('|')})\\s*[:\\-–]\\s*([^\\n|]{2,80})`, 'i');
  return clean(re.exec(text)?.[1]);
}

const COMPANY_PATTERNS = [
  /\bhiring (?:at|@)\s+([A-Z][\w&.'’-]*(?:\s+[A-Z][\w&.'’-]*){0,3})/,
  /\b(?:join|joining)\s+(?:us at\s+|the team at\s+)?([A-Z][\w&.'’-]*(?:\s+[A-Z][\w&.'’-]*){0,2})\s+as\b/,
  /^([A-Z][\w&.'’-]*(?:\s+[A-Z][\w&.'’-]*){0,2}) is hiring\b/m,
  /\b(?:my|our) team at\s+([A-Z][\w&.'’-]*(?:\s+[A-Z][\w&.'’-]*){0,2})/,
];
const HEADLINE_COMPANY = /\b(?:at|@)\s+([A-Z][\w&.'’-]*(?:\s+[A-Z][\w&.'’-]*){0,3})|,\s*([A-Z][\w&.'’-]*(?:\s+[A-Z][\w&.'’-]*){0,3})\s*$/;
const GENERIC_WORDS = /^(the|a|an|our|my|us|we|team|company|hiring|india|product|linkedin)$/i;

export function companyFromEmail(email: string): string | undefined {
  if (CONSUMER_EMAIL.test(email)) return undefined;
  const domain = email.split('@')[1]?.split('.')[0];
  return domain && domain.length > 1 ? domain.charAt(0).toUpperCase() + domain.slice(1) : undefined;
}

function findCompany(text: string, headline: string | undefined, email: string | undefined): string | undefined {
  const fromLabel = labelled(text, ['company', 'organi[sz]ation', 'employer']);
  if (fromLabel) return fromLabel;
  for (const re of COMPANY_PATTERNS) {
    const m = re.exec(text)?.[1];
    if (m && !GENERIC_WORDS.test(m)) return clean(m);
  }
  if (headline && /\b(hiring|talent|recruit|hr\b|people|founder|head|lead|manager|director|vp)/i.test(headline)) {
    const m = HEADLINE_COMPANY.exec(headline);
    const name = clean(m?.[1] ?? m?.[2]);
    if (name && !GENERIC_WORDS.test(name)) return name.replace(/\s*\|.*$/, '');
  }
  return email ? companyFromEmail(email) : undefined;
}

function findLocation(text: string): string | undefined {
  const fromLabel = labelled(text, ['location', 'locations', 'job location', 'based (?:in|out of)', 'office']);
  if (fromLabel && analyzeLocation(fromLabel).tags.length) return fromLabel;
  // "📍 Gurugram (Hybrid) | 2-5 years" style: take the line with a recognised city.
  for (const line of text.split('\n')) {
    const tags = analyzeLocation(line).tags.filter((t) => t !== 'India');
    if (!tags.length) continue;
    const seg = line.split(/\s*[|•;]\s*|(?<=[.!?])\s+/).find((s) => analyzeLocation(s).tags.some((t) => t !== 'India')) ?? line;
    const short = clean(seg.replace(/\b\d{1,2}\s*[-–to]+\s*\d{1,2}\s*(?:years?|yrs?)\b.*$/i, ''));
    if (short && short.length <= 40) return short;
    // Long sentence: keep just the place names (+ work mode).
    const mode = /\b(hybrid|remote|on-?site|wfo)\b/i.exec(line)?.[1];
    return `${tags.join(', ')}${mode ? ` (${mode})` : ''}`;
  }
  return fromLabel;
}

function findTitle(text: string, criteria: Pick<Criteria, 'titles' | 'lowPriorityTitles'>): string | undefined {
  const fromLabel = labelled(text, ['role', 'title', 'position', 'designation', 'job title', 'opening']);
  if (fromLabel && matchTitle(fromLabel, criteria).tier !== 'none') return fromLabel;
  return findRoleInText(text, criteria);
}

export function parsePost(post: CapturedPost, criteria: Pick<Criteria, 'titles' | 'lowPriorityTitles'>): ParsedPost {
  const text = `${post.title ? `${post.title}\n` : ''}${post.text}`;
  const emails = [...new Set(text.match(EMAIL_RE) ?? [])].filter((e) => !/\.(png|jpe?g|gif|webp)$/i.test(e));
  const urls = [...new Set(text.match(URL_RE) ?? [])];
  const applyUrl = urls.find((u) => SHORT_OR_FORM.test(u) || ATS_URL.test(u)) ?? urls.find((u) => !NOT_APPLY_URL.test(u));
  const applyEmail = emails.find((e) => !CONSUMER_EMAIL.test(e)) ?? emails[0];
  const exp = parseExperience(text);
  const signals = HIRING_SIGNALS.filter(([re]) => re.test(text)).map(([, s]) => s);
  if (applyEmail) signals.push('email');
  if (applyUrl && (SHORT_OR_FORM.test(applyUrl) || ATS_URL.test(applyUrl))) signals.push('apply link');
  if (post.url && ATS_URL.test(post.url)) signals.push('job page');

  const title = findTitle(text, criteria);
  const base: ParsedPost = {
    verdict: 'unclear',
    reason: '',
    title,
    company: findCompany(text, post.authorHeadline, applyEmail),
    location: findLocation(text),
    expMin: exp?.min ?? null,
    expMax: exp?.max ?? null,
    emails,
    urls,
    applyEmail,
    applyUrl,
    applyMethod: applyUrl && SHORT_OR_FORM.test(applyUrl) ? 'form_link' : applyUrl && ATS_URL.test(applyUrl) ? 'ats' : applyEmail ? 'email' : 'other',
    signals,
  };

  const strongHiring = signals.some((s) => s === 'hiring' || s === 'send resume' || s === 'email' || s === 'apply link' || s === 'job page');
  if (JOB_SEEKER.test(text) && !/\bwe('| a)?re hiring\b|\bwe are hiring\b/i.test(text)) return { ...base, verdict: 'noise', reason: 'job-seeker post (open to work / asking for referrals)' };
  if (ENGAGEMENT.test(text) && !applyEmail && !(applyUrl && SHORT_OR_FORM.test(applyUrl) && !/whatsapp/i.test(applyUrl)) && exp == null) {
    return { ...base, verdict: 'noise', reason: 'engagement bait (share / like / join a group) with no role details' };
  }
  if (!title) return { ...base, verdict: 'noise', reason: 'no target role mentioned' };
  if (signals.length === 0) return { ...base, verdict: 'noise', reason: 'no hiring signal (looks like a discussion post)' };
  if (strongHiring && (applyEmail || applyUrl || exp || base.location || signals.includes('job page'))) return { ...base, verdict: 'hiring', reason: `hiring signals: ${signals.join(', ')}` };
  return { ...base, verdict: 'unclear', reason: `weak signals only (${signals.join(', ')})` };
}
