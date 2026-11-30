import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/lib/settings';
import { parsePost, type CapturedPost } from '../src/parsers/postParser';

const C = DEFAULT_SETTINGS.criteria;
const meta = JSON.parse(readFileSync(new URL('./fixtures/posts/meta.json', import.meta.url), 'utf8')) as Record<string, Omit<CapturedPost, 'text' | 'source'>>;
export const post = (name: string): CapturedPost => ({
  source: 'linkedin-post',
  text: readFileSync(new URL(`./fixtures/posts/${name}`, import.meta.url), 'utf8'),
  ...meta[name]!,
});

describe('parsePost: the two post patterns from the brief', () => {
  it('apply by email', () => {
    const p = parsePost(post('email-apply.txt'), C);
    expect(p).toMatchObject({
      verdict: 'hiring',
      title: 'Associate Product Manager',
      company: 'KreditPe',
      location: 'Noida',
      expMin: 2,
      expMax: 4,
      applyEmail: 'priya.k@kreditpe.in',
      applyMethod: 'email',
    });
  });

  it('apply by link to a form (lnkd.in)', () => {
    const p = parsePost(post('link-apply.txt'), C);
    expect(p).toMatchObject({
      verdict: 'hiring',
      title: 'Associate Product Manager',
      company: 'FreechargeBiz',
      location: 'Gurugram (Hybrid)',
      expMin: 2,
      expMax: 5,
      applyUrl: 'https://lnkd.in/gX9bQ2kz',
      applyMethod: 'form_link',
    });
  });
});

describe('parsePost: noise is dropped before any LLM call', () => {
  it.each([
    ['noise-whatsapp.txt', /engagement bait/],
    ['noise-open-to-work.txt', /job-seeker/],
    ['noise-advice.txt', /no hiring signal/],
  ])('%s', (name, reason) => {
    const p = parsePost(post(name), C);
    expect(p.verdict).toBe('noise');
    expect(p.reason).toMatch(reason);
  });

  it('a vague referral post is "unclear" (left to the LLM), with company from "my team at"', () => {
    const p = parsePost(post('unclear-referral.txt'), C);
    expect(p).toMatchObject({ verdict: 'unclear', title: 'Product Manager', company: 'Acme Pay', location: 'Gurugram based' });
  });

  it('takes the company from the email domain when nothing else names it, never from gmail', () => {
    expect(parsePost({ source: 'reddit', url: 'x', text: 'Hiring a Product Manager, 1-3 years, Noida. Send your resume to jobs@zippay.co.in' }, C).company).toBe('Zippay');
    expect(parsePost({ source: 'reddit', url: 'x', text: 'Hiring a Product Manager, 1-3 years, Noida. Send your resume to someone@gmail.com' }, C).company).toBeUndefined();
  });
});
