// "Draft email from this page": the post you are looking at → parsed job (saved and tracked) → recruiter email text.
// Runs in the offscreen document (database + LLM). Nothing is sent; you copy the text.

import { addFoundJob, getSettings } from '../db/repo';
import type { JobHunterDB } from '../db/schema';
import type { Job } from '../db/types';
import type { LLMProvider } from '../llm/types';
import { canonicalizeUrl, dedupeKey } from '../parsers/dedupe';
import { parsePost, type CapturedPost } from '../parsers/postParser';
import { evaluateJob } from '../parsers/scorer';
import { draftEmail } from './email';

export interface EmailFromPostResult {
  jobId: number;
  job: { title: string; company: string; location: string };
  to?: string;
  /** Every email address in the post (the first is used as To). */
  emails: string[];
  subject: string;
  body: string;
  note?: string;
  isNewJob: boolean;
}

/** "Priya Kapoor" → "Priya"; nothing for pages without an author. */
export const firstName = (author?: string) => author?.trim().split(/\s+/)[0]?.replace(/[^\p{L}'-]/gu, '') || undefined;

export async function draftEmailFromPost(db: JobHunterDB, post: CapturedPost, llm: LLMProvider, recruiterName?: string, now = Date.now()): Promise<EmailFromPostResult> {
  const [settings, profileRec, template] = await Promise.all([getSettings(db), db.profile.get('me'), db.files.get('emailTemplate')]);
  if (!profileRec) throw new Error('Import your profile first (Settings → Import your data).');
  const parsed = parsePost(post, settings.criteria);
  const url = canonicalizeUrl(post.url);
  let job: Job | undefined = await db.jobs.where('canonicalUrl').equals(url).first();
  let isNewJob = false;
  if (!job) {
    // You picked this post yourself, so it is saved even if it misses your criteria (the score says how well it fits).
    const title = parsed.title ?? 'Role from post';
    const company = parsed.company ?? (post.author ? `${post.author} (poster)` : new URL(post.url).hostname.replace(/^www\./, ''));
    const location = parsed.location ?? '';
    const ev = evaluateJob({ title, location, text: post.text, postedAt: post.postedAt }, settings.criteria, now);
    const id = await addFoundJob(db, {
      canonicalUrl: url,
      dedupeKey: dedupeKey(company, title, location),
      title,
      company,
      location,
      expMin: parsed.expMin ?? ev.expMin,
      expMax: parsed.expMax ?? ev.expMax,
      source: 'email-assistant',
      applyMethod: parsed.applyEmail ? 'email' : parsed.applyMethod,
      applyEmail: parsed.applyEmail,
      applyUrl: parsed.applyUrl,
      rawText: [post.author && `Author: ${post.author}${post.authorHeadline ? ` — ${post.authorHeadline}` : ''}`, post.text].filter(Boolean).join('\n\n'),
      description: post.text,
      postedAt: post.postedAt,
      foundAt: now,
      score: ev.score,
      scoreReasons: ['Saved from a post you opened (Draft email from this page)', ...ev.reasons, ...(ev.accept ? [] : [`Outside your criteria: ${ev.rejectReason ?? 'see reasons'}`])],
    });
    job = id != null ? await db.jobs.get(id) : await db.jobs.where('dedupeKey').equals(dedupeKey(company, title, location)).first();
    isNewJob = id != null;
  }
  if (!job) throw new Error('could not save the job for this post');
  const d = await draftEmail({ profile: profileRec.data, job, template: template?.text, recruiterName: recruiterName || firstName(post.author), llm });
  return {
    jobId: job.id!,
    job: { title: job.title, company: job.company, location: job.location },
    to: job.applyEmail ?? parsed.applyEmail,
    emails: parsed.emails,
    subject: d.subject,
    body: d.body,
    note: [parsed.title ? undefined : 'No role title found in the text: check the email.', d.note].filter(Boolean).join(' ') || undefined,
    isNewJob,
  };
}
