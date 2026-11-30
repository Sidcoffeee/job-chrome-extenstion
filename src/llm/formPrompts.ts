import { z } from 'zod';
import type { Profile } from '../profile/schema';

// Prompts for the form assistant. They contain only profile facts and job text, tell the model to return null
// when the profile does not answer the question, and ask for schema-constrained JSON.

export const FORM_SYSTEM =
  'You help one job seeker fill a job application. Use ONLY the facts in PROFILE, plus JOB for details about the job. If the profile does not contain the answer, return null. Never invent employers, numbers, dates, skills, tools, metrics or achievements. Write in the first person, plainly. Use plain ASCII punctuation only: straight quotes (\' "), a hyphen (-) instead of dashes, "Rs" instead of the rupee sign, and no emoji.';

/** Profile facts the model may use. Sensitive values (CTC, notice period, gender, relocation) and contact details are left out on purpose. */
export function profileFacts(p: Profile): string {
  const lines = [
    `Name: ${p.name}`,
    `Current role: ${p.currentRole} at ${p.currentCompany}`,
    `Total experience: ${p.yearsOfExperience} years`,
    `Based in: ${p.location.city}${p.location.state ? `, ${p.location.state}` : ''}, ${p.location.country}`,
    p.sectors.length ? `Sectors: ${p.sectors.join(', ')}` : '',
    p.skills.length ? `Skills: ${p.skills.map((s) => `${s.name} (${s.years} yrs)`).join(', ')}` : '',
    ...p.education.map((e) => `Education: ${e.degree}, ${e.institution}${e.year ? ` (${e.year})` : ''}`),
    'Achievements:',
    ...p.achievements.map(
      (a, i) => `${i + 1}. ${a.title}.${a.context ? ` Context: ${a.context}` : ''} Action: ${a.action} Result: ${a.result}${a.metrics.length ? ` Metrics: ${a.metrics.join('; ')}.` : ''}`,
    ),
  ];
  return lines.filter(Boolean).join('\n');
}

const jobBlock = (job: { title?: string; company?: string; description?: string }) => {
  const d = job.description ? (job.description.length > 2000 ? `${job.description.slice(0, 2000)}…` : job.description) : '';
  return [`Role: ${job.title ?? 'not stated'}`, `Company: ${job.company ?? 'not stated'}`, d ? `Description:\n${d}` : ''].filter(Boolean).join('\n');
};

// ---- Choice from an option list ----------------------------------------------------------------------------

export const ChoiceSchema = z.object({ choice: z.string().nullable() });
export const choiceJsonSchema = (options: string[]): Record<string, unknown> => ({
  type: 'object',
  properties: { choice: { type: ['string', 'null'], enum: [...options, null] } },
  required: ['choice'],
  additionalProperties: false,
});

export function choicePrompt(facts: string, job: Parameters<typeof jobBlock>[0], question: string, options: string[]): string {
  return [
    'PROFILE:',
    facts,
    '',
    'JOB:',
    jobBlock(job),
    '',
    `Question on the application form: "${question}"`,
    `Options: ${options.map((o) => `"${o}"`).join(', ')}`,
    'Return JSON {"choice": <one option exactly as written>} only if the PROFILE clearly supports it. If the profile does not contain the answer, return {"choice": null}.',
  ].join('\n');
}

// ---- Free text -------------------------------------------------------------------------------------------

export const TextAnswerSchema = z.object({ answer: z.string().nullable() });
export const TEXT_ANSWER_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: { answer: { type: ['string', 'null'] } },
  required: ['answer'],
  additionalProperties: false,
};

export function textPrompt(p: { facts: string; style?: string; job: Parameters<typeof jobBlock>[0]; question: string; maxWords: number; minWords?: number; feedback?: string }): string {
  return [
    'PROFILE:',
    p.facts,
    '',
    'JOB:',
    jobBlock(p.job),
    p.style ? `\nWRITING STYLE NOTES:\n${p.style.slice(0, 1200)}` : '',
    '',
    `Question on the application form: "${p.question}"`,
    `Write the answer in ${p.minWords ? `${p.minWords}-` : 'at most '}${p.maxWords} words, using only PROFILE facts. Use only numbers that appear in PROFILE or JOB.`,
    'If the profile does not contain what the question asks, return {"answer": null}.',
    p.feedback ? `Your previous answer was rejected: ${p.feedback}. Fix that.` : '',
    'Return JSON {"answer": "..."}.',
  ]
    .filter(Boolean)
    .join('\n');
}

// ---- Cover letter --------------------------------------------------------------------------------------

export const CoverLetterSchema = z.object({ letter: z.string().nullable() });
export const COVER_LETTER_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: { letter: { type: ['string', 'null'] } },
  required: ['letter'],
  additionalProperties: false,
};

export function coverLetterPrompt(p: { facts: string; style?: string; job: Parameters<typeof jobBlock>[0]; minWords: number; maxWords: number; feedback?: string }): string {
  return [
    'PROFILE:',
    p.facts,
    '',
    'JOB:',
    jobBlock(p.job),
    '',
    'WRITING STYLE NOTES:',
    p.style?.slice(0, 1500) || 'Warm, direct, first person, short sentences, no buzzwords.',
    '',
    `Write a cover letter for this job in ${p.minWords}-${p.maxWords} words, following the style notes. Pick the achievement from PROFILE that best fits the JOB. Use only facts and numbers from PROFILE; say nothing about the company that is not in JOB.`,
    p.feedback ? `Your previous letter was rejected: ${p.feedback}. Fix that.` : '',
    'Return JSON {"letter": "..."} (plain text, paragraphs separated by blank lines).',
  ]
    .filter(Boolean)
    .join('\n');
}
