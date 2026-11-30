import { z } from 'zod';

// Short prompts, schema-constrained output. Every field is nullable and the model is told to return null rather
// than guess; the classifier additionally rejects any value that does not appear in the post text.

export const POST_SYSTEM =
  'You classify social-media posts for a job seeker. Use ONLY the post text given. If a field is not stated in the post, return null. Never guess or invent names, places, numbers or emails.';

export const PostVerdictSchema = z.object({
  isHiringPost: z.boolean(),
  isTargetRole: z.boolean(),
  title: z.string().nullable(),
  company: z.string().nullable(),
  location: z.string().nullable(),
  expMin: z.number().nullable(),
  expMax: z.number().nullable(),
  reason: z.string(),
});
export type PostVerdict = z.infer<typeof PostVerdictSchema>;

const nullable = (type: string) => ({ type: [type, 'null'] });
export const POST_VERDICT_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    isHiringPost: { type: 'boolean' },
    isTargetRole: { type: 'boolean' },
    title: nullable('string'),
    company: nullable('string'),
    location: nullable('string'),
    expMin: nullable('number'),
    expMax: nullable('number'),
    reason: { type: 'string' },
  },
  required: ['isHiringPost', 'isTargetRole', 'title', 'company', 'location', 'expMin', 'expMax', 'reason'],
  additionalProperties: false,
};

export function postVerdictPrompt(p: { text: string; author?: string; headline?: string; targetTitles: string[] }): string {
  const body = p.text.length > 2500 ? `${p.text.slice(0, 2500)}…` : p.text;
  return [
    `Target roles: ${p.targetTitles.join(', ')}.`,
    p.author || p.headline ? `Post author: ${[p.author, p.headline].filter(Boolean).join(' — ')}` : '',
    'Post:',
    '"""',
    body,
    '"""',
    'Answer as JSON:',
    '- isHiringPost: true only if an organisation is hiring for a specific open role (not advice, not a job seeker, not a jobs group).',
    '- isTargetRole: true if that role is one of the target roles (or a close variant).',
    '- title, company, location: as written in the post, else null.',
    '- expMin, expMax: years of experience asked, else null.',
    '- reason: at most 12 words.',
  ]
    .filter(Boolean)
    .join('\n');
}
