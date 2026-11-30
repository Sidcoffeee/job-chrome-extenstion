// Generic form reading and filling, shared by the adapters. Works through open shadow roots and same-origin
// iframes. Filling uses the native value setter plus input/change/blur events so React-controlled inputs see it.
// Nothing here clicks a submit, next or review button.

import type { FieldAnswer, FieldDescriptor, FieldKind } from '../forms/types';

export interface ExtractedField {
  desc: FieldDescriptor;
  /** Element that gets the coloured outline. */
  highlight: HTMLElement;
  /** Current value on the page (empty = nothing entered yet). */
  current(): string | string[] | boolean;
  /** Put the answer on the page. Returns false if it could not be set. */
  fill(value: NonNullable<FieldAnswer['value']>, file?: File): Promise<boolean>;
}

const CONTAINERS = [
  'fieldset',
  '.application-question',
  '._fieldEntry_17w3u_1',
  '[class*="fieldEntry"]',
  '.jobs-easy-apply-form-element',
  '.fb-dash-form-element',
  '[data-test-form-element]',
  '.jobs-easy-apply-form-section__grouping',
  '.field',
  '.form-group',
  '.form-field',
  '[data-ui="field"]',
  '[role="group"]',
  '[role="listitem"]',
  'li',
].join(', ');

export const clean = (s: string | null | undefined) =>
  (s ?? '')
    .replace(/\s+/g, ' ')
    .replace(/\s*\*\s*$/, '')
    .replace(/\s*\(required\)\s*$/i, '')
    .replace(/\s*Required\s*$/, '')
    .trim();

/** All matches under root, including inside open shadow roots and same-origin iframes. */
export function deepQueryAll<T extends Element = Element>(root: ParentNode, selector: string): T[] {
  const out: T[] = [...root.querySelectorAll<T>(selector)];
  const all = root.querySelectorAll('*');
  for (const el of Array.from(all)) {
    if (el.shadowRoot) out.push(...deepQueryAll<T>(el.shadowRoot, selector));
    if (el.tagName === 'IFRAME') {
      try {
        const d = (el as HTMLIFrameElement).contentDocument; // null or throws when cross-origin
        if (d?.body) out.push(...deepQueryAll<T>(d, selector));
      } catch {
        /* cross-origin frame: not readable */
      }
    }
  }
  return out;
}

/** Text of an element without the text of form controls inside it (and without screen-reader duplicates). */
export function ownText(el: Element | null | undefined): string {
  if (!el) return '';
  const c = el.cloneNode(true) as Element;
  c.querySelectorAll('input, select, textarea, option, button, .visually-hidden, [aria-hidden="true"], script, style').forEach((x) => x.remove());
  return clean(c.textContent);
}

function byId(el: Element, id: string): Element | null {
  const root = el.getRootNode() as Document | ShadowRoot;
  return root.getElementById?.(id) ?? el.ownerDocument.getElementById(id);
}

/** Question text for a control: aria-labelledby, label[for], wrapping label, aria-label, container label/legend. */
export function labelFor(el: Element): string {
  const ids = el.getAttribute('aria-labelledby');
  if (ids) {
    const t = clean(ids.split(/\s+/).map((id) => ownText(byId(el, id))).join(' '));
    if (t) return t;
  }
  const id = el.getAttribute('id');
  if (id) {
    const root = el.getRootNode() as Document | ShadowRoot;
    const lab = root.querySelector?.(`label[for="${id.replace(/"/g, '\\"')}"]`);
    const t = ownText(lab);
    if (t) return t;
  }
  const wrap = el.closest('label');
  if (wrap && ownText(wrap)) return ownText(wrap);
  const aria = clean(el.getAttribute('aria-label'));
  if (aria) return aria;
  const box = el.parentElement?.closest(CONTAINERS);
  if (box) {
    const lab = box.querySelector('legend, label, [class*="label"], [class*="Label"], [class*="question"], [role="heading"], h3, h4, span[data-test-text-entity-list-form-title]');
    const t = ownText(lab);
    if (t) return t;
  }
  return clean(el.getAttribute('placeholder') ?? el.getAttribute('name') ?? '');
}

/** Group label for radios / checkbox groups: fieldset legend or the container's label. */
function groupLabel(first: Element): string {
  const fs = first.closest('fieldset');
  const legend = fs?.querySelector('legend');
  if (legend && ownText(legend)) return ownText(legend);
  const box = first.parentElement?.closest(CONTAINERS);
  let node: Element | null | undefined = box;
  // Walk up past containers that only wrap one option.
  while (node && !ownText(node.querySelector(':scope > label, :scope > legend, :scope > [class*="label"], :scope > [class*="question"], :scope > span, :scope > div > label'))) {
    node = node.parentElement?.closest(CONTAINERS);
    if (node && node.tagName === 'FORM') break;
  }
  const lab = node?.querySelector(':scope > label, :scope > legend, :scope > [class*="label"], :scope > [class*="question"], :scope > span, :scope > div > label');
  return ownText(lab) || clean(first.getAttribute('name') ?? '');
}

const isHidden = (el: Element) => {
  const h = el as HTMLElement;
  if (h.hidden || el.closest('[hidden], [aria-hidden="true"]')) return true;
  const st = h.style;
  return st?.display === 'none' || st?.visibility === 'hidden';
};

const KNOWN_HINT = /^(first_?name|last_?name|name|email|phone|org|company|location|urls\[[^\]]+\]|resume|cover_?letter)$/i;

function protoSetter(el: Element, prop: 'value' | 'checked') {
  const win = el.ownerDocument.defaultView ?? window;
  const proto = el instanceof win.HTMLTextAreaElement ? win.HTMLTextAreaElement.prototype : el instanceof win.HTMLSelectElement ? win.HTMLSelectElement.prototype : win.HTMLInputElement.prototype;
  return Object.getOwnPropertyDescriptor(proto, prop)?.set;
}

/** Set a value the way a user would, so React / Vue / Angular state updates too. */
export function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const set = protoSetter(el, 'value');
  if (set) set.call(el, value);
  else el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new Event('blur', { bubbles: false }));
  el.dispatchEvent(new Event('focusout', { bubbles: true }));
}

/** Tick / untick through a click (frameworks listen for clicks), with a direct fallback. */
export function setChecked(el: HTMLInputElement, on: boolean) {
  if (el.checked === on) return;
  el.click();
  if (el.checked !== on) {
    protoSetter(el, 'checked')?.call(el, on);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

export function attachFile(input: HTMLInputElement, file: File): boolean {
  try {
    const win = input.ownerDocument.defaultView ?? window;
    const dt = new win.DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return (input.files?.length ?? 0) > 0;
  } catch {
    return false;
  }
}

const optionLabel = (input: Element) => {
  const t = labelFor(input);
  return t || clean(input.getAttribute('value'));
};

function kindOf(el: Element): FieldKind | null {
  if (el.tagName === 'TEXTAREA') return 'textarea';
  if (el.tagName === 'SELECT') return 'select';
  const t = (el.getAttribute('type') ?? 'text').toLowerCase();
  if (el.getAttribute('role') === 'combobox' && el.getAttribute('aria-autocomplete')) return 'combobox';
  if (['email', 'tel', 'url', 'number', 'date', 'file', 'radio', 'checkbox'].includes(t)) return t as FieldKind;
  if (['text', 'search', ''].includes(t)) return t === 'search' ? null : 'text';
  return null; // hidden, submit, button, password, image…
}

const required = (el: Element, label: string, box?: Element | null) =>
  (el as HTMLInputElement).required || el.getAttribute('aria-required') === 'true' || /\*\s*$/.test(box ? box.textContent ?? '' : label) || !!box?.querySelector('[aria-label="Required question"], .required, [class*="required"]');

/** Read every fillable control under `root`. `prefix` keeps ids unique when several roots are scanned. */
export function collectFields(root: ParentNode, prefix = 'f'): ExtractedField[] {
  const out: ExtractedField[] = [];
    // Site search boxes and header/nav widgets are not application fields.
  const controls = deepQueryAll<HTMLElement>(root, 'input, textarea, select').filter(
    (el) => !isHidden(el) && !(el as HTMLInputElement).disabled && !(el as HTMLInputElement).readOnly && !el.closest('[role="search"], form[action*="search"], header, nav, #jobhunter-form-panel'),
  );
  const groups = new Map<string, HTMLInputElement[]>();
  let n = 0;
  const nextId = () => `${prefix}${n++}`;

  for (const el of controls) {
    const kind = kindOf(el);
    if (!kind) continue;
    if (kind === 'radio' || kind === 'checkbox') {
      const name = el.getAttribute('name') || `__${nextId()}`;
      const key = `${kind}:${name}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(el as HTMLInputElement);
      continue;
    }
    const label = labelFor(el);
    const box = el.parentElement?.closest(CONTAINERS);
    const nameAttr = el.getAttribute('name') ?? el.getAttribute('id') ?? '';
    const desc: FieldDescriptor = {
      id: nextId(),
      label,
      kind,
      required: required(el, label, box),
      ...(el.getAttribute('maxlength') && Number(el.getAttribute('maxlength')) > 0 ? { maxLength: Number(el.getAttribute('maxlength')) } : {}),
      ...(KNOWN_HINT.test(nameAttr) ? { hint: nameAttr } : {}),
    };
    const help = ownText(box?.querySelector('[class*="description"], [class*="help"], [class*="hint"], small'));
    if (help && help !== label) desc.description = help;
    if (kind === 'select') desc.options = Array.from((el as HTMLSelectElement).options).map((o) => clean(o.textContent));
    if (/numeric/i.test(el.id) || /whole number/i.test(`${label} ${desc.description ?? ''} ${box?.textContent ?? ''}`)) desc.integer = true;
    out.push({
      desc,
      highlight: el,
      current: () => (kind === 'file' ? ((el as HTMLInputElement).files?.length ? 'file' : '') : kind === 'select' ? selectedText(el as HTMLSelectElement) : (el as HTMLInputElement).value),
      fill: async (value, file) => {
        if (kind === 'file') return file ? attachFile(el as HTMLInputElement, file) : false;
        if (kind === 'combobox') return false;
        if (kind === 'select') {
          const s = el as HTMLSelectElement;
          const opt = Array.from(s.options).find((o) => clean(o.textContent) === value || o.value === value);
          if (!opt) return false;
          setNativeValue(s, opt.value);
          return true;
        }
        setNativeValue(el as HTMLInputElement, String(value));
        return true;
      },
    });
  }

  for (const [key, inputs] of groups) {
    const kind = key.startsWith('radio:') ? 'radio' : 'checkbox';
    const first = inputs[0]!;
    const fs = first.closest('fieldset') ?? first.parentElement?.closest(CONTAINERS) ?? first;
    if (kind === 'checkbox' && inputs.length === 1) {
      const label = labelFor(first);
      out.push({
        desc: { id: nextId(), label, kind: 'checkbox', required: required(first, label) },
        highlight: (first.closest('label') ?? first.parentElement ?? first) as HTMLElement,
        current: () => first.checked,
        fill: async (v) => {
          setChecked(first, v === true || v === 'Yes');
          return true;
        },
      });
      continue;
    }
    const options = inputs.map(optionLabel);
    const label = groupLabel(first);
    out.push({
      desc: { id: nextId(), label, kind: kind === 'radio' ? 'radio' : 'checkboxGroup', options, required: inputs.some((i) => required(i, label, fs)) },
      highlight: fs as HTMLElement,
      current: () => (kind === 'radio' ? options[inputs.findIndex((i) => i.checked)] ?? '' : inputs.filter((i) => i.checked).map((i) => optionLabel(i))),
      fill: async (v) => {
        const want = new Set(Array.isArray(v) ? v : [String(v)]);
        let ok = false;
        inputs.forEach((inp, i) => {
          if (want.has(options[i]!)) {
            setChecked(inp, true);
            ok = true;
          }
        });
        return ok;
      },
    });
  }
  return out;
}

/** Yes/No answered with two buttons (Ashby and some React forms). */
export function collectButtonGroups(root: ParentNode, prefix = 'b'): ExtractedField[] {
  const out: ExtractedField[] = [];
  let n = 0;
  const seen = new Set<Element>();
  for (const btn of deepQueryAll<HTMLButtonElement>(root, 'button[type="button"]')) {
    const box = btn.parentElement;
    if (!box || seen.has(box)) continue;
    const buttons = Array.from(box.querySelectorAll<HTMLButtonElement>(':scope > button'));
    const texts = buttons.map((b) => clean(b.textContent));
    if (buttons.length !== 2 || !texts.includes('Yes') || !texts.includes('No')) continue;
    seen.add(box);
    const entry = box.closest(CONTAINERS) ?? box.parentElement ?? box;
    const label = ownText(entry.querySelector('label, [class*="label"], legend')) || ownText(entry);
    out.push({
      desc: { id: `${prefix}${n++}`, label, kind: 'radio', options: texts, required: /\*/.test(entry.textContent ?? '') },
      highlight: box,
      current: () => texts[buttons.findIndex((b) => b.getAttribute('aria-pressed') === 'true' || /active|selected/i.test(b.className))] ?? '',
      fill: async (v) => {
        const b = buttons[texts.indexOf(String(v))];
        if (!b) return false;
        b.click();
        return true;
      },
    });
  }
  return out;
}

function selectedText(s: HTMLSelectElement) {
  const o = s.options[s.selectedIndex];
  const t = clean(o?.textContent);
  return !o || !o.value || /^(select|choose|please select|--)/i.test(t) ? '' : t;
}

export const isEmpty = (v: string | string[] | boolean) => (Array.isArray(v) ? v.length === 0 : typeof v === 'boolean' ? !v : !v.trim());

// ---- Highlighting --------------------------------------------------------------------------------------

export const COLORS = { green: '#16a34a', blue: '#2563eb', yellow: '#eab308' } as const;

export function highlight(el: HTMLElement, color: keyof typeof COLORS) {
  if (el.dataset.jhOutline === undefined) el.dataset.jhOutline = `${el.style.outline}|${el.style.outlineOffset}`;
  el.style.outline = `3px solid ${COLORS[color]}`;
  el.style.outlineOffset = '2px';
  el.dataset.jhColor = color;
}

export function clearHighlights(doc: ParentNode) {
  for (const el of deepQueryAll<HTMLElement>(doc, '[data-jh-outline]')) {
    const [o, off] = (el.dataset.jhOutline ?? '|').split('|');
    el.style.outline = o ?? '';
    el.style.outlineOffset = off ?? '';
    delete el.dataset.jhOutline;
    delete el.dataset.jhColor;
  }
}
