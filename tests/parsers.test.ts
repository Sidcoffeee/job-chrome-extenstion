import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/lib/settings';
import { canonicalizeUrl, dedupeKey } from '../src/parsers/dedupe';
import { parseExperience } from '../src/parsers/experience';
import { analyzeLocation } from '../src/parsers/location';
import { evaluateJob } from '../src/parsers/scorer';
import { htmlToText, parseCsv } from '../src/parsers/text';
import { matchTitle } from '../src/parsers/title';

const C = DEFAULT_SETTINGS.criteria;

describe('matchTitle', () => {
  it.each([
    ['Associate Product Manager', 'target', 45],
    ['APM - Payments', 'target', 42],
    ['Associate Product Managers', 'target', 45],
    ['Product Manager', 'target', 40],
    ['Product Manager, Growth', 'target', 37],
    ['PM', 'target', 40],
    ['Product Owner', 'target', 40],
    ['Sr. Product Manager', 'low', 20],
    ['SPM', 'low', 20],
    ['Junior Product Manager', 'low', 20],
    ['Product Analyst', 'low', 20],
    ['Lead Product Manager', 'excluded', 0],
    ['Group Product Manager', 'excluded', 0],
    ['Director of Product Management', 'none', 0],
    ['Product Management Intern', 'none', 0],
    ['Product Marketing Manager', 'none', 0],
    ['Software Engineer', 'none', 0],
  ])('%s → %s', (title, tier, pts) => {
    const m = matchTitle(title, C);
    expect(m.tier).toBe(tier);
    expect(m.points).toBe(pts);
  });
});

describe('parseExperience', () => {
  it.each([
    ['Experience: 2-4 years', 2, 4],
    ['Gurugram (Hybrid) | 2-5 years', 2, 5],
    ['We need 2 to 4 yrs of experience', 2, 4],
    ['1–3 years in product', 1, 3],
    ['3+ years of product management experience', 3, null],
    ['Minimum 2 years of experience', 2, null],
    ['Exp: 1.5 yrs', 1.5, 1.5],
    ['Freshers welcome', 0, 1],
  ])('%s', (text, min, max) => {
    expect(parseExperience(text)).toMatchObject({ min, max });
  });
  it('prefers the range next to "experience" over unrelated numbers', () => {
    expect(parseExperience('Founded 10-12 years ago, we serve 5 years of data. You have 2-3 years of experience in PM.')).toMatchObject({ min: 2, max: 3 });
  });
  it('returns null when nothing is stated', () => {
    expect(parseExperience('Great team, great perks')).toBeNull();
  });
});

describe('analyzeLocation', () => {
  it.each([
    ['Bengaluru, Karnataka, India', 'india_city', ['Bengaluru', 'India']],
    ['Gurgaon', 'india_city', ['Gurugram', 'India']],
    ['Gurugram (Hybrid)', 'india_city', ['Gurugram', 'India']],
    ['Remote - India', 'india', ['India', 'Remote']],
    ['Remote (Worldwide)', 'remote_global', ['Remote']],
    ['Remote', 'remote_unknown', ['Remote']],
    ['San Francisco, CA', 'reject', []],
    ['Remote (US)', 'reject', ['Remote']],
    ['London or Bengaluru', 'india_city', ['Bengaluru', 'India']],
    ['', 'unknown', []],
  ])('%s → %s', (text, verdict, tags) => {
    const a = analyzeLocation(text, C);
    expect(a.verdict).toBe(verdict);
    expect(a.tags).toEqual(tags);
  });
  it('honours reject patterns from criteria', () => {
    expect(analyzeLocation('Remote, US only', C)).toMatchObject({ verdict: 'reject', reason: 'Location says "US only"' });
  });
});

describe('evaluateJob', () => {
  const now = Date.UTC(2026, 10, 26);
  it('scores a perfect match near 100 with reasons', () => {
    const e = evaluateJob({ title: 'Associate Product Manager', location: 'Noida', text: 'Experience: 2-4 years', postedAt: now - 86_400_000 }, C, now);
    expect(e).toMatchObject({ accept: true, score: 100, expMin: 2, expMax: 4 });
    expect(e.reasons).toHaveLength(4);
  });
  it('rejects when the minimum is above 3 years, but keeps 2-5', () => {
    expect(evaluateJob({ title: 'Product Manager', location: 'Noida', text: '4-6 years of experience' }, C).accept).toBe(false);
    expect(evaluateJob({ title: 'Product Manager', location: 'Noida', text: '2-5 years of experience' }, C).accept).toBe(true);
  });
  it('rejects US-only, keeps unstated experience at a lower score', () => {
    expect(evaluateJob({ title: 'APM', location: 'New York, NY' }, C).accept).toBe(false);
    expect(evaluateJob({ title: 'APM', location: 'Gurgaon, Haryana' }, C)).toMatchObject({ accept: true, score: 45 + 15 + 20 });
  });
  it('keeps vague titles only from curated sources', () => {
    expect(evaluateJob({ title: 'Multiple Roles', location: 'Gurugram' }, C).accept).toBe(false);
    expect(evaluateJob({ title: 'Multiple Roles', location: 'Gurugram', curated: true }, C)).toMatchObject({ accept: true, score: 15 + 15 + 20 });
  });
});

describe('allowed locations (default: Delhi NCR only)', () => {
  const job = (location: string) => ({ title: 'Product Manager', location, text: '2-4 years experience' });
  it('keeps NCR cities and multi-city posts that include one', () => {
    for (const l of ['Gurugram', 'Noida, Uttar Pradesh', 'New Delhi', 'Delhi NCR', 'Bengaluru; Gurgaon', 'Faridabad']) expect(evaluateJob(job(l), C).accept, l).toBe(true);
  });
  it('rejects other cities, remote and unstated locations by default, with a clear reason', () => {
    const e = evaluateJob(job('Bengaluru'), C);
    expect(e).toMatchObject({ accept: false, rejectReason: 'Location Bengaluru is outside your list (Delhi/Gurugram/Noida/Faridabad/Ghaziabad)' });
    expect(evaluateJob(job('Remote - India'), C).accept).toBe(false);
    expect(evaluateJob(job(''), C).accept).toBe(false);
  });
  it('widens with "Remote" and "India" entries', () => {
    const remote = { ...C, allowedLocations: ['Delhi NCR', 'Remote'] };
    expect(evaluateJob(job('Remote - India'), remote).accept).toBe(true);
    expect(evaluateJob(job('Remote (US)'), remote).accept).toBe(false);
    const india = { ...C, allowedLocations: ['India'] };
    expect(evaluateJob(job('Pune'), india).accept).toBe(true);
    expect(evaluateJob(job('Remote'), india).accept).toBe(false);
  });
  it('migrates the old milestone-1 default list to Delhi NCR', async () => {
    const { mergeSettings } = await import('../src/lib/settings');
    const old = 'India|Bengaluru|Bangalore|Mumbai|Navi Mumbai|Pune|Delhi|New Delhi|NCR|Gurugram|Gurgaon|Noida|Hyderabad|Chennai|Kolkata|Ahmedabad|Jaipur|Chandigarh|Kochi|Indore|Coimbatore|Remote'.split('|');
    expect(mergeSettings({ criteria: { ...C, allowedLocations: old } }).criteria.allowedLocations).toEqual(['Delhi NCR']);
    expect(mergeSettings({ criteria: { ...C, allowedLocations: ['Pune'] } }).criteria.allowedLocations).toEqual(['Pune']);
  });
});

describe('dedupe helpers', () => {
  it('canonicalises URLs', () => {
    expect(canonicalizeUrl('https://Jobs.Lever.co/acme/123/?utm_source=x&lever-source=LinkedIn#apply')).toBe('https://jobs.lever.co/acme/123');
    expect(canonicalizeUrl('https://www.linkedin.com/jobs/view/4372459359/?refId=abc&trackingId=def')).toBe('https://www.linkedin.com/jobs/view/4372459359');
    expect(canonicalizeUrl('https://in.linkedin.com/jobs/view/associate-product-manager-at-acme-4372459359')).toBe('https://www.linkedin.com/jobs/view/4372459359');
  });
  it('makes the same key for the same job worded differently', () => {
    expect(dedupeKey('Acme Technologies Pvt Ltd', 'APM', 'Gurgaon, Haryana')).toBe(dedupeKey('ACME', 'Associate Product Manager', 'Gurugram'));
  });
});

describe('text helpers', () => {
  it('turns escaped Greenhouse HTML into text', () => {
    expect(htmlToText('&lt;p&gt;Hello &amp;amp; welcome&lt;/p&gt;&lt;ul&gt;&lt;li&gt;2-4 years&lt;/li&gt;&lt;/ul&gt;')).toBe('Hello & welcome\n• 2-4 years');
  });
  it('parses CSV with quotes and newlines', () => {
    expect(parseCsv('"a","b ""x"""\n"multi\nline",c\n')).toEqual([
      ['a', 'b "x"'],
      ['multi\nline', 'c'],
    ]);
  });
});
