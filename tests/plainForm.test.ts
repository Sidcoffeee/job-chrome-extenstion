import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { emptyProfileForm, fillFromText, parseEducation, parseNoticeDays, parseSkills, profileFromForm, profileToForm } from '../src/profile/plainForm';
import { ProfileSchema } from '../src/profile/schema';

const fixture = ProfileSchema.parse(JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'user-data', 'profile.json'), 'utf8')));

describe('plain-text profile form', () => {
  it('parses skills, education and notice period written naturally', () => {
    expect(parseSkills('SQL - 3\nFigma, 1.5 years\nA/B testing: 2\nPython (4 yrs)\n• Excel 5+').skills).toEqual([
      { name: 'SQL', years: 3 },
      { name: 'Figma', years: 1.5 },
      { name: 'A/B testing', years: 2 },
      { name: 'Python', years: 4 },
      { name: 'Excel', years: 5 },
    ]);
    expect(parseSkills('Jira').errors[0]).toMatch(/needs years/);
    expect(parseEducation('B.Tech, IIT Delhi, 2021\nMBA | IIM Lucknow').education).toEqual([
      { degree: 'B.Tech', institution: 'IIT Delhi', year: 2021 },
      { degree: 'MBA', institution: 'IIM Lucknow' },
    ]);
    expect([parseNoticeDays('30 days'), parseNoticeDays('2 months'), parseNoticeDays('Immediate'), parseNoticeDays('')]).toEqual([30, 60, 0, null]);
  });

  it('round-trips a stored profile through the form', () => {
    const v = profileFromForm(profileToForm(fixture));
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.value).toEqual(fixture);
  });

  it('reports problems with field names, not JSON paths', () => {
    const v = profileFromForm({ ...emptyProfileForm(), name: 'A', phone: 'abc', email: 'nope', yearsOfExperience: 'lots' });
    expect(v.ok).toBe(false);
    if (!v.ok) {
      expect(v.errors.join('\n')).toMatch(/Years of experience: "lots" is not a number/);
      expect(v.errors.join('\n')).toMatch(/^Phone: /m);
      expect(v.errors.join('\n')).toMatch(/^Achievements: /m);
    }
  });

  it('fills the form from pasted "Label: value" text, including lists and stories', () => {
    const text = `Name: Aarav Sharma
Phone: +91 98765 43210
Email: aarav@example.com
City: Bengaluru
Company: PaySetu
Role: Product Analyst
Experience: 2.5 years
Current CTC: 12 LPA
Notice period: 2 months
LinkedIn: linkedin.com/in/aarav
Remote: yes
Skills:
- SQL - 3
- Figma - 1
Education: B.Tech, IIT Delhi, 2021

Achievement: Checkout revamp
Action: Redesigned the flow
Result: More completions
Metrics: +18% conversion
Tags: growth, payments
Achievement: Support bot
Action: Built an FAQ bot
Result: Fewer tickets
Achievement: Pricing page
Action: Rewrote it
Result: More signups`;
    const { form, filled } = fillFromText(text, emptyProfileForm());
    expect(filled).toEqual(expect.arrayContaining(['name', 'skills', 'achievements', 'remoteOk']));
    expect(form.skills).toBe('SQL - 3\nFigma - 1');
    expect(form.achievements.map((a) => a.title)).toEqual(['Checkout revamp', 'Support bot', 'Pricing page']);
    const v = profileFromForm(form);
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.value).toMatchObject({ yearsOfExperience: 2.5, currentCtcLpa: 12, noticePeriodDays: 60, linkedinUrl: 'https://linkedin.com/in/aarav', relocation: { remoteOk: true } });
      expect(v.value.achievements[0]).toMatchObject({ metrics: ['+18% conversion'], tags: ['growth', 'payments'] });
    }
  });
});
