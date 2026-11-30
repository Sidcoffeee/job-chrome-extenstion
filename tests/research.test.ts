import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { JobHunterDB } from '../src/db/schema';
import { ProfileSchema } from '../src/profile/schema';
import { classifyType, findEmails, findFacts, findRating, guessWebsite, parsePeople, parseRating, parseSize, topPeople, worthScore } from '../src/research/parse';
import { researchCompany, researchQueries } from '../src/research/run';
import type { GoogleResultItem } from '../src/sources/types';
import { fakeLLM } from './llm.test';

const profile = ProfileSchema.parse(JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'user-data', 'profile.json'), 'utf8')));
const r = (url: string, title: string, snippet: string): GoogleResultItem => ({ url, title, snippet });

const RESULTS: Record<string, GoogleResultItem[]> = {
  Overview: [r('https://www.paynova.in/about', 'About Paynova - UPI payments for merchants', 'Paynova builds UPI checkout and payment links for SMBs. Founded in 2019, headquartered in Gurugram.')],
  'LinkedIn page': [r('https://www.linkedin.com/company/paynova', 'Paynova | LinkedIn', 'Paynova | 12,340 followers on LinkedIn. Industry: Financial Services · Company size: 201-500 employees · Gurugram')],
  Products: [r('https://www.paynova.in/products', 'Products - Paynova', 'Paynova Checkout, Paynova Links and Paynova Payouts help merchants accept UPI and cards.')],
  'Funding and type': [r('https://inc42.com/paynova-series-b', 'Paynova raises $30 Mn Series B', 'Fintech startup Paynova raised $30 million in a Series B round led by ...')],
  Glassdoor: [r('https://www.glassdoor.co.in/Reviews/Paynova-Reviews-E123.htm', 'Paynova Reviews | Glassdoor', 'Rating: 3.9 · 214 reviews. Paynova has an employee rating of 3.9 out of 5 stars.')],
  AmbitionBox: [r('https://www.ambitionbox.com/reviews/paynova-reviews', 'Paynova Reviews by 1.2k Employees', 'Paynova is rated 4.1 out of 5 based on 1.2k reviews. Indian Startup · 201-500 employees')],
  'Senior people': [
    r('https://in.linkedin.com/in/riya-k', 'Riya Kapoor - Co-founder & CEO - Paynova | LinkedIn', 'Experience: Paynova · Education: IIT Delhi · Gurugram'),
    r('https://in.linkedin.com/in/aman-s', 'Aman Sethi - Head of Product - Paynova | LinkedIn', 'Experience: Paynova · Location: Gurugram'),
    r('https://in.linkedin.com/in/neha-v', 'Neha Verma - Product Manager - Paynova | LinkedIn', 'Experience: Paynova'),
    r('https://in.linkedin.com/in/someone-else', 'Rahul Jain - Director - OtherCo | LinkedIn', 'Experience: OtherCo'),
  ],
  Recruiters: [r('https://in.linkedin.com/in/pooja-hr', 'Pooja Rao - Talent Acquisition Lead - Paynova | LinkedIn', 'Hiring PMs at Paynova')],
  'Recruiter email': [r('https://www.linkedin.com/posts/pooja-hr_hiring', 'Pooja Rao on LinkedIn: We are hiring', 'Send your CV to careers@paynova.in or pooja.rao@paynova.in. Logo: icon@2x.png')],
};

describe('company research parsers', () => {
  it('reads employee ranges in the formats Google shows', () => {
    expect(parseSize('Company size: 201-500 employees')).toMatchObject({ min: 201, max: 500, label: '201-500' });
    expect(parseSize('1,001-5,000 employees')).toMatchObject({ min: 1001, max: 5000 });
    expect(parseSize('10,001+ employees')).toMatchObject({ min: 10001, max: null });
    expect(parseSize('1k-5k Employees')).toMatchObject({ min: 1000, max: 5000, label: '1k-5k' });
    expect(parseSize('founded 2019')).toBeNull();
  });
  it('reads ratings and review counts', () => {
    expect(parseRating('Rating: 3.9 · 214 reviews')).toEqual({ rating: 3.9, reviews: 214 });
    expect(parseRating('rated 4.1 out of 5 based on 1.2k reviews')).toEqual({ rating: 4.1, reviews: 1200 });
    expect(parseRating('★★★★☆ 3.8 (245)')).toEqual({ rating: 3.8, reviews: 245 });
    expect(parseRating('Series 7 raised')).toBeNull();
    expect(findRating(RESULTS.Glassdoor!, 'glassdoor', 'Paynova')).toMatchObject({ rating: 3.9, reviews: 214 });
    expect(findRating(RESULTS.Glassdoor!, 'glassdoor', 'Zeta')).toBeNull(); // another company's page
  });
  it('lists people at this company only, most senior first, recruiters apart', () => {
    const people = parsePeople([...RESULTS['Senior people']!, ...RESULTS.Recruiters!], 'Paynova');
    expect(people.map((p) => p.name)).not.toContain('Rahul Jain');
    const { top, recruiters } = topPeople(people);
    expect(top.map((p) => p.name)).toEqual(['Riya Kapoor', 'Aman Sethi', 'Neha Verma']);
    expect(top[1]).toMatchObject({ title: 'Head of Product', url: 'https://in.linkedin.com/in/aman-s' });
    expect(recruiters.map((p) => p.name)).toEqual(['Pooja Rao']);
  });
  it('finds the website and only real emails shown in results', () => {
    expect(guessWebsite([...RESULTS['LinkedIn page']!, ...RESULTS.Overview!], 'Paynova Technologies Pvt Ltd')?.value).toBe('paynova.in');
    expect(findEmails(RESULTS['Recruiter email']!, 'paynova.in').map((e) => e.value)).toEqual(['careers@paynova.in', 'pooja.rao@paynova.in']);
  });
  it('classifies company type with a reason', () => {
    const all = Object.values(RESULTS).flat();
    expect(classifyType(parseSize('201-500 employees'), findFacts(all))).toMatchObject({ type: 'Funded startup' });
    expect(classifyType(parseSize('11-50 employees'), findFacts([r('https://x.in', 'Sharma & Sons Traders', 'Family-owned wholesale distributor since 1985')])).type).toBe('Lala company (family-run)');
    expect(classifyType(parseSize('10,001+ employees'), findFacts([r('https://x.com', 'Globex', 'A multinational with offices in 40 countries')])).type).toBe('MNC');
    expect(classifyType(null, findFacts([r('https://x.in', 'BHEL', 'Maharatna central public sector enterprise')])).type).toBe('Government / PSU');
    expect(classifyType(null, findFacts([])).type).toBe('Unknown');
  });
  it('worth-joining score rewards well-reviewed, well-fitting companies and stays neutral without reviews', () => {
    const good = worthScore([{ site: 'ambitionbox', rating: 4.3, reviews: 2000, from: '' }], 80, 'Mid-size company');
    const bad = worthScore([{ site: 'glassdoor', rating: 2.6, reviews: 900, from: '' }], 30, 'Lala company (family-run)');
    const none = worthScore([], 50, 'Unknown');
    expect(good.score).toBeGreaterThan(none.score);
    expect(none.score).toBeGreaterThan(bad.score);
    expect(good.score).toBeLessThanOrEqual(10);
    expect(good.parts.map((p) => p.max)).toEqual([5, 3, 2]);
  });
});

describe('researchCompany', () => {
  it('runs every search, fills the record as it goes, and grounds LLM products in the results', async () => {
    const db = new JobHunterDB(`research-${Math.random()}`);
    const asked: string[] = [];
    const search = async (q: string) => {
      asked.push(q);
      const label = researchQueries('Paynova', 'paynova.in').find((x) => x.q === q)?.label ?? researchQueries('Paynova').find((x) => x.q === q)?.label;
      return { blocked: null, results: RESULTS[label ?? ''] ?? [] };
    };
    const llm = fakeLLM([JSON.stringify({ industry: 'Fintech payments', products: ['Paynova Checkout', 'Paynova Links', 'Made Up Product'], summary: 'Paynova builds UPI checkout.', fit: 'Your payments work matches.' })]);
    const rec = await researchCompany('Paynova', { db, search, llm, profile });
    expect(asked).toHaveLength(9);
    expect(asked[8]).toContain('"@paynova.in"'); // email search used the website found earlier
    expect(rec).toMatchObject({ status: 'done', industry: 'Fintech payments', products: ['Paynova Checkout', 'Paynova Links'], website: { value: 'paynova.in' }, size: { value: { label: '201-500' } }, type: { type: 'Funded startup' } });
    expect(rec.ratings.map((x) => [x.site, x.rating, x.reviews])).toEqual([
      ['glassdoor', 3.9, 214],
      ['ambitionbox', 4.1, 1200],
    ]);
    expect(rec.people[0]?.name).toBe('Riya Kapoor');
    expect(rec.recruiters[0]?.name).toBe('Pooja Rao');
    expect(rec.emails[0]?.value).toBe('careers@paynova.in');
    expect(rec.fit?.summary).toBe('Your payments work matches.');
    expect(rec.worth?.score).toBeGreaterThan(5);
    expect(await db.research.where('key').equals('paynova').count()).toBe(1);
  });
  it('stops at a CAPTCHA and keeps what it found (partial); works without an LLM', async () => {
    const db = new JobHunterDB(`research-${Math.random()}`);
    let n = 0;
    const search = async () => (++n <= 2 ? { blocked: null, results: n === 2 ? RESULTS['LinkedIn page']! : RESULTS.Overview! } : { blocked: 'Google showed a CAPTCHA', results: [] });
    const rec = await researchCompany('Paynova', { db, search, llm: fakeLLM([]), profile: null });
    expect(rec.status).toBe('partial');
    expect(rec.size?.value.label).toBe('201-500');
    expect(rec.industry).toBe('Financial Services'); // from the LinkedIn snippet, no LLM
    expect(rec.error).toMatch(/CAPTCHA/);
  });
});
