// Google Forms. Questions are [role=listitem] blocks with a [role=heading] title; radios, checkboxes and
// dropdowns are ARIA widgets (div[role=radio] etc.), not native inputs, so they are set by clicking.
// File-upload questions go through Google Drive: highlighted for you to attach manually.

import { clean, ownText, setNativeValue, type ExtractedField } from './dom';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const isChecked = (el: Element) => el.getAttribute('aria-checked') === 'true';

function headingOf(item: Element): { label: string; required: boolean; description?: string } {
  const h = item.querySelector('[role="heading"]');
  const raw = ownText(h);
  const required = /\*\s*$/.test(h?.textContent?.trim() ?? '') || !!item.querySelector('[aria-label="Required question"]');
  // Help text ("Max 100 words") is whatever text the item has besides the title, for text questions.
  const rest = item.querySelector('[role="radio"], [role="checkbox"], [role="listbox"]') ? '' : clean(ownText(item).replace(raw, '').trim().replace(/^\*\s*/, ''));
  return { label: raw, required, ...(rest && rest.length < 300 ? { description: rest } : {}) };
}

export function collectGoogleForm(doc: Document): ExtractedField[] {
  const out: ExtractedField[] = [];
  let n = 0;
  const id = () => `g${n++}`;

  // "Record <email> as the email to be included with my response" (forms that collect verified emails).
  const record = Array.from(doc.querySelectorAll<HTMLElement>('[role="checkbox"]')).find((c) => /^record\b|as the email to be included/i.test(c.getAttribute('aria-label') ?? '') && !c.closest('[role="listitem"]'));
  if (record) {
    out.push({
      desc: { id: id(), label: 'Record my email with my response', kind: 'checkbox', required: true, hint: 'recordEmail' },
      highlight: (record.parentElement ?? record) as HTMLElement,
      current: () => isChecked(record),
      fill: async (v) => {
        if ((v === true) !== isChecked(record)) record.click();
        return true;
      },
    });
  }

  for (const item of Array.from(doc.querySelectorAll<HTMLElement>('[role="listitem"]'))) {
    if (!item.querySelector('[role="heading"]')) continue;
    const { label, required, description } = headingOf(item);
    if (!label) continue;
    const base = { label, required, ...(description ? { description } : {}) };

    const text = item.querySelector<HTMLInputElement | HTMLTextAreaElement>('textarea, input[type="text"], input[type="email"], input[type="url"], input[type="number"], input[type="tel"], input[type="date"]');
    const radios = Array.from(item.querySelectorAll<HTMLElement>('[role="radio"]'));
    const checks = Array.from(item.querySelectorAll<HTMLElement>('[role="checkbox"]'));
    const listbox = item.querySelector<HTMLElement>('[role="listbox"]');
    const upload = Array.from(item.querySelectorAll('[role="button"], button')).find((b) => /add file|upload|browse/i.test(`${b.textContent} ${b.getAttribute('aria-label') ?? ''}`));

    if (radios.length) {
      const options = radios.map((r) => clean(r.getAttribute('data-value') ?? r.getAttribute('aria-label') ?? r.textContent));
      out.push({
        desc: { id: id(), ...base, kind: 'radio', options },
        highlight: item,
        current: () => options[radios.findIndex(isChecked)] ?? '',
        fill: async (v) => {
          const r = radios[options.indexOf(String(v))];
          if (!r) return false;
          if (!isChecked(r)) r.click();
          return true;
        },
      });
    } else if (checks.length) {
      const options = checks.map((c) => clean(c.getAttribute('data-answer-value') ?? c.getAttribute('aria-label') ?? c.textContent));
      const single = checks.length === 1;
      out.push({
        desc: { id: id(), ...base, kind: single ? 'checkbox' : 'checkboxGroup', ...(single ? {} : { options }) },
        highlight: item,
        current: () => (single ? isChecked(checks[0]!) : options.filter((_, i) => isChecked(checks[i]!))),
        fill: async (v) => {
          if (single) {
            if ((v === true || v === 'Yes') !== isChecked(checks[0]!)) checks[0]!.click();
            return true;
          }
          const want = new Set(Array.isArray(v) ? v : [String(v)]);
          let ok = false;
          checks.forEach((c, i) => {
            if (want.has(options[i]!)) {
              ok = true;
              if (!isChecked(c)) c.click();
            }
          });
          return ok;
        },
      });
    } else if (listbox) {
      const opts = Array.from(listbox.querySelectorAll<HTMLElement>('[role="option"]'));
      const options = [...new Set(opts.map((o) => clean(o.getAttribute('data-value') ?? o.textContent)).filter(Boolean))];
      out.push({
        desc: { id: id(), ...base, kind: 'select', options },
        highlight: item,
        current: () => clean(listbox.querySelector('[role="option"][aria-selected="true"]')?.getAttribute('data-value') ?? ''),
        fill: async (v) => {
          // Open the dropdown, then click the option in the popup (Google renders a second copy of the options).
          listbox.click();
          await wait(250);
          const matches = Array.from(doc.querySelectorAll<HTMLElement>('[role="option"]')).filter((o) => clean(o.getAttribute('data-value') ?? o.textContent) === v);
          const target = matches.at(-1);
          if (!target) return false;
          target.click();
          await wait(150);
          return true;
        },
      });
    } else if (text) {
      const kind = text.tagName === 'TEXTAREA' ? 'textarea' : ((text.getAttribute('type') ?? 'text') as 'text' | 'email' | 'url' | 'number' | 'tel' | 'date');
      out.push({
        desc: { id: id(), ...base, kind, ...(text.maxLength > 0 ? { maxLength: text.maxLength } : {}) },
        highlight: text,
        current: () => text.value,
        fill: async (v) => {
          setNativeValue(text, String(v));
          return true;
        },
      });
    } else if (upload) {
      out.push({
        desc: { id: id(), ...base, kind: 'file' },
        highlight: item,
        current: () => (/\.(pdf|docx?)\b/i.test(item.textContent ?? '') ? 'file' : ''),
        fill: async () => false,
      });
    }
  }
  return out;
}

export function googleFormTitle(doc: Document): string | undefined {
  return clean(doc.querySelector('[role="heading"][aria-level="1"]')?.textContent ?? '') || clean(doc.title.replace(/\s*-\s*Google Forms$/i, '')) || undefined;
}
