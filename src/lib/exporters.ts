import type { Job } from '../db/types';
import { formatExperience } from './filters';

const CSV_COLUMNS: [string, (j: Job) => unknown][] = [
  ['score', (j) => j.score],
  ['title', (j) => j.title],
  ['company', (j) => j.company],
  ['location', (j) => j.location],
  ['experience', (j) => formatExperience(j)],
  ['source', (j) => j.source],
  ['found_at', (j) => new Date(j.foundAt).toISOString()],
  ['apply_method', (j) => j.applyMethod],
  ['status', (j) => j.status],
  ['last_event', (j) => j.lastEventType ?? ''],
  ['last_event_at', (j) => (j.lastEventAt ? new Date(j.lastEventAt).toISOString() : '')],
  ['url', (j) => j.canonicalUrl ?? ''],
  ['apply_url', (j) => j.applyUrl ?? ''],
  ['apply_email', (j) => j.applyEmail ?? ''],
  ['score_reasons', (j) => j.scoreReasons.join('; ')],
];

/** RFC 4180 quoting, plus a leading apostrophe on cells that spreadsheet apps would run as formulas. */
export function csvCell(v: unknown): string {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function jobsToCsv(jobs: Job[]): string {
  const header = CSV_COLUMNS.map(([h]) => h).join(',');
  const rows = jobs.map((j) => CSV_COLUMNS.map(([, get]) => csvCell(get(j))).join(','));
  return [header, ...rows].join('\r\n') + '\r\n';
}

/** Browser-only: save text as a file via a temporary object URL (no downloads permission needed). */
export function downloadText(filename: string, text: string, mime: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
}
