import { z } from 'zod';
import { friendlyIssues, type ValidationResult } from '../profile/validate';

// Validators for the non-profile files in user-data/.

export const ATS_KINDS = ['greenhouse', 'lever', 'ashby', 'workable', 'smartrecruiters'] as const;
export type AtsKind = (typeof ATS_KINDS)[number];

export const CompanySchema = z.object({
  name: z.string().min(1),
  ats: z.enum(ATS_KINDS),
  slug: z.string().min(1).regex(/^[A-Za-z0-9._-]+$/, 'slug may only contain letters, digits, ".", "_" or "-"'),
  enabled: z.boolean().default(true),
});
export type Company = z.infer<typeof CompanySchema>;

export const QuerySchema = z.union([
  z.string().min(1).transform((q) => ({ q, enabled: true })),
  z.object({ q: z.string().min(1), enabled: z.boolean().default(true) }),
]);
export type SavedQuery = { q: string; enabled: boolean };

export function validateCompanies(data: unknown): ValidationResult<Company[]> {
  const res = z.array(CompanySchema).safeParse(data);
  if (!res.success) return { ok: false, errors: friendlyIssues(res.error.issues, data) };
  const warnings: string[] = [];
  const seen = new Set<string>();
  for (const c of res.data) {
    const key = `${c.ats}:${c.slug.toLowerCase()}`;
    if (seen.has(key)) warnings.push(`Duplicate entry ${key} (${c.name}); it will be fetched once.`);
    seen.add(key);
  }
  return { ok: true, value: res.data, warnings };
}

export function validateQueries(data: unknown): ValidationResult<SavedQuery[]> {
  const res = z.array(QuerySchema).safeParse(data);
  if (!res.success) return { ok: false, errors: friendlyIssues(res.error.issues, data) };
  return { ok: true, value: res.data, warnings: [] };
}

// ---- Templates -------------------------------------------------------------

export const EMAIL_PLACEHOLDERS = ['company', 'role', 'recruiter_name', 'location', 'why_fit', 'my_name'] as const;

/** Distinct `{{placeholder}}` names in a template, in order of first use. Whitespace inside braces is allowed. */
export function findPlaceholders(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g)) {
    const name = m[1]!;
    if (!out.includes(name)) out.push(name);
  }
  return out;
}

export function validateEmailTemplate(text: string): ValidationResult<string> {
  if (text.trim().length === 0) return { ok: false, errors: ['The template is empty.'] };
  const used = findPlaceholders(text);
  const known = EMAIL_PLACEHOLDERS as readonly string[];
  const unknown = used.filter((p) => !known.includes(p));
  if (unknown.length > 0) {
    return {
      ok: false,
      errors: [`Unknown placeholder(s): ${unknown.map((u) => `{{${u}}}`).join(', ')}. Allowed: ${known.map((k) => `{{${k}}}`).join(', ')}.`],
    };
  }
  const warnings: string[] = [];
  for (const p of ['company', 'role', 'why_fit']) {
    if (!used.includes(p)) warnings.push(`{{${p}}} is not used; every email will read the same for that part.`);
  }
  return { ok: true, value: text, warnings };
}

export function validateStyleNotes(text: string): ValidationResult<string> {
  if (text.trim().length === 0) return { ok: false, errors: ['The style notes are empty.'] };
  return { ok: true, value: text, warnings: [] };
}

// ---- Resume ----------------------------------------------------------------

export const MAX_RESUME_BYTES = 5 * 1024 * 1024;

export function validateResume(bytes: ArrayBuffer, name: string): ValidationResult<ArrayBuffer> {
  const head = new Uint8Array(bytes.slice(0, 5));
  const magic = String.fromCharCode(...head);
  if (magic !== '%PDF-') return { ok: false, errors: [`${name} is not a PDF (it does not start with %PDF-).`] };
  if (bytes.byteLength > MAX_RESUME_BYTES) {
    return { ok: false, errors: [`${name} is ${(bytes.byteLength / 1048576).toFixed(1)} MB; keep it under 5 MB (most forms reject larger files).`] };
  }
  return { ok: true, value: bytes, warnings: [] };
}
