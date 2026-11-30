import { describe, expect, it } from 'vitest';
import type { Job } from '../src/db/types';
import { csvCell, jobsToCsv } from '../src/lib/exporters';
import { EMPTY_FILTERS, filterJobs, formatExperience, sortJobs } from '../src/lib/filters';

const day = (ymd: string, h = 12) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y!, m! - 1, d!, h).getTime();
};

const base: Job = {
  id: 1,
  dedupeKey: 'k',
  title: 'Associate Product Manager',
  company: 'Acme Pay',
  location: 'Noida',
  source: 'linkedin-post',
  applyMethod: 'email',
  applyEmail: 'hr@acme.example',
  foundAt: day('2026-11-20'),
  score: 80,
  scoreReasons: ['Title match'],
  status: 'found',
  rawText: 'Share your resume, UPI experience a plus',
};
const jobs: Job[] = [
  base,
  { ...base, id: 2, title: 'Product Owner', company: 'Beta', location: 'Pune', source: 'lever', applyMethod: 'ats', score: 55, status: 'skipped', foundAt: day('2026-11-24'), rawText: undefined, applyEmail: undefined },
  { ...base, id: 3, title: 'Product Analyst', company: 'Gamma', location: 'Remote', source: 'reddit', applyMethod: 'other', score: 30, status: 'applied', foundAt: day('2026-11-25', 23), applyEmail: undefined, rawText: 'Remote role' },
];

describe('filterJobs', () => {
  it('returns everything with empty filters', () => {
    expect(filterJobs(jobs, EMPTY_FILTERS)).toHaveLength(3);
  });
  it('combines status, source, method and score', () => {
    expect(filterJobs(jobs, { ...EMPTY_FILTERS, statuses: ['found', 'skipped'] }).map((j) => j.id)).toEqual([1, 2]);
    expect(filterJobs(jobs, { ...EMPTY_FILTERS, source: 'lever' }).map((j) => j.id)).toEqual([2]);
    expect(filterJobs(jobs, { ...EMPTY_FILTERS, applyMethod: 'email' }).map((j) => j.id)).toEqual([1]);
    expect(filterJobs(jobs, { ...EMPTY_FILTERS, minScore: 50 }).map((j) => j.id)).toEqual([1, 2]);
  });
  it('treats the "to" date as inclusive to the end of the day', () => {
    expect(filterJobs(jobs, { ...EMPTY_FILTERS, from: '2026-11-24', to: '2026-11-25' }).map((j) => j.id)).toEqual([2, 3]);
  });
  it('search needs every word, across fields and raw text', () => {
    expect(filterJobs(jobs, { ...EMPTY_FILTERS, search: 'acme upi' }).map((j) => j.id)).toEqual([1]);
    expect(filterJobs(jobs, { ...EMPTY_FILTERS, search: 'acme pune' })).toHaveLength(0);
  });
});

describe('sortJobs / formatExperience', () => {
  it('sorts numbers and strings both ways', () => {
    expect(sortJobs(jobs, { key: 'score', dir: 'desc' }).map((j) => j.id)).toEqual([1, 2, 3]);
    expect(sortJobs(jobs, { key: 'company', dir: 'asc' }).map((j) => j.company)).toEqual(['Acme Pay', 'Beta', 'Gamma']);
  });
  it('formats ranges', () => {
    expect(formatExperience({ expMin: 2, expMax: 4 })).toBe('2–4 yrs');
    expect(formatExperience({ expMin: 3, expMax: null })).toBe('3+ yrs');
    expect(formatExperience({})).toBe('—');
  });
});

describe('CSV export', () => {
  it('quotes commas, quotes and newlines', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
  });
  it('neutralises spreadsheet formulas but keeps negative numbers', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('-5')).toBe('-5');
  });
  it('writes a header and one row per job', () => {
    const csv = jobsToCsv(jobs);
    const rows = csv.trimEnd().split('\r\n');
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatch(/^score,title,company,location,experience,source,found_at,apply_method,status/);
    expect(rows[1]).toContain('hr@acme.example');
  });
});

describe('location, company and experience filters', () => {
  const mk = (id: number, location: string, expMin: number | null, expMax: number | null, company = 'Acme'): Job => ({ ...base, id, location, expMin, expMax, company });
  const set = [
    mk(1, 'Gurugram, Haryana', 2, 4),
    mk(2, 'Noida', 1, 3, 'Beta'),
    mk(3, 'Bengaluru', 3, null),
    mk(4, 'Remote - India', null, null),
    mk(5, 'New Delhi', 5, 8),
  ];
  const ids = (f: Partial<typeof EMPTY_FILTERS>) => filterJobs(set, { ...EMPTY_FILTERS, ...f }).map((j) => j.id);
  it('Delhi NCR covers Gurugram, Noida and Delhi; single cities and Remote work too', () => {
    expect(ids({ location: 'Delhi NCR' })).toEqual([1, 2, 5]);
    expect(ids({ location: 'Gurugram' })).toEqual([1]);
    expect(ids({ location: 'Remote' })).toEqual([4]);
    expect(ids({ location: 'India' })).toEqual([1, 2, 3, 4, 5]);
  });
  it('experience window matches overlapping ranges, open-ended "3+", and optionally unknown', () => {
    expect(ids({ expFrom: 1, expTo: 3 })).toEqual([1, 2, 3, 4]);
    expect(ids({ expFrom: 1, expTo: 3, includeUnknownExp: false })).toEqual([1, 2, 3]);
    expect(ids({ expFrom: 6 })).toEqual([3, 4, 5]);
    expect(ids({ expTo: 1 })).toEqual([2, 4]);
  });
  it('filters by company and combines with location', () => {
    expect(ids({ company: 'Beta' })).toEqual([2]);
    expect(ids({ company: 'Acme', location: 'Delhi NCR', expFrom: 1, expTo: 3 })).toEqual([1]);
  });
});
