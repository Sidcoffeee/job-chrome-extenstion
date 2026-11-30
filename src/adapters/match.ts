import type { AdapterId } from '../forms/types';

// URL → adapter. Pure, so the popup can say what it will do before injecting anything.

export type Detected = { id: AdapterId } | { unsupported: string };

export function detectAdapter(href: string): Detected {
  let u: URL;
  try {
    u = new URL(href);
  } catch {
    return { unsupported: 'Not a web page.' };
  }
  const h = u.hostname.toLowerCase();
  if (/(^|\.)myworkdayjobs\.com$|(^|\.)workday\.com$|(^|\.)myworkday\.com$/.test(h)) return { unsupported: 'Workday forms are not supported (skipped on purpose). Fill this one yourself.' };
  if (h === 'docs.google.com' && /^\/forms\//.test(u.pathname)) return { id: 'googleForms' };
  if (h === 'www.linkedin.com' && /^\/jobs(\/|$)/.test(u.pathname)) return { id: 'linkedinEasyApply' };
  if (/^(boards|job-boards)(\.eu)?\.greenhouse\.io$/.test(h)) return { id: 'greenhouse' };
  if (/^jobs(\.eu)?\.lever\.co$/.test(h)) return { id: 'lever' };
  if (h === 'jobs.ashbyhq.com') return { id: 'ashby' };
  if (h === 'apply.workable.com') return { id: 'workable' };
  if (!/^https?:$/.test(u.protocol)) return { unsupported: 'This is not a web page JobHunter can fill.' };
  // Any other web page: read whatever form fields it has.
  return { id: 'generic' };
}
