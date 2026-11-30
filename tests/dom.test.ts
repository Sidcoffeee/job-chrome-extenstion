// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { currentJobId, extractJobCards, extractPosts, isCapturePage, parseRelativeTime } from '../src/content/linkedinDom';
import { extractGoogleResults, parseJobPageTitle, splitGoogleResults } from '../src/sources/google';

const html = (name: string) => new DOMParser().parseFromString(readFileSync(join(import.meta.dirname, 'fixtures', 'html', name), 'utf8'), 'text/html');
const NOW = Date.UTC(2026, 10, 26, 12);

describe('LinkedIn passive capture: posts', () => {
  it('reads post text with line breaks, author, headline and time; skips tiny posts', () => {
    const posts = extractPosts(html('linkedin-search-content.html'), NOW);
    expect(posts).toHaveLength(2);
    expect(posts[0]).toMatchObject({
      source: 'linkedin-post',
      url: 'https://www.linkedin.com/feed/update/urn:li:activity:7300000000000000001/',
      author: 'Priya Kapoor',
      authorHeadline: 'Talent Acquisition at KreditPe | Hiring for Product & Tech',
      postedAt: NOW - 2 * 86_400_000,
    });
    expect(posts[0]!.text).toContain('Role: Associate Product Manager\nExperience: 2-4 years\nLocation: Noida');
    expect(posts[0]!.text).toContain('priya.k@kreditpe.in');
  });
  it('only runs on content search and jobs pages', () => {
    expect(isCapturePage('/search/results/content/')).toBe('posts');
    expect(isCapturePage('/jobs/search/')).toBe('jobs');
    expect(isCapturePage('/feed/')).toBeNull();
    expect(isCapturePage('/in/someone/')).toBeNull();
    expect(parseRelativeTime('3h •', NOW)).toBe(NOW - 3 * 3_600_000);
  });
});

describe('LinkedIn passive capture: job cards', () => {
  it('reads cards and attaches the open detail-pane description to its card', () => {
    const href = 'https://www.linkedin.com/jobs/search/?currentJobId=4400000002&keywords=product';
    expect(currentJobId(href)).toBe('4400000002');
    const jobs = extractJobCards(html('linkedin-jobs.html'), href);
    expect(jobs.map((j) => j.url)).toEqual([1, 2, 3].map((n) => `https://www.linkedin.com/jobs/view/440000000${n}`));
    expect(jobs[0]).toMatchObject({ title: 'Associate Product Manager', company: 'Acme Pay', location: 'Gurugram, Haryana, India (Hybrid)', notes: ['LinkedIn Easy Apply'] });
    expect(jobs[1]!.description).toContain('5+ years of product management experience');
    expect(jobs[0]!.description).toBeUndefined();
  });
});

describe('Google results page', () => {
  it('reads titles, real URLs and snippets; skips Google-internal links', () => {
    const r = extractGoogleResults(html('google-results.html'));
    expect(r.blocked).toBeNull();
    expect(r.results.map((x) => x.url)).toEqual([
      'https://www.linkedin.com/jobs/view/associate-product-manager-at-acme-pay-4400000001',
      'https://jobs.lever.co/zippay/abc-123',
      'https://www.linkedin.com/posts/rahul-mehta_hiring-apm-activity-7300000000000000002-abcd',
    ]);
    expect(r.results[1]!.snippet).toMatch(/^Noida · 2-4 years/);
  });
  it('detects a CAPTCHA wall', () => {
    expect(extractGoogleResults(html('google-captcha.html')).blocked).toMatch(/CAPTCHA/);
  });
  it('turns job-page results into jobs and the rest into posts for the classifier', () => {
    const { jobs, posts } = splitGoogleResults(extractGoogleResults(html('google-results.html')).results);
    expect(jobs).toEqual([
      expect.objectContaining({ title: 'Associate Product Manager', company: 'Acme Pay', location: 'Gurugram, Haryana, India' }),
      expect.objectContaining({ title: 'Product Owner, Payments', company: 'Zippay', location: 'Noida' }),
    ]);
    expect(posts).toEqual([expect.objectContaining({ source: 'google', title: "Rahul Mehta on LinkedIn: We're hiring at FreechargeBiz: Associate Product Managers" })]);
    expect(parseJobPageTitle('Job Application for Associate Product Manager at Acme', 'https://job-boards.greenhouse.io/acme/jobs/1')).toEqual({ title: 'Associate Product Manager', company: 'Acme' });
  });
});
