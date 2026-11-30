import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Job } from '../src/db/types';
import { draftEmail } from '../src/forms/email';
import { LLMUnavailableError } from '../src/llm/types';
import { ProfileSchema } from '../src/profile/schema';
import { scriptedLLM } from './helpers';

const dir = join(import.meta.dirname, 'fixtures', 'user-data');
const profile = ProfileSchema.parse(JSON.parse(readFileSync(join(dir, 'profile.json'), 'utf8')));
const template = readFileSync(join(dir, 'email-template.md'), 'utf8');
const job = { id: 1, title: 'Associate Product Manager', company: 'KreditPe', location: 'Noida', description: 'Own merchant payments checkout and conversion.' } as Job;

describe('email draft', () => {
  it('fills every placeholder; uses the LLM paragraph, or the best achievement when the LLM is down', async () => {
    const why = 'At PaySetu I cut mandate drop-off from 41% to 29% by shipping a 2-step checkout, which maps to owning your checkout conversion.';
    const a = await draftEmail({ profile, job, template, recruiterName: 'Priya', llm: scriptedLLM([JSON.stringify({ answer: why })]) });
    expect(a.body).toContain('Hi Priya,');
    expect(a.body).toContain('Associate Product Manager opening at KreditPe (Noida)');
    expect(a.body).toContain(why);
    expect(a.body).toContain('Aarav Sharma');
    expect(a.body).not.toMatch(/\{\{/);
    expect(a.whyFitSource).toBe('llm');

    const b = await draftEmail({ profile, job, template, llm: scriptedLLM([new LLMUnavailableError('off')]) });
    expect(b.body).toContain('Hi Hiring Team,');
    expect(b.body).toContain('UPI Autopay checkout revamp'); // checkout/merchant overlap picks this achievement
    expect(b.whyFitSource).toBe('rules');
  });
});
