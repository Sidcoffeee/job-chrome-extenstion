// Email assistant (text only): fills email-template.md for a job. {{why_fit}} comes from the local LLM
// (profile facts only, number-grounded, one retry) or, without an LLM, from your best-matching achievement.

import type { Job } from '../db/types';
import { FORM_SYSTEM, profileFacts, TEXT_ANSWER_JSON_SCHEMA, TextAnswerSchema, textPrompt } from '../llm/formPrompts';
import { generateJson, LLMUnavailableError, type LLMProvider } from '../llm/types';
import type { Profile } from '../profile/schema';
import { ungroundedNumbers, wordCount } from './engine';

export const DEFAULT_EMAIL_TEMPLATE = `Hi {{recruiter_name}},

I came across the {{role}} opening at {{company}} ({{location}}) and would like to be considered.

{{why_fit}}

I have attached my resume. I would be glad to talk whenever suits you.

Thanks,
{{my_name}}`;

export function fillTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (m, k: string) => values[k] ?? m);
}

/** Achievement whose words overlap the job text most. */
function bestAchievement(profile: Profile, jobText: string) {
  const words = new Set(jobText.toLowerCase().match(/[a-z]{4,}/g) ?? []);
  const score = (a: Profile['achievements'][number]) => [a.title, a.action, a.result, ...a.tags].join(' ').toLowerCase().match(/[a-z]{4,}/g)?.filter((w) => words.has(w)).length ?? 0;
  return [...profile.achievements].sort((a, b) => score(b) - score(a))[0]!;
}

export function whyFitFallback(profile: Profile, job: Pick<Job, 'title' | 'description' | 'rawText'>): string {
  const a = bestAchievement(profile, `${job.title} ${job.description ?? job.rawText ?? ''}`);
  const sectors = profile.sectors.length ? ` in ${profile.sectors.slice(0, 2).join(' and ')}` : '';
  return `I am a ${profile.currentRole} at ${profile.currentCompany} with ${profile.yearsOfExperience} years of experience${sectors}. Most relevant: ${a.title}. ${a.action} ${a.result}`.replace(/\s+/g, ' ').trim();
}

export interface EmailDraft {
  subject: string;
  body: string;
  /** How {{why_fit}} was written. */
  whyFitSource: 'llm' | 'rules';
  note?: string;
}

export async function draftEmail(p: { profile: Profile; job: Job; template?: string; recruiterName?: string; llm: LLMProvider }): Promise<EmailDraft> {
  const { profile, job, llm } = p;
  const jobCtx = { title: job.title, company: job.company, description: job.description ?? job.rawText };
  let whyFit: string | undefined;
  let note: string | undefined;
  let feedback: string | undefined;
  try {
    for (let i = 0; i < 2 && !whyFit; i++) {
      const r = await generateJson(
        llm,
        textPrompt({ facts: profileFacts(profile), job: jobCtx, question: 'In 2-3 sentences for a recruiter email, why am I a good fit for this role? Mention one achievement with its metric.', maxWords: 70, minWords: 35, feedback }),
        TextAnswerSchema,
        TEXT_ANSWER_JSON_SCHEMA,
        { system: FORM_SYSTEM },
      );
      const t = r.value?.answer?.trim();
      if (!t) break;
      const bad = ungroundedNumbers(t, `${profileFacts(profile)}\n${jobCtx.description ?? ''}`);
      if (wordCount(t) > 85) feedback = `it had ${wordCount(t)} words; the limit is 70`;
      else if (bad.length) feedback = `it used numbers not in the profile (${bad.join(', ')})`;
      else whyFit = t;
    }
    if (!whyFit) note = 'LLM answer failed the checks; used your best-matching achievement instead.';
  } catch (e) {
    note = e instanceof LLMUnavailableError ? `${e.message}; used your best-matching achievement instead.` : `LLM error; used your best-matching achievement instead.`;
  }
  const body = fillTemplate(p.template?.trim() || DEFAULT_EMAIL_TEMPLATE, {
    company: job.company,
    role: job.title,
    recruiter_name: p.recruiterName?.trim() || 'Hiring Team',
    location: job.location || 'location not stated',
    why_fit: whyFit ?? whyFitFallback(profile, job),
    my_name: profile.name,
  });
  return { subject: `Application: ${job.title} at ${job.company} – ${profile.name}`, body, whyFitSource: whyFit ? 'llm' : 'rules', note };
}
