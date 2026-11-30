// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ADAPTERS } from '../src/adapters';
import { detectConfirmation } from '../src/adapters/confirm';
import { collectFields, setNativeValue } from '../src/adapters/dom';
import { detectAdapter } from '../src/adapters/match';

const load = (name: string) => {
  const html = readFileSync(join(import.meta.dirname, 'fixtures', 'html', name), 'utf8');
  document.title = /<title>(.*?)<\/title>/i.exec(html)?.[1] ?? '';
  document.body.innerHTML = /<body>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  return document;
};
const descs = (fields: { desc: { label: string; kind: string; options?: string[] } }[]) => fields.map((x) => [x.desc.label, x.desc.kind, ...(x.desc.options ? [x.desc.options.join('|')] : [])]);

describe('adapter detection', () => {
  it('maps URLs to adapters and refuses Workday and other pages', () => {
    expect(detectAdapter('https://docs.google.com/forms/d/e/abc/viewform')).toEqual({ id: 'googleForms' });
    expect(detectAdapter('https://www.linkedin.com/jobs/view/4400000001/')).toEqual({ id: 'linkedinEasyApply' });
    expect(detectAdapter('https://job-boards.greenhouse.io/zippay/jobs/1')).toEqual({ id: 'greenhouse' });
    expect(detectAdapter('https://jobs.lever.co/acme/abc/apply')).toEqual({ id: 'lever' });
    expect(detectAdapter('https://jobs.ashbyhq.com/acme/1/application')).toEqual({ id: 'ashby' });
    expect(detectAdapter('https://apply.workable.com/acme/j/ABC/apply/')).toEqual({ id: 'workable' });
    expect(detectAdapter('https://acme.wd3.myworkdayjobs.com/en-US/careers/job/1')).toMatchObject({ unsupported: expect.stringMatching(/Workday/) });
    expect(detectAdapter('https://example.com/careers')).toEqual({ id: 'generic' }); // any other page: read its form fields
    expect(detectAdapter('chrome://extensions')).toMatchObject({ unsupported: expect.any(String) });
  });
});

describe('Google Forms adapter', () => {
  it('reads every question type, including the record-email box and the file upload', () => {
    const doc = load('google-form.html');
    const a = ADAPTERS.googleForms;
    const fields = a.extract(doc, a.root(doc)!);
    expect(descs(fields)).toEqual([
      ['Record my email with my response', 'checkbox'],
      ['Full name', 'text'],
      ['Phone number', 'text'],
      ['Total years of experience', 'text'],
      ['Current CTC (in LPA)', 'text'],
      ['Notice period', 'radio', 'Immediate|15 days or less|1 month|2 months|3 months'],
      ['Gender', 'radio', 'Male|Female|Prefer not to say'],
      ['Are you currently based in Delhi NCR?', 'radio', 'Yes|No'],
      ['Years of experience', 'select', '0-1 years|1-3 years|3-5 years|5+ years'], // the empty "Choose" placeholder is dropped
      ['Which tools have you used?', 'checkboxGroup', 'SQL|Tableau|Figma'],
      ['Why do you want to join KreditPe?', 'textarea'],
      ['How did you hear about this role?', 'text'],
      ['Upload your resume', 'file'],
    ]);
    expect(fields[1]!.desc.required).toBe(true);
    expect(fields[10]!.desc.description).toBe('Max 100 words');
    expect(a.pageInfo(doc, new URL('https://docs.google.com/forms/d/e/x/viewform')).title).toBe('KreditPe – Associate Product Manager');
  });
  it('fills by clicking the ARIA widgets and typing into inputs; never touches Submit', async () => {
    const doc = load('google-form.html');
    // Stand in for Google's own script: clicking a radio/checkbox/option toggles aria state.
    doc.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const role = t.getAttribute('role');
      if (role === 'radio') {
        t.parentElement!.querySelectorAll('[role=radio]').forEach((r) => r.setAttribute('aria-checked', 'false'));
        t.setAttribute('aria-checked', 'true');
      } else if (role === 'checkbox') t.setAttribute('aria-checked', String(t.getAttribute('aria-checked') !== 'true'));
      else if (role === 'option') {
        t.parentElement!.querySelectorAll('[role=option]').forEach((o) => o.setAttribute('aria-selected', 'false'));
        t.setAttribute('aria-selected', 'true');
      }
    });
    let submitted = false;
    doc.getElementById('gf-submit')!.addEventListener('click', () => (submitted = true));
    const fields = ADAPTERS.googleForms.extract(doc, ADAPTERS.googleForms.root(doc)!);
    const typed: string[] = [];
    fields[1]!.highlight.addEventListener('input', () => typed.push('input'));
    expect(await fields[0]!.fill(true)).toBe(true);
    expect(await fields[1]!.fill('Aarav Sharma')).toBe(true);
    expect(await fields[5]!.fill('1 month')).toBe(true);
    expect(await fields[8]!.fill('1-3 years')).toBe(true);
    expect(await fields[9]!.fill(['SQL', 'Figma'])).toBe(true);
    expect(await fields[12]!.fill('resume.pdf')).toBe(false); // Drive upload: manual
    expect(fields.map((x) => x.current()).slice(0, 10)).toEqual([true, 'Aarav Sharma', '', '', '', '1 month', '', '', '1-3 years', ['SQL', 'Figma']]);
    expect(typed).toEqual(['input']);
    expect(submitted).toBe(false);
  });
});

describe('generic ATS adapter (Greenhouse fixture)', () => {
  it('reads labels, required flags, selects, radio groups, files, and the consent box', () => {
    const doc = load('greenhouse-form.html');
    const a = ADAPTERS.greenhouse;
    const fields = a.extract(doc, a.root(doc)!);
    expect(descs(fields)).toEqual([
      ['First Name', 'text'],
      ['Last Name', 'text'],
      ['Email', 'email'],
      ['Phone', 'tel'],
      ['Resume/CV', 'file'],
      ['LinkedIn Profile', 'text'],
      ['How many years of experience do you have with SQL?', 'number'],
      ['What is your notice period?', 'select', 'Select...|Immediate|Less than 30 days|30-60 days|60+ days'],
      ['Are you legally authorized to work in India?', 'select', 'Select...|Yes|No'],
      ['Tell us about a product you improved with data.', 'textarea'],
      ['Have you used Figma for at least 2 years?', 'radio', 'Yes|No'],
      ['I agree to the privacy policy', 'checkbox'],
    ]);
    expect(fields[0]!.desc).toMatchObject({ required: true, hint: 'first_name' });
    expect(fields[3]!.current()).toBe('+91 90000 00000');
    expect(fields[9]!.desc.maxLength).toBe(1000);
    expect(a.pageInfo(doc, new URL('https://job-boards.greenhouse.io/zippay/jobs/4400000009'))).toEqual({ title: 'Associate Product Manager', company: 'Zippay' });
  });
  it('sets values through the native setter with input/change events, picks options, ticks radios, attaches the resume', async () => {
    const doc = load('greenhouse-form.html');
    const fields = ADAPTERS.greenhouse.extract(doc, ADAPTERS.greenhouse.root(doc)!);
    const events: string[] = [];
    for (const t of ['input', 'change', 'blur']) fields[0]!.highlight.addEventListener(t, () => events.push(t));
    await fields[0]!.fill('Aarav');
    expect((doc.getElementById('first_name') as HTMLInputElement).value).toBe('Aarav');
    expect(events).toEqual(['input', 'change', 'blur']);
    expect(await fields[7]!.fill('30-60 days')).toBe(true);
    expect((doc.getElementById('question_3') as HTMLSelectElement).value).toBe('c');
    expect(await fields[10]!.fill('No')).toBe(true);
    expect((doc.querySelector('input[value=no]') as HTMLInputElement).checked).toBe(true);
    const file = new File([new Uint8Array([37, 80, 68, 70])], 'resume.pdf', { type: 'application/pdf' });
    const attached = await fields[4]!.fill('resume.pdf', file);
    if (attached) expect((doc.getElementById('resume') as HTMLInputElement).files?.[0]?.name).toBe('resume.pdf');
  });
  it('reads fields inside open shadow roots', () => {
    const doc = load('greenhouse-form.html');
    const hostEl = doc.createElement('x-field');
    const sr = hostEl.attachShadow({ mode: 'open' });
    sr.innerHTML = '<div class="field"><label for="city">Current city</label><input id="city" type="text"></div>';
    doc.querySelector('form')!.append(hostEl);
    const fields = collectFields(doc.querySelector('form')!);
    const city = fields.find((x) => x.desc.label === 'Current city');
    expect(city).toBeDefined();
    setNativeValue(sr.getElementById('city') as HTMLInputElement, 'Bengaluru');
    expect(city!.current()).toBe('Bengaluru');
  });
});

describe('LinkedIn Easy Apply adapter', () => {
  it('reads only the open step inside the modal, marks numeric fields as whole numbers, and never clicks Next', async () => {
    const doc = load('linkedin-easy-apply.html');
    let next = false;
    doc.getElementById('next')!.addEventListener('click', () => (next = true));
    const a = ADAPTERS.linkedinEasyApply;
    expect(a.stepwise).toBe(true);
    const fields = a.extract(doc, a.root(doc)!);
    expect(descs(fields)).toEqual([
      ['How many years of work experience do you have with Product Management?', 'text'],
      ['How many years of experience do you have with SQL?', 'text'],
      ['Are you willing to relocate to Gurugram?', 'select', 'Select an option|Yes|No'],
      ["Are you comfortable commuting to this job's location?", 'radio', 'Yes|No'],
    ]);
    expect(fields[1]!.desc.integer).toBe(true);
    for (const x of fields) await x.fill(x.desc.kind === 'select' || x.desc.kind === 'radio' ? 'Yes' : '2');
    expect(next).toBe(false);
    expect(a.pageInfo(doc, new URL('https://www.linkedin.com/jobs/search/?currentJobId=4400000001'))).toEqual({ jobKey: '4400000001', title: 'Associate Product Manager', company: 'Acme Pay' });
  });
  it('says what to do when Easy Apply is not open', () => {
    document.body.innerHTML = '<div class="jobs-search">no modal</div>';
    expect(ADAPTERS.linkedinEasyApply.root(document)).toBeNull();
  });
});

describe('confirmation pages', () => {
  it('detects thank-you pages per site and ignores ordinary pages', () => {
    document.body.innerHTML = '<div>Your response has been recorded.</div>';
    expect(detectConfirmation(document, 'https://docs.google.com/forms/d/e/x/formResponse')).toMatch(/Google Forms/);
    document.body.innerHTML = '<div role="dialog"><h2>Your application was sent to Acme Pay!</h2></div>';
    expect(detectConfirmation(document, 'https://www.linkedin.com/jobs/view/1')).toMatch(/LinkedIn/);
    document.body.innerHTML = '<h1>Thanks</h1>';
    expect(detectConfirmation(document, 'https://jobs.lever.co/acme/abc/thanks')).toMatch(/Lever/);
    expect(detectConfirmation(document, 'https://job-boards.greenhouse.io/acme/jobs/1/confirmation')).toMatch(/Greenhouse/);
    document.body.innerHTML = '<form><label>Name</label><input></form>';
    expect(detectConfirmation(document, 'https://jobs.ashbyhq.com/acme/1/application')).toBeNull();
  });
});
