// Shared data model. All timestamps are epoch milliseconds.

export const JOB_STATUSES = [
  'found',
  'saved',
  'form_filled',
  'email_drafted',
  'applied',
  'failed',
  'skipped',
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const APPLY_METHODS = ['ats', 'email', 'form_link', 'other'] as const;
export type ApplyMethod = (typeof APPLY_METHODS)[number];

export const EVENT_TYPES = [
  'found',
  'opened',
  'form_filled',
  'email_drafted',
  'applied',
  'failed',
  'skipped',
  'status_changed',
  'note',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const FAILURE_REASONS = ['unsupported_form', 'upload_needed', 'error', 'other'] as const;
export type FailureReason = (typeof FAILURE_REASONS)[number];

export interface Job {
  id?: number;
  /** Canonical URL of the posting (or the post that announced it). Unique when present. */
  canonicalUrl?: string;
  /** company|normalized title|location, used for the second dedupe pass. */
  dedupeKey: string;
  title: string;
  company: string;
  location: string;
  expMin?: number | null;
  expMax?: number | null;
  source: string;
  applyMethod: ApplyMethod;
  applyUrl?: string;
  applyEmail?: string;
  rawText?: string;
  /** Job description as plain text (for scoring audit now, LLM answers later). */
  description?: string;
  postedAt?: number;
  foundAt: number;
  score: number;
  scoreReasons: string[];
  status: JobStatus;
  /** Denormalised from the latest event so the table can sort/filter cheaply. */
  lastEventType?: EventType;
  lastEventAt?: number;
}

export interface JobEvent {
  id?: number;
  jobId: number;
  type: EventType;
  ts: number;
  meta?: Record<string, unknown>;
}

export interface Answer {
  id?: number;
  questionNormalized: string;
  question: string;
  answer: string;
  source: 'profile' | 'llm' | 'manual';
  updatedAt: number;
}

export interface SourceRunResult {
  source: string;
  /** Postings fetched before filtering (optional for older runs). */
  fetched?: number;
  /** Postings that matched the criteria. */
  found: number;
  newCount: number;
  error?: string;
  /** e.g. CAPTCHA, 429/403: the source is paused until the user looks at it. */
  needsAttention?: boolean;
}

export interface RunTask {
  key: string;
  source: string;
  label: string;
  status: 'pending' | 'done' | 'error' | 'skipped';
  fetched: number;
  found: number;
  newCount: number;
  error?: string;
  needsAttention?: boolean;
}

export interface Run {
  id?: number;
  startedAt: number;
  finishedAt?: number;
  trigger: 'alarm' | 'startup' | 'manual';
  status: 'running' | 'ok' | 'partial' | 'failed';
  /** Per-source summary (aggregated from tasks). */
  sources: SourceRunResult[];
  /** Resumable work list; a run interrupted by the browser closing continues from the first pending task. */
  tasks?: RunTask[];
}

export const FILE_IDS = ['resume', 'emailTemplate', 'coverLetterStyle'] as const;
export type FileId = (typeof FILE_IDS)[number];

export interface StoredFile {
  id: FileId;
  name: string;
  mimeType: string;
  size: number;
  importedAt: number;
  /** Binary files (resume.pdf). Stored as ArrayBuffer so it clones everywhere. */
  data?: ArrayBuffer;
  /** Text files (templates). */
  text?: string;
}

export interface ProfileRecord {
  id: 'me';
  importedAt: number;
  data: import('../profile/schema').Profile;
}

/** Posts already classified (accepted or not), so a post is never sent to the LLM twice. */
export interface SeenPost {
  key: string;
  ts: number;
  verdict: 'accepted' | 'rejected';
  reason: string;
  source: string;
}

export interface SettingRecord {
  key: string;
  value: unknown;
}
