import type { FormFillMeta } from '../db/repo';
import type { Run } from '../db/types';
import type { FormAnswerResult } from '../forms/service';
import type { FieldDescriptor, PageInfo } from '../forms/types';
import type { CapturedPost } from '../parsers/postParser';
import type { CaptureResult } from '../sources/posts';
import type { GoogleSearchResult, RawJob } from '../sources/types';
import type { SourceId } from './settings';

// Messages between extension pages, content scripts, the service worker, and the offscreen runner.

export type ToBackground =
  | { type: 'run-now' }
  | { type: 'reschedule' }
  | { type: 'sync-content-scripts' }
  | { type: 'run-finished'; runId: number; newCount: number }
  | { type: 'captured'; posts: CapturedPost[]; jobs: RawJob[] }
  | { type: 'google-search'; q: string; recent?: boolean }
  // Company research (from the dashboard)
  | { type: 'research-company'; name: string }
  // Form assistant
  | { type: 'fill-tab'; tabId: number }
  | { type: 'form-answer'; page: PageInfo; fields: FieldDescriptor[] }
  | { type: 'form-filled'; jobId: number; meta: FormFillMeta }
  | { type: 'form-confirmed'; jobId: number; how: string; url: string }
  | { type: 'save-answers'; entries: { question: string; answer: string }[] }
  | { type: 'open-resume' }
  | { type: 'open-job'; jobId: number; url: string }
  // Email from the open page
  | { type: 'draft-tab'; tabId: number }
  | { type: 'email-from-post'; post: CapturedPost; recruiterName?: string }
  | { type: 'email-copied'; jobId: number; subject: string; body: string; to?: string }
  | { type: 'email-sent'; jobId: number; to?: string };

export type ToOffscreen =
  | { target: 'offscreen'; type: 'run'; trigger: Run['trigger']; enabledSources: SourceId[] }
  | { target: 'offscreen'; type: 'ingest-captured'; posts: CapturedPost[]; jobs: RawJob[] }
  | { target: 'offscreen'; type: 'answer-form'; page: PageInfo; fields: FieldDescriptor[]; linkedJobId?: number }
  | { target: 'offscreen'; type: 'email-from-post'; post: CapturedPost; recruiterName?: string }
  | { target: 'offscreen'; type: 'research-company'; name: string };

export type RunNowResponse = { ok: true; started: boolean; reason?: string } | { ok: false; error: string };
export type CapturedResponse = ({ ok: true } & CaptureResult) | { ok: false; error: string };
export type GoogleSearchResponse = GoogleSearchResult;
export type FormAnswerResponse = ({ ok: true } & FormAnswerResult) | { ok: false; error: string };
export type FillTabResponse = { ok: true } | { ok: false; error: string };

/** True inside a real extension context (false in the http preview / tests). */
export const hasExtensionApi = () => typeof chrome !== 'undefined' && !!chrome.runtime?.id;

export async function requestRunNow(): Promise<RunNowResponse> {
  if (!hasExtensionApi()) return { ok: false, error: 'Not running as an extension.' };
  return (await chrome.runtime.sendMessage({ type: 'run-now' } satisfies ToBackground)) as RunNowResponse;
}

function fireAndForget(msg: ToBackground) {
  if (hasExtensionApi()) void chrome.runtime.sendMessage(msg).catch(() => undefined);
}
export const notifyReschedule = () => fireAndForget({ type: 'reschedule' });
export const notifyContentScripts = () => fireAndForget({ type: 'sync-content-scripts' });

/** Open a job's apply page in a tab the extension remembers, so a later "Fill this page" there is tracked on this job. */
export async function openJobPage(jobId: number, url: string) {
  if (hasExtensionApi()) await chrome.runtime.sendMessage({ type: 'open-job', jobId, url } satisfies ToBackground);
  else window.open(url, '_blank', 'noreferrer');
}
