import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { answerFields, isCompanySpecific, parseLimits, ungroundedNumbers, writeCoverLetter, type EngineInput } from '../src/forms/engine';
import { findSimilarQuestion, matchOption, normalizeQuestion, parseBucket, pickBucket, pickYesNo } from '../src/forms/options';
import { isSensitive, ruleAnswer } from '../src/forms/rules';
import type { FieldDescriptor } from '../src/forms/types';
import { LLMUnavailableError } from '../src/llm/types';
import { ProfileSchema, type Profile } from '../src/profile/schema';
import { scriptedLLM } from './helpers';

const profile: Profile = ProfileSchema.parse(JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'user-data', 'profile.json'), 'utf8')));
const f = (label: string, kind: FieldDescriptor['kind'] = 'text', extra: Partial<FieldDescriptor> = {}): FieldDescriptor => ({ id: label, label, kind, required: false, ...extra });
const rule = (label: string, kind: FieldDescriptor['kind'] = 'text', extra: Partial<FieldDescriptor> = {}) => ruleAnswer(f(label, kind, extra), profile);
const value = (label: string, kind: FieldDescriptor['kind'] = 'text', extra: Partial<FieldDescriptor> = {}) => {
  const r = rule(label, kind, extra);
  return r?.kind === 'value' ? r.value : r?.kind ?? null;
};

describe('option matching', () => {
  it('normalises questions and parses buckets', () => {
    expect(normalizeQuestion('Current CTC (in LPA) *')).toBe('current ctc in lpa');
    expect(parseBucket('1-3 years')).toMatchObject({ min: 1, max: 3, unit: 'years' });
    expect(parseBucket('Less than 30 days')).toMatchObject({ min: 0, max: 30, maxExclusive: true, unit: 'days' });
    expect(parseBucket('5+ years')).toMatchObject({ min: 5, max: Infinity });
    expect(parseBucket('Immediate')).toMatchObject({ min: 0, max: 0, unit: 'days' });
  });
  it('picks the narrowest bucket, converting units', () => {
    expect(pickBucket(['0-1 years', '1-3 years', '3-5 years', '5+ years'], 2.5, 'years')).toBe('1-3 years');
    expect(pickBucket(['Immediate', '15 days or less', '1 month', '2 months', '3 months'], 30, 'days')).toBe('1 month');
    expect(pickBucket(['Immediate', 'Less than 30 days', '30-60 days', '60+ days'], 30, 'days')).toBe('30-60 days');
    expect(pickBucket(['0-1 years', '1-2 years'], 2.5, 'years')).toBeUndefined();
  });
  it('matches yes/no and text options', () => {
    expect(pickYesNo(['Select an option', 'Yes', 'No'], false)).toBe('No');
    expect(matchOption(['Bengaluru', 'Delhi NCR', 'Mumbai'], 'bengaluru')).toBe('Bengaluru');
    expect(matchOption(['B.Tech, Computer Science', 'MBA'], 'B.Tech')).toBe('B.Tech, Computer Science');
  });
});

describe('profile rules (label synonyms → profile fields)', () => {
  it('fills identity and contact fields', () => {
    expect(value('First Name')).toBe('Aarav');
    expect(value('Surname')).toBe('Sharma');
    expect(value('Full name')).toBe('Aarav Sharma');
    expect(value('Email address', 'email')).toBe('aarav.sharma.dummy@example.com');
    expect(value('Mobile number', 'tel')).toBe('+91 98765 43210');
    expect(value('LinkedIn Profile')).toBe('https://www.linkedin.com/in/aarav-sharma-dummy');
    expect(value('Current company')).toBe('PaySetu Technologies');
    expect(value('Current city')).toBe('Bengaluru');
    expect(value('Field', 'text', { hint: 'org' })).toBe('PaySetu Technologies');
  });
  it('answers experience from total years or from a named skill; unknown skill stays blank', () => {
    expect(value('Total years of experience')).toBe('2.5');
    expect(value('How many years of experience do you have with SQL?', 'number')).toBe('2.5');
    expect(value('How many years of experience do you have with SQL?', 'text', { integer: true })).toBe('2');
    expect(value('Years of experience with Mixpanel')).toBe('2');
    expect(rule('How many years of work experience do you have with Product Management?')).toMatchObject({ kind: 'blank', note: expect.stringMatching(/product management/) });
    expect(value('Do you have at least 2 years of experience with SQL?', 'radio', { options: ['Yes', 'No'] })).toBe('Yes');
    expect(value('Have you used Figma for at least 2 years?', 'radio', { options: ['Yes', 'No'] })).toBe('No');
    expect(value('Years of experience', 'select', { options: ['Select', '0-1 years', '1-3 years', '3-5 years'] })).toBe('1-3 years');
  });
  it('sensitive fields come only from the profile; null means blank', () => {
    expect(value('Current CTC (in LPA)')).toBe('12 LPA');
    expect(value('Current CTC (in LPA)', 'number')).toBe('12');
    expect(value('Current CTC in INR', 'number')).toBe('1200000');
    expect(rule('Current CTC', 'number')).toMatchObject({ kind: 'blank', note: expect.stringMatching(/Unit not stated/) });
    expect(value('Expected salary')).toBe('18 LPA');
    expect(value('Notice period (in days)', 'number')).toBe('30');
    expect(value('Notice period in months')).toBe('1');
    expect(rule('Gender', 'radio', { options: ['Male', 'Female'] })).toMatchObject({ kind: 'blank', note: 'Gender is blank in your profile' });
    expect(value('Are you willing to relocate to Gurugram?', 'select', { options: ['Select an option', 'Yes', 'No'] })).toBe('Yes');
    expect(rule('Are you legally authorized to work in India?', 'select', { options: ['Yes', 'No'] })).toMatchObject({ kind: 'blank' });
    expect(isSensitive('Do you require visa sponsorship?')).toBe(true);
    expect(rule('Are you comfortable commuting to this job location?', 'radio', { options: ['Yes', 'No'] })).toMatchObject({ kind: 'blank' });
  });
  it('compares the profile city for "based in" questions', () => {
    expect(value('Are you currently based in Delhi NCR?', 'radio', { options: ['Yes', 'No'] })).toBe('No');
    expect(value('Are you currently based in Bangalore?', 'radio', { options: ['Yes', 'No'] })).toBe('Yes');
  });
  it('answers sectors as a list (all matching boxes) and the role being applied for', async () => {
    expect(value('Sectors you have worked in', 'checkboxGroup', { options: ['Fintech', 'Edtech', 'Payments', 'Healthtech'] })).toEqual(['Fintech', 'Payments']);
    expect(value('Sectors')).toBe('Fintech, Payments, B2B SaaS');
    const out = await answerFields(base([f('Which role are you applying for?', 'radio', { options: ['Associate Product Manager', 'Product Analyst'] })], [], { job: { title: 'Associate Product Manager (Payments)', company: 'KreditPe' } }).input);
    expect(out.answers[0]).toMatchObject({ value: 'Associate Product Manager', color: 'green' });
  });
  it('routes resume and cover-letter fields to the engine', () => {
    expect(rule('Resume/CV', 'file')).toEqual({ kind: 'resume' });
    expect(rule('Cover letter', 'textarea')).toEqual({ kind: 'coverLetter' });
  });
});

describe('free-text checks', () => {
  it('parses limits, spots invented numbers and company-specific questions', () => {
    expect(parseLimits('Why us? (max 100 words)')).toEqual({ maxWords: 100, maxChars: undefined });
    expect(parseLimits('In 300 characters', 1000)).toEqual({ maxWords: undefined, maxChars: 300 });
    expect(ungroundedNumbers('Cut drop-off 12 pts and response time 35%, across 3 teams', 'drop-off fell 12 pts; -35% first response time')).toEqual([]);
    expect(ungroundedNumbers('Grew revenue 48% in 2 quarters', 'no numbers here')).toEqual(['48']);
    expect(isCompanySpecific('Why do you want to join KreditPe?', 'KreditPe')).toBe(true);
    expect(isCompanySpecific('Tell us about a product you improved with data.', 'Zippay')).toBe(false);
  });
});

const base = (fields: FieldDescriptor[], outputs: (string | Error)[], extra: Partial<EngineInput> = {}) => {
  const llm = scriptedLLM(outputs);
  return { llm, input: { fields, profile, bank: [], llm, job: { title: 'APM', company: 'KreditPe' }, canAttach: true, resumeName: 'resume.pdf', wordLimit: 120, generateCoverLetter: true, ...extra } satisfies EngineInput };
};
const words = (n: number) => Array.from({ length: n }, (_, i) => (i % 5 === 0 ? 'Payments' : 'work')).join(' ');

describe('answer engine', () => {
  it('never sends sensitive questions or profile-answered fields to the LLM', async () => {
    const { llm, input } = base([f('Gender', 'radio', { options: ['Male', 'Female'] }), f('Do you need visa sponsorship?', 'radio', { options: ['Yes', 'No'] }), f('Email', 'email')], []);
    const out = await answerFields(input);
    expect(out.answers.map((a) => a.color)).toEqual(['yellow', 'yellow', 'green']);
    expect(llm.prompts).toHaveLength(0);
  });
  it('constrains choices to the option list; an off-list choice is left blank', async () => {
    const { llm, input } = base([f('Preferred team', 'select', { options: ['Select', 'Payments', 'Lending'] }), f('Preferred squad', 'radio', { options: ['Growth', 'Platform'] })], ['{"choice":"Payments"}', '{"choice":"Crypto"}', '{"choice":"Crypto"}']);
    const out = await answerFields(input);
    expect(out.answers[0]).toMatchObject({ value: 'Payments', color: 'blue', source: 'llm' });
    expect(out.answers[1]).toMatchObject({ value: null, color: 'yellow' });
    expect(llm.prompts[0]).toContain('If the profile does not contain the answer, return {"choice": null}');
    expect(llm.prompts[0]).not.toContain('12 LPA');
    expect(out.toBank.map((b) => b.answer)).toEqual(['Payments']);
  });
  it('retries an over-long free-text answer once, then fills it (blue); a second failure stays yellow', async () => {
    const { llm, input } = base(
      [f('Why do you want to join KreditPe?', 'textarea', { description: 'Max 100 words' }), f('Describe your biggest product win', 'textarea')],
      [JSON.stringify({ answer: words(130) }), JSON.stringify({ answer: words(70) }), JSON.stringify({ answer: 'I grew TPV by 400% overnight.' }), JSON.stringify({ answer: 'Still 400% better.' })],
    );
    const out = await answerFields(input);
    expect(out.answers[0]).toMatchObject({ color: 'blue', note: expect.stringMatching(/70 words/) });
    expect(llm.prompts[1]).toMatch(/previous answer was rejected: it had 130 words; the limit is 100/);
    expect(out.answers[1]).toMatchObject({ color: 'yellow', value: null, note: expect.stringMatching(/numbers not in the profile \(400\)/) });
    expect(out.toBank).toHaveLength(0); // company-specific answer is not cached; the failed one is not either
  });
  it('uses the answer bank before the LLM, and degrades to yellow when the LLM is down', async () => {
    const bank = [{ id: 1, questionNormalized: 'how did you hear about us', question: 'How did you hear about us?', answer: 'LinkedIn', source: 'manual' as const, updatedAt: 1 }];
    const { input } = base([f('How did you hear about us?', 'select', { options: ['LinkedIn', 'Referral', 'Other'] }), f('Describe a tough trade-off you made', 'textarea')], [new LLMUnavailableError('Ollama not running')], { bank });
    const out = await answerFields(input);
    expect(out.answers[0]).toMatchObject({ value: 'LinkedIn', source: 'bank', color: 'green' });
    expect(out.answers[1]).toMatchObject({ color: 'yellow', note: expect.stringMatching(/LLM unavailable/) });
    expect(out.llmNote).toMatch(/Ollama not running/);
  });
  it('reuses a saved answer for the same question reworded (blue), but not for a different question', async () => {
    const bank = [
      { id: 1, questionNormalized: 'x', question: 'How do you use AI tool in your day-to-day product work?', answer: 'I use Claude to draft PRDs and synthesise user interviews.', source: 'manual' as const, updatedAt: 1 },
      { id: 2, questionNormalized: 'y', question: 'How many years of experience do you have with Python?', answer: '3', source: 'manual' as const, updatedAt: 1 },
    ];
    const { llm, input } = base(
      [f('Which AI tools do you use in your work or studies, and how? Share one specific example.', 'textarea'), f('How many years of experience do you have with Java?', 'text')],
      [new LLMUnavailableError('down')],
      { bank },
    );
    const out = await answerFields(input);
    expect(out.answers[0]).toMatchObject({ value: bank[0]!.answer, source: 'bank', color: 'blue', note: expect.stringMatching(/similar question/) });
    expect(out.answers[1]).toMatchObject({ value: null, color: 'yellow' });
    expect(llm.prompts).toHaveLength(0);
  });
  it('question similarity: reworded questions match, different topics do not', () => {
    const pairs: [string, string, boolean][] = [
      ['Which AI tools do you use in your work or studies, and how? Share one specific example.', 'How do you use AI tool in your day-to-day product work?', true],
      ['Describe a product you love and how you would improve it', 'What is your favourite product and how would you make it better?', true],
      ['Tell us about a challenging stakeholder situation', 'Describe a difficult stakeholder you managed', true],
      ['Tell us about a time you failed', 'Tell us about a time you led a team', false],
      ['Why are you interested in product management?', 'Why are you interested in data science?', false],
      ['How many years of experience with Python?', 'How many years of experience with Java?', false],
    ];
    for (const [a, b, same] of pairs) expect(!!findSimilarQuestion(a, [{ question: b }]), `${a} ~ ${b}`).toBe(same);
  });
  it('resume: attached on ATS forms, manual on Google Forms', async () => {
    expect((await answerFields(base([f('Resume', 'file')], []).input)).answers[0]).toMatchObject({ source: 'resume', color: 'green' });
    expect((await answerFields(base([f('Upload your resume', 'file')], [], { canAttach: false }).input)).answers[0]).toMatchObject({ color: 'yellow', note: expect.stringMatching(/Attach resume.pdf manually/) });
  });
  it('writes a cover letter in the style word range, checking length and numbers', async () => {
    const llm = scriptedLLM([JSON.stringify({ letter: words(60) }), JSON.stringify({ letter: `${words(150)} -12 pts drop-off` })]);
    const r = await writeCoverLetter(llm, profile, { title: 'APM', company: 'KreditPe' }, '- 150-200 words.');
    expect(r.letter).toMatch(/-12 pts/);
    expect(llm.prompts[1]).toMatch(/only 60 words; write 150-200/);
  });
});
