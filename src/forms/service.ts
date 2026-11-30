// Offscreen-side form service: finds (or starts tracking) the job for a page, gathers profile / answer bank /
// files, runs the answer engine and caches new answers.

import { toBase64 } from '../db/backup';
import { addFoundJob, getSettings, logEvent, saveAnswers } from '../db/repo';
import type { JobHunterDB } from '../db/schema';
import type { ApplyMethod, Job } from '../db/types';
import type { LLMProvider } from '../llm/types';
import { canonicalizeUrl, dedupeKey } from '../parsers/dedupe';
import { answerFields } from './engine';
import type { AdapterId, FieldAnswer, FieldDescriptor, PageInfo } from './types';

/** Adapters that can put the resume into a file input. Google Forms uploads go through Google Drive; LinkedIn keeps its own resume list. */
export const CAN_ATTACH: Record<AdapterId, boolean> = { googleForms: false, linkedinEasyApply: false, greenhouse: true, lever: true, ashby: true, workable: true, generic: true };

const APPLY_METHOD: Record<AdapterId, ApplyMethod> = { googleForms: 'form_link', linkedinEasyApply: 'other', greenhouse: 'ats', lever: 'ats', ashby: 'ats', workable: 'ats', generic: 'other' };

/** The posting URL a form page belongs to: ".../apply", ".../application" and Google Forms view suffixes removed. */
export function postingUrl(page: Pick<PageInfo, 'url' | 'adapter' | 'jobKey'>): string {
  if (page.adapter === 'linkedinEasyApply' && page.jobKey) return `https://www.linkedin.com/jobs/view/${page.jobKey}`;
  let u = canonicalizeUrl(page.url);
  if (page.adapter === 'googleForms') {
    const id = /\/forms\/d\/(?:e\/)?([^/]+)/.exec(u)?.[1];
    return id ? `https://docs.google.com/forms/d/e/${id}/viewform` : u.replace(/\?.*$/, '');
  }
  u = u.replace(/\?.*$/, '');
  return u.replace(/\/(apply|application|thanks|confirmation)$/, '');
}

export async function findJobForPage(db: JobHunterDB, page: PageInfo): Promise<Job | undefined> {
  const posting = postingUrl(page);
  const byUrl = await db.jobs.where('canonicalUrl').equals(posting).first();
  if (byUrl) return byUrl;
  const formId = page.adapter === 'googleForms' ? /\/forms\/d\/(?:e\/)?([^/]+)/.exec(page.url)?.[1] : undefined;
  return db.jobs
    .filter((j) => {
      const urls = [j.applyUrl, j.canonicalUrl].filter(Boolean).map((x) => canonicalizeUrl(x!).replace(/\?.*$/, '').replace(/\/(apply|application)$/, ''));
      return urls.includes(posting) || (!!formId && urls.some((x) => x.includes(formId)));
    })
    .first();
}

/** The job this page belongs to; starts tracking it if it was never found by discovery. */
export async function ensureJobForPage(db: JobHunterDB, page: PageInfo, now = Date.now()): Promise<Job> {
  const found = await findJobForPage(db, page);
  if (found) return found;
  const title = page.title?.trim() || 'Application form';
  const company = page.company?.trim() || (page.adapter === 'googleForms' ? 'Unknown company' : new URL(page.url).hostname.replace(/^www\./, ''));
  const posting = postingUrl(page);
  const id = await addFoundJob(db, {
    canonicalUrl: posting,
    dedupeKey: dedupeKey(company, title, ''),
    title,
    company,
    location: '',
    source: 'form-assistant',
    applyMethod: APPLY_METHOD[page.adapter],
    applyUrl: page.url,
    foundAt: now,
    score: 0,
    scoreReasons: ['Added by the form assistant when you filled this page (not found by discovery)'],
  });
  const job = id != null ? await db.jobs.get(id) : await db.jobs.where('dedupeKey').equals(dedupeKey(company, title, '')).first();
  if (!job) throw new Error('could not record the job for this page');
  return job;
}

export interface FormAnswerResult {
  jobId: number;
  job: { title: string; company: string };
  answers: FieldAnswer[];
  coverLetter?: string;
  resume?: { name: string; mimeType: string; base64: string };
  llmNote?: string;
  savedToBank: number;
  resumeLink?: string;
}

/** Short links (lnkd.in, forms.gle…) are resolved by opening them; the page they land on is recorded on the job. */
const SHORT_LINK = /^https?:\/\/(lnkd\.in|forms\.gle|bit\.ly|t\.co|tinyurl\.com)\//i;

export async function answerForm(db: JobHunterDB, page: PageInfo, fields: FieldDescriptor[], llm: LLMProvider, linkedJobId?: number): Promise<FormAnswerResult> {
  const linked = linkedJobId != null ? await db.jobs.get(linkedJobId) : undefined;
  const job = linked ?? (await ensureJobForPage(db, page));
  if (linked && (!linked.applyUrl || SHORT_LINK.test(linked.applyUrl)) && linked.applyUrl !== page.url) {
    await db.jobs.update(linked.id!, { applyUrl: page.url });
    await logEvent(db, linked.id!, 'note', { text: `Apply link resolved: ${linked.applyUrl ?? '(none)'} → ${page.url}` });
  }
  const [settings, profileRec, bank, style, resume] = await Promise.all([getSettings(db), db.profile.get('me'), db.answers.toArray(), db.files.get('coverLetterStyle'), db.files.get('resume')]);
  const canAttach = CAN_ATTACH[page.adapter];
  const out = await answerFields({
    fields,
    profile: profileRec?.data ?? null,
    bank,
    llm,
    job: { title: job.title, company: job.company, description: job.description ?? job.rawText },
    coverLetterStyle: style?.text,
    resumeName: resume?.name,
    resumeLink: settings.form.resumeLink || undefined,
    canAttach,
    wordLimit: settings.form.wordLimit,
    generateCoverLetter: settings.form.coverLetters,
  });
  const savedToBank = out.toBank.length ? await saveAnswers(db, out.toBank) : 0;
  const wantsFile = out.answers.some((a) => a.source === 'resume');
  return {
    jobId: job.id!,
    job: { title: job.title, company: job.company },
    answers: out.answers,
    coverLetter: out.coverLetter,
    resume: wantsFile && resume?.data ? { name: resume.name, mimeType: resume.mimeType, base64: toBase64(resume.data) } : undefined,
    llmNote: out.llmNote,
    savedToBank,
    resumeLink: settings.form.resumeLink || undefined,
  };
}
