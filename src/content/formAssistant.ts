// Form assistant content script. Injected only when you click "Fill this page" (activeTab), never registered
// on sites. It reads the form, asks the extension for answers, fills and colours the fields, and shows a side
// panel listing every field and where its value came from. It never clicks Submit, Next or Review.

import { ADAPTERS, type FormAdapter } from '../adapters';
import { detectConfirmation } from '../adapters/confirm';
import { clearHighlights, COLORS, highlight, isEmpty, type ExtractedField } from '../adapters/dom';
import { detectAdapter } from '../adapters/match';
import type { FormFillMeta } from '../db/repo';
import { isSensitive } from '../forms/rules';
import { ADAPTER_LABELS, countColors, type FieldAnswer } from '../forms/types';
import type { FormAnswerResponse, ToBackground } from '../lib/messages';

declare global {
  interface Window {
    __jobhunterForm?: { run: () => void };
  }
}

type Row = { field: ExtractedField; answer: FieldAnswer; filledValue?: string };

const state: { rows: Row[]; jobId?: number; coverLetter?: string; adapter?: FormAdapter; signature?: string; confirmed?: boolean; llmNote?: string; resumeLink?: string } = { rows: [] };

const send = <T>(msg: ToBackground) => chrome.runtime.sendMessage(msg) as Promise<T>;

// ---- Side panel (shadow DOM so the page's CSS cannot touch it) ------------------------------------------

let host: HTMLElement | null = null;
let shadow: ShadowRoot | null = null;

const CSS = `
:host { all: initial; }
.p { position: fixed; top: 12px; right: 12px; width: 340px; max-height: calc(100vh - 24px); display: flex; flex-direction: column; z-index: 2147483647;
  background: #fff; color: #0f172a; border: 1px solid #cbd5e1; border-radius: 10px; box-shadow: 0 10px 30px rgba(15,23,42,.25); font: 13px/1.4 system-ui, sans-serif; }
@media (prefers-color-scheme: dark) { .p { background: #0f172a; color: #e2e8f0; border-color: #334155; } .row:hover { background: #1e293b !important; } .muted { color: #94a3b8 !important; } button.b { background: #1e293b !important; color: #e2e8f0 !important; border-color: #475569 !important; } }
.h { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-bottom: 1px solid #e2e8f0; font-weight: 600; }
.h .x { margin-left: auto; background: none; border: 0; font-size: 16px; cursor: pointer; color: inherit; }
.s { padding: 8px 12px; display: flex; gap: 10px; flex-wrap: wrap; }
.dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 4px; vertical-align: middle; }
.list { overflow: auto; padding: 0 6px; flex: 1; }
.row { display: block; width: 100%; text-align: left; border: 0; background: none; padding: 6px; border-radius: 6px; cursor: pointer; color: inherit; font: inherit; }
.row:hover { background: #f1f5f9; }
.lab { font-weight: 500; }
.muted { color: #64748b; font-size: 12px; }
.val { font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.a { display: flex; flex-wrap: wrap; gap: 6px; padding: 10px 12px; border-top: 1px solid #e2e8f0; }
button.b { border: 1px solid #cbd5e1; background: #f8fafc; color: #0f172a; border-radius: 6px; padding: 5px 9px; cursor: pointer; font: inherit; }
button.b.pri { background: #4f46e5 !important; border-color: #4f46e5 !important; color: #fff !important; }
.f { padding: 8px 12px; font-size: 12px; }
.banner { margin: 6px 12px; padding: 6px 8px; border-radius: 6px; background: #fef3c7; color: #78350f; }
.ok { background: #dcfce7; color: #14532d; }
:focus-visible { outline: 2px solid #4f46e5; outline-offset: 2px; }
`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string | null | undefined)[]) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const k of kids) if (k != null) e.append(k);
  return e;
}

function button(label: string, onClick: () => void, cls = 'b') {
  const b = el('button', { type: 'button', class: cls }, label);
  b.addEventListener('click', onClick);
  return b;
}

function panel(body: (Node | null)[], actions: (Node | null)[] = []) {
  if (!host) {
    host = el('div', { id: 'jobhunter-form-panel' });
    shadow = host.attachShadow({ mode: 'open' });
    document.documentElement.append(host);
  }
  shadow!.replaceChildren(
    el('style', {}, CSS),
    el(
      'div',
      { class: 'p', role: 'complementary', 'aria-label': 'JobHunter form assistant' },
      el('div', { class: 'h' }, 'JobHunter', el('span', { class: 'muted' }, state.adapter ? ADAPTER_LABELS[state.adapter.id] : ''), button('✕', close, 'x')),
      ...body,
      actions.length ? el('div', { class: 'a' }, ...actions) : null,
      el('div', { class: 'f muted' }, 'Review every field. JobHunter never presses Submit, Next or Review.'),
    ),
  );
  (shadow!.querySelector('.x') as HTMLElement).setAttribute('aria-label', 'Close JobHunter panel');
}

function close() {
  clearHighlights(document);
  host?.remove();
  host = null;
  shadow = null;
  observer?.disconnect();
}

const message = (text: string, retry = true) => panel([el('p', { class: 'f' }, text)], retry ? [button('Try again', () => void run(), 'b pri')] : []);

const preview = (v: FieldAnswer['value'] | string) => (v == null ? '' : Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : v);

function renderResults(extra?: Node) {
  const counts = countColors(state.rows.map((r) => r.answer));
  const list = el(
    'div',
    { class: 'list', role: 'list' },
    ...state.rows.map(({ field, answer, filledValue }) => {
      const b = el(
        'button',
        { type: 'button', class: 'row', role: 'listitem', title: answer.note },
        el('div', {}, el('span', { class: 'dot', style: `background:${COLORS[answer.color]}` }), el('span', { class: 'lab' }, field.desc.label || '(no label)'), field.desc.required ? ' *' : ''),
        filledValue ? el('div', { class: 'val' }, filledValue) : null,
        el('div', { class: 'muted' }, answer.note),
      );
      b.addEventListener('click', () => {
        field.highlight.scrollIntoView({ block: 'center', behavior: 'smooth' });
        const focusable = field.highlight.matches('input, textarea, select') ? field.highlight : field.highlight.querySelector<HTMLElement>('input, textarea, select, [role="radio"], [role="listbox"], button');
        focusable?.focus({ preventScroll: true });
      });
      return b;
    }),
  );
  const summary = el(
    'div',
    { class: 's', 'aria-live': 'polite' },
    el('span', {}, el('span', { class: 'dot', style: `background:${COLORS.green}` }), `${counts.green} from profile`),
    el('span', {}, el('span', { class: 'dot', style: `background:${COLORS.blue}` }), `${counts.blue} generated`),
    el('span', {}, el('span', { class: 'dot', style: `background:${COLORS.yellow}` }), `${counts.yellow} for you`),
  );
  const hasFileAsk = state.rows.some((r) => r.field.desc.kind === 'file' && r.answer.color === 'yellow');
  panel(
    [
      summary,
      state.confirmed ? el('p', { class: 'banner ok' }, 'Confirmation page seen: marked as applied in your dashboard.') : null,
      state.llmNote ? el('p', { class: 'banner' }, `Local LLM unavailable: ${state.llmNote}. Open-ended questions were left for you.`) : null,
      extra ?? null,
      list,
    ],
    [
      button(state.adapter?.stepwise ? 'Fill this step' : 'Fill again', () => void run(), 'b pri'),
      button('Save my answers', () => void saveMine()),
      hasFileAsk || state.rows.some((r) => r.field.desc.kind === 'file') ? button('Open resume', () => void send({ type: 'open-resume' })) : null,
      state.resumeLink
        ? button('Copy resume link', () => {
            void navigator.clipboard.writeText(state.resumeLink!);
            renderResults(el('p', { class: 'banner ok' }, 'Resume link copied. Paste it where the form asks for your resume.'));
          })
        : null,
      state.coverLetter ? button('Copy cover letter', () => void navigator.clipboard.writeText(state.coverLetter!)) : null,
    ],
  );
}

// ---- Fill --------------------------------------------------------------------------------------------

function fileFrom(r: { name: string; mimeType: string; base64: string }) {
  const bin = atob(r.base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], r.name, { type: r.mimeType });
}

const signature = (fields: ExtractedField[]) => fields.map((f) => `${f.desc.kind}:${f.desc.label}`).join('|');

let busy = false;

async function run() {
  if (busy) return;
  busy = true;
  try {
    clearHighlights(document);
    const detected = detectAdapter(location.href);
    if ('unsupported' in detected) {
      state.adapter = undefined;
      return message(detected.unsupported, false);
    }
    const adapter = ADAPTERS[detected.id];
    state.adapter = adapter;
    const root = adapter.root(document);
    if (!root) {
      if (adapter.stepwise) {
        // Keep watching the page: the step is filled as soon as the Easy Apply window opens.
        message('Waiting for Easy Apply. Click "Easy Apply" on the job: each step is filled as it opens. You press Next / Review / Submit.', false);
        state.signature = undefined;
        watch(adapter);
        return;
      }
      return message(adapter.notReady);
    }
    const fields = adapter.extract(document, root);
    if (!fields.length) return message('No fillable fields found here.');
    state.signature = signature(fields);
    panel([el('p', { class: 'f' }, `Filling ${fields.length} fields…`)]);

    const url = new URL(location.href);
    const res = await send<FormAnswerResponse>({
      type: 'form-answer',
      page: { url: location.href, adapter: adapter.id, ...adapter.pageInfo(document, url) },
      fields: fields.map((f) => f.desc),
    });
    if (!res?.ok) return message(`Could not get answers: ${res?.error ?? 'no response from the extension (reload it?)'}`);
    state.jobId = res.jobId;
    state.coverLetter = res.coverLetter ?? state.coverLetter;
    state.llmNote = res.llmNote;
    state.resumeLink = res.resumeLink;
    const file = res.resume ? fileFrom(res.resume) : undefined;
    const byId = new Map(res.answers.map((a) => [a.id, a]));

    const rows: Row[] = [];
    for (const field of fields) {
      let answer = byId.get(field.desc.id) ?? { id: field.desc.id, value: null, source: 'none' as const, color: 'yellow' as const, note: 'No answer' };
      const cur = field.current();
      let filledValue: string | undefined;
      if (!isEmpty(cur) && field.desc.kind !== 'radio' && field.desc.kind !== 'checkboxGroup' && field.desc.kind !== 'checkbox') {
        // Never overwrite what is already on the page (your typing, or the site's prefill).
        answer = { ...answer, color: answer.color === 'yellow' ? 'green' : answer.color, note: `Already filled on the page; left as is${answer.value != null && preview(answer.value) !== preview(cur) ? ` (profile says: ${preview(answer.value)})` : ''}` };
        filledValue = preview(cur);
      } else if (answer.value != null) {
        let ok = false;
        try {
          ok = await field.fill(answer.value, answer.source === 'resume' ? file : undefined);
        } catch {
          ok = false;
        }
        if (ok) filledValue = answer.source === 'resume' ? file?.name : preview(answer.value);
        else answer = { ...answer, color: 'yellow', note: `Could not set this field automatically. Enter: ${preview(answer.value)}` };
      }
      highlight(field.highlight, answer.color);
      rows.push({ field, answer, filledValue });
    }
    state.rows = rows;
    renderResults();

    const meta: FormFillMeta = {
      url: location.href,
      adapter: adapter.id,
      ...countColors(rows.map((r) => r.answer)),
      fields: rows.map((r) => ({ label: r.field.desc.label, value: r.filledValue ?? '', source: r.answer.source, color: r.answer.color })),
      ...(state.coverLetter ? { coverLetter: state.coverLetter } : {}),
    };
    void send({ type: 'form-filled', jobId: res.jobId, meta });
    watch(adapter);
  } catch (e) {
    message(`Something went wrong: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    busy = false;
  }
}

/** Save what you typed into yellow (or changed) fields as answer-bank entries, for next time. */
async function saveMine() {
  const entries: { question: string; answer: string }[] = [];
  for (const r of state.rows) {
    const { desc } = r.field;
    if (desc.kind === 'file' || !desc.label || isSensitive(`${desc.label} ${desc.description ?? ''}`)) continue;
    const cur = preview(r.field.current());
    if (!cur || (r.answer.source === 'profile' && cur === r.filledValue)) continue;
    if (cur === r.filledValue && r.answer.color !== 'yellow' && r.answer.source !== 'llm') continue;
    entries.push({ question: desc.label, answer: cur });
  }
  if (!entries.length) return renderResults(el('p', { class: 'banner' }, 'Nothing new to save: type answers into the yellow fields first.'));
  await send({ type: 'save-answers', entries });
  renderResults(el('p', { class: 'banner ok' }, `Saved ${entries.length} answer${entries.length === 1 ? '' : 's'} to your answer bank (Dashboard → Answers).`));
}

// ---- Watching: confirmation pages and new Easy Apply steps --------------------------------------------

let observer: MutationObserver | null = null;
let debounce: number | undefined;

function watch(adapter: FormAdapter) {
  observer?.disconnect();
  observer = new MutationObserver(() => {
    window.clearTimeout(debounce);
    debounce = window.setTimeout(() => {
      if (!state.confirmed && state.jobId != null) {
        const how = detectConfirmation(document, location.href);
        if (how) {
          state.confirmed = true;
          void send({ type: 'form-confirmed', jobId: state.jobId, how, url: location.href });
          renderResults();
          return;
        }
      }
      if (adapter.stepwise && !busy) {
        const root = adapter.root(document);
        if (!root) return;
        const fields = adapter.extract(document, root);
        const sig = signature(fields);
        // A new Easy Apply step (or the modal just opened): fill it. Next / Review / Submit stay yours to press.
        if (fields.length && sig !== state.signature) void run();
      }
    }, 700);
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
}

if (window.__jobhunterForm) window.__jobhunterForm.run();
else {
  window.__jobhunterForm = { run: () => void run() };
  void run();
}
