import type { z } from 'zod';
import { ProfileSchema, type Profile } from './schema';

export type ValidationResult<T> = { ok: true; value: T; warnings: string[] } | { ok: false; errors: string[] };

function getAt(data: unknown, path: PropertyKey[]): unknown {
  let cur: unknown = data;
  for (const key of path) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<PropertyKey, unknown>)[key];
  }
  return cur;
}

function formatPath(path: PropertyKey[]): string {
  if (path.length === 0) return '(root)';
  return path
    .map((p, i) => (typeof p === 'number' ? `[${p}]` : i === 0 ? String(p) : `.${String(p)}`))
    .join('');
}

function preview(v: unknown): string {
  const s = JSON.stringify(v);
  if (s === undefined) return String(v);
  return s.length > 40 ? `${s.slice(0, 37)}...` : s;
}

/** Turns Zod issues into one plain-English line each, e.g. `phone: should look like a phone number (got "abc")`. */
export function friendlyIssues(issues: z.core.$ZodIssue[], data: unknown): string[] {
  return issues.map((issue) => {
    const where = formatPath(issue.path);
    const actual = getAt(data, issue.path);
    if (issue.code === 'invalid_type') {
      if (actual === undefined) return `${where}: is missing (expected ${issue.expected})`;
      const got = actual === null ? 'null' : Array.isArray(actual) ? 'a list' : typeof actual;
      return `${where}: should be ${article(issue.expected)}, got ${got} ${preview(actual)}`;
    }
    if (issue.code === 'too_small' && issue.origin === 'string') return `${where}: must not be empty`;
    if (issue.code === 'too_small' && issue.origin === 'number') return `${where}: must be at least ${String(issue.minimum)}`;
    if (issue.code === 'unrecognized_keys') return `${where}: unknown field(s) ${issue.keys.join(', ')}`;
    const suffix = actual !== undefined && typeof actual !== 'object' ? ` (got ${preview(actual)})` : '';
    return `${where}: ${issue.message}${suffix}`;
  });
}

function article(t: string): string {
  if (t === 'array') return 'a list';
  if (t === 'object') return 'an object';
  return /^[aeiou]/.test(t) ? `an ${t}` : `a ${t}`;
}

/** Validate a parsed profile.json. Never throws. */
export function validateProfile(data: unknown): ValidationResult<Profile> {
  const res = ProfileSchema.safeParse(data);
  if (!res.success) return { ok: false, errors: friendlyIssues(res.error.issues, data) };
  const p = res.data;
  const warnings: string[] = [];
  const blank = (label: string, v: unknown) => {
    if (v === null || v === undefined) warnings.push(`${label} is blank: form fields asking for it will be left yellow.`);
  };
  blank('currentCtcLpa', p.currentCtcLpa);
  blank('expectedCtcLpa', p.expectedCtcLpa);
  blank('noticePeriodDays', p.noticePeriodDays);
  blank('gender', p.gender);
  blank('relocation.willingToRelocate', p.relocation.willingToRelocate);
  if (!p.linkedinUrl) warnings.push('linkedinUrl is missing: LinkedIn URL fields will be left yellow.');
  if (p.skills.length === 0) warnings.push('skills is empty: "years of experience with X" questions will be left yellow.');
  return { ok: true, value: p, warnings };
}

/** Parse JSON text with a friendly error that names the line. */
export function parseJsonText(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const lc = /line (\d+) column (\d+)/.exec(msg);
    if (lc) return { ok: false, error: `Not valid JSON at line ${lc[1]}, column ${lc[2]}: ${msg.replace(/\s*\(line \d+ column \d+\)/, '')}` };
    const m = /position (\d+)/.exec(msg);
    if (m) {
      const pos = Number(m[1]);
      const line = text.slice(0, pos).split('\n').length;
      return { ok: false, error: `Not valid JSON near line ${line}: ${msg}` };
    }
    return { ok: false, error: `Not valid JSON: ${msg}` };
  }
}
