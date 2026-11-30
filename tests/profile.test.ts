import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseJsonText, validateProfile } from '../src/profile/validate';

const dummy = JSON.parse(readFileSync(new URL('./fixtures/user-data/profile.json', import.meta.url), 'utf8'));

describe('validateProfile', () => {
  it('accepts the dummy profile and warns about blank sensitive fields', () => {
    const r = validateProfile(dummy);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.relocation.hybridOk).toBe(true);
    expect(r.warnings.some((w) => w.startsWith('gender is blank'))).toBe(true);
  });

  it('gives one friendly line per problem, with the path', () => {
    const { name: _n, ...noName } = dummy;
    const r = validateProfile({ ...noName, phone: 'abc', yearsOfExperience: 'two', achievements: [] });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toContain('name: is missing (expected string)');
    expect(r.errors.find((e) => e.startsWith('phone:'))).toMatch(/phone number.*got "abc"/);
    expect(r.errors.find((e) => e.startsWith('yearsOfExperience:'))).toMatch(/should be a number, got string/);
    expect(r.errors.find((e) => e.startsWith('achievements:'))).toMatch(/at least 3/);
  });

  it('points at nested array items', () => {
    const bad = structuredClone(dummy);
    bad.skills[1].years = -1;
    const r = validateProfile(bad);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toMatch(/^skills\[1\]\.years: must be at least 0/);
  });
});

describe('parseJsonText', () => {
  it('reports the line of a syntax error', () => {
    const r = parseJsonText('{\n  "a": 1\n  "b": 2\n}');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/^Not valid JSON (at|near) line 3/);
    const r2 = parseJsonText('{"a": ');
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.error).toMatch(/^Not valid JSON/);
  });
});
