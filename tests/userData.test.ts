import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { findPlaceholders, validateCompanies, validateEmailTemplate, validateQueries, validateResume } from '../src/lib/userData';

const fx = (name: string) => new URL(`./fixtures/user-data/${name}`, import.meta.url);

describe('email template', () => {
  it('finds placeholders once each, tolerating spaces', () => {
    expect(findPlaceholders('Hi {{ recruiter_name }}, {{role}} at {{company}} / {{role}}')).toEqual(['recruiter_name', 'role', 'company']);
  });
  it('accepts the dummy template', () => {
    const r = validateEmailTemplate(readFileSync(fx('email-template.md'), 'utf8'));
    expect(r).toMatchObject({ ok: true, warnings: [] });
  });
  it('rejects unknown placeholders and names the allowed ones', () => {
    const r = validateEmailTemplate('Hi {{recruiter}}, {{role}}');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toMatch(/Unknown placeholder\(s\): \{\{recruiter\}\}.*\{\{recruiter_name\}\}/);
  });
});

describe('companies and queries', () => {
  it('accepts the dummy files and defaults enabled=true', () => {
    const c = validateCompanies(JSON.parse(readFileSync(fx('companies.json'), 'utf8')));
    expect(c.ok && c.value.map((x) => x.enabled)).toEqual([true, true, false]);
    const q = validateQueries(JSON.parse(readFileSync(fx('queries.json'), 'utf8')));
    expect(q.ok && q.value[0]).toEqual({ q: expect.stringContaining('Associate Product Manager'), enabled: true });
  });
  it('rejects an unknown ATS and warns on duplicates', () => {
    const bad = validateCompanies([{ name: 'X', ats: 'workday', slug: 'x' }]);
    expect(bad.ok).toBe(false);
    const dup = validateCompanies([
      { name: 'A', ats: 'lever', slug: 'acme' },
      { name: 'A again', ats: 'lever', slug: 'ACME' },
    ]);
    expect(dup.ok && dup.warnings[0]).toMatch(/Duplicate entry lever:acme/);
  });
});

describe('resume', () => {
  it('accepts a PDF and rejects other bytes', () => {
    const pdf = readFileSync(fx('resume.pdf'));
    expect(validateResume(pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength), 'resume.pdf').ok).toBe(true);
    expect(validateResume(new TextEncoder().encode('hello').buffer, 'resume.docx').ok).toBe(false);
  });
});
