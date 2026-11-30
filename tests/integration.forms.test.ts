import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { addFoundJob, recordApplied, recordFormFill, saveAnswers, saveFile, saveProfile } from '../src/db/repo';
import { JobHunterDB } from '../src/db/schema';
import { answerForm, postingUrl } from '../src/forms/service';
import type { FieldDescriptor } from '../src/forms/types';
import { ProfileSchema } from '../src/profile/schema';
import { scriptedLLM } from './helpers';

// Milestone 4 integration test: page fields → answer engine (profile, bank, fake LLM, resume) → answers;
// the job is matched or starts being tracked; fills, confirmations and the answer bank are recorded.

const dbs: JobHunterDB[] = [];
const fresh = async () => {
  const d = new JobHunterDB(`forms-${Math.random()}`);
  dbs.push(d);
  const dir = join(import.meta.dirname, 'fixtures', 'user-data');
  await saveProfile(d, ProfileSchema.parse(JSON.parse(readFileSync(join(dir, 'profile.json'), 'utf8'))));
  const pdf = readFileSync(join(dir, 'resume.pdf'));
  await saveFile(d, { id: 'resume', name: 'resume.pdf', mimeType: 'application/pdf', size: pdf.length, data: pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.length) as ArrayBuffer });
  await saveFile(d, { id: 'coverLetterStyle', name: 'cover-letter-style.md', mimeType: 'text/markdown', size: 1, text: readFileSync(join(dir, 'cover-letter-style.md'), 'utf8') });
  return d;
};
afterEach(async () => {
  for (const d of dbs.splice(0)) await d.delete();
});

const f = (id: string, label: string, kind: FieldDescriptor['kind'], extra: Partial<FieldDescriptor> = {}): FieldDescriptor => ({ id, label, kind, required: true, ...extra });
const letter = Array.from({ length: 170 }, (_, i) => (i === 40 ? '-35% first response time' : 'word')).join(' ');

describe('form assistant end to end (Lever page)', () => {
  it('matches the discovered job, fills from profile + LLM, attaches the resume, caches reusable answers, and tracks fill → applied', async () => {
    const db = await fresh();
    const jobId = (await addFoundJob(db, {
      canonicalUrl: 'https://jobs.lever.co/zippay/abc-123',
      dedupeKey: 'zippay|product owner payments|noida',
      title: 'Product Owner, Payments',
      company: 'Zippay',
      location: 'Noida',
      source: 'lever',
      applyMethod: 'ats',
      applyUrl: 'https://jobs.lever.co/zippay/abc-123/apply',
      description: 'Own the payments roadmap. 1-3 years of experience.',
      foundAt: 1,
      score: 80,
      scoreReasons: [],
    }))!;
    const page = { url: 'https://jobs.lever.co/zippay/abc-123/apply?lever-source=LinkedIn', adapter: 'lever' as const, title: 'Product Owner, Payments', company: 'Zippay' };
    expect(postingUrl(page)).toBe('https://jobs.lever.co/zippay/abc-123');

    const fields = [
      f('a', 'Full name', 'text', { hint: 'name' }),
      f('b', 'Resume/CV', 'file'),
      f('c', 'Current CTC', 'text'),
      f('d', 'Cover letter', 'textarea'),
      f('e', 'Tell us about a product you improved with data.', 'textarea'),
      f('g', 'Pronouns', 'text'),
    ];
    const llm = scriptedLLM([JSON.stringify({ letter }), JSON.stringify({ answer: 'I defined north-star metrics and built SQL models; leadership adopted it as the single source of truth.' })]);
    const res = await answerForm(db, page, fields, llm);

    expect(res.jobId).toBe(jobId);
    expect(res.answers.map((a) => [a.id, a.color, a.source])).toEqual([
      ['a', 'green', 'profile'],
      ['b', 'green', 'resume'],
      ['c', 'green', 'profile'],
      ['d', 'blue', 'llm'],
      ['e', 'blue', 'llm'],
      ['g', 'yellow', 'none'],
    ]);
    expect(res.resume).toMatchObject({ name: 'resume.pdf', mimeType: 'application/pdf' });
    expect(atob(res.resume!.base64).startsWith('%PDF')).toBe(true);
    expect(res.coverLetter).toBe(letter);
    expect(llm.prompts[0]).toContain('Own the payments roadmap'); // job description reaches the prompt
    expect(llm.prompts.join('\n')).not.toMatch(/12 LPA|98765|aarav\.sharma/); // CTC and contact details never do
    expect(res.savedToBank).toBe(1);
    expect((await db.answers.toArray()).map((a) => [a.question, a.source])).toEqual([['Tell us about a product you improved with data.', 'llm']]);

    // Fill → one form_filled event; a second fill within 30 min (another step) merges into it.
    const meta = (labels: string[], color = 'green') => ({ url: page.url, adapter: 'lever', green: 0, blue: 0, yellow: 0, fields: labels.map((label) => ({ label, value: 'x', source: 'profile', color })) });
    await recordFormFill(db, jobId, { ...meta(['Full name', 'Current CTC']), green: 2 });
    await recordFormFill(db, jobId, meta(['Pronouns'], 'yellow'));
    const fills = await db.events.where('type').equals('form_filled').toArray();
    expect(fills).toHaveLength(1);
    expect(fills[0]!.meta).toMatchObject({ green: 2, yellow: 1 });
    expect((await db.jobs.get(jobId))!.status).toBe('form_filled');

    expect(await recordApplied(db, jobId, { detectedBy: 'Lever: thank-you page' })).toBe(true);
    expect(await recordApplied(db, jobId, { detectedBy: 'again' })).toBe(false);
    expect((await db.jobs.get(jobId))!.status).toBe('applied');
    expect(await db.events.where('type').equals('applied').count()).toBe(1);
  });

  it('starts tracking an unknown form, uses saved answers, and never lets a generated answer overwrite yours', async () => {
    const db = await fresh();
    await saveAnswers(db, [{ questionNormalized: 'how did you hear about this role', question: 'How did you hear about this role?', answer: 'LinkedIn post', source: 'manual', updatedAt: 1 }]);
    await saveAnswers(db, [{ questionNormalized: 'how did you hear about this role', question: 'How did you hear about this role?', answer: 'generated', source: 'llm', updatedAt: 2 }]);
    const page = { url: 'https://docs.google.com/forms/d/e/1FAIpQLSdummyFormId/viewform?usp=sf_link', adapter: 'googleForms' as const, title: 'KreditPe – Associate Product Manager' };
    const res = await answerForm(db, page, [f('h', 'How did you hear about this role?', 'text'), f('r', 'Upload your resume', 'file')], scriptedLLM([]));
    expect(res.answers[0]).toMatchObject({ value: 'LinkedIn post', source: 'bank', color: 'green' });
    expect(res.answers[1]).toMatchObject({ color: 'yellow', note: expect.stringMatching(/manually/) });
    expect(res.resume).toBeUndefined();
    const job = (await db.jobs.get(res.jobId))!;
    expect(job).toMatchObject({ source: 'form-assistant', applyMethod: 'form_link', canonicalUrl: 'https://docs.google.com/forms/d/e/1FAIpQLSdummyFormId/viewform', title: 'KreditPe – Associate Product Manager' });
    // Same form again: same job, not a duplicate.
    expect((await answerForm(db, page, [f('h', 'How did you hear about this role?', 'text')], scriptedLLM([]))).jobId).toBe(res.jobId);
    expect(await db.jobs.count()).toBe(1);
  });
});
