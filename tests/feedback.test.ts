import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { saveFile, saveProfile } from '../src/db/repo';
import { JobHunterDB } from '../src/db/schema';
import { answerFields } from '../src/forms/engine';
import { draftEmailFromPost } from '../src/forms/emailService';
import { ruleAnswer } from '../src/forms/rules';
import type { FieldDescriptor } from '../src/forms/types';
import { LLMUnavailableError } from '../src/llm/types';
import { ProfileSchema } from '../src/profile/schema';
import { scriptedLLM } from './helpers';

// User feedback after milestone 5: names, resume link, email from the open post.

const dir = join(import.meta.dirname, 'fixtures', 'user-data');
const profile = ProfileSchema.parse(JSON.parse(readFileSync(join(dir, 'profile.json'), 'utf8')));
const f = (label: string, kind: FieldDescriptor['kind'] = 'text'): FieldDescriptor => ({ id: label, label, kind, required: true });
const val = (label: string) => {
  const r = ruleAnswer(f(label), profile);
  return r?.kind === 'value' ? r.value : r?.kind;
};

describe('name fields', () => {
  it('fills your name only when the label is about you', () => {
    for (const l of ['Name', 'Full Name', 'Your name', 'Candidate Name', 'Full Name of the Candidate']) expect(val(l)).toBe('Aarav Sharma');
    for (const l of ['College Name', 'Full name of college', 'Your college name', 'Name of the institution']) expect(val(l)).toBe('Dummy Institute of Technology');
    expect(val('Company Name')).toBe('PaySetu Technologies');
    for (const l of ["Father's Name", 'Referrer name', 'Project name', "Father's first name", 'Name of your manager']) expect(val(l)).toBe('blank');
  });
});

describe('resume link', () => {
  it('fills "resume link" questions and points upload fields at it', async () => {
    const out = await answerFields({
      fields: [f('Resume / CV link (Google Drive)'), f('Upload your resume', 'file')],
      profile,
      bank: [],
      llm: scriptedLLM([]),
      job: {},
      resumeName: 'resume.pdf',
      resumeLink: 'https://drive.google.com/file/d/abc/view',
      canAttach: false,
      wordLimit: 120,
      generateCoverLetter: false,
    });
    expect(out.answers[0]).toMatchObject({ value: 'https://drive.google.com/file/d/abc/view', color: 'green' });
    expect(out.answers[1]).toMatchObject({ color: 'yellow', note: expect.stringMatching(/Copy resume link/) });
  });
});

describe('email from the open post', () => {
  const dbs: JobHunterDB[] = [];
  afterEach(async () => {
    for (const d of dbs.splice(0)) await d.delete();
  });
  it('saves the post as a job, addresses the poster, puts the post email in To, works without an LLM', async () => {
    const db = new JobHunterDB(`fb-${Math.random()}`);
    dbs.push(db);
    await saveProfile(db, profile);
    await saveFile(db, { id: 'emailTemplate', name: 'email-template.md', mimeType: 'text/markdown', size: 1, text: readFileSync(join(dir, 'email-template.md'), 'utf8') });
    const post = {
      source: 'linkedin-post' as const,
      url: 'https://www.linkedin.com/feed/update/urn:li:activity:7300000000000000001/',
      author: 'Priya Kapoor',
      authorHeadline: 'Talent Acquisition at KreditPe',
      text: readFileSync(join(import.meta.dirname, 'fixtures', 'posts', 'email-apply.txt'), 'utf8'),
    };
    const r = await draftEmailFromPost(db, post, scriptedLLM([new LLMUnavailableError('off')]));
    expect(r.isNewJob).toBe(true);
    expect(r.to).toMatch(/@/);
    expect(r.body).toMatch(/^Hi Priya,/);
    expect(r.body).toContain(r.job.title);
    expect(r.body).not.toMatch(/\{\{/);
    expect((await db.jobs.get(r.jobId))!.source).toBe('email-assistant');
    // Same post again: same job.
    expect((await draftEmailFromPost(db, post, scriptedLLM([new LLMUnavailableError('off')]))).jobId).toBe(r.jobId);
    expect(await db.jobs.count()).toBe(1);
  });
});
