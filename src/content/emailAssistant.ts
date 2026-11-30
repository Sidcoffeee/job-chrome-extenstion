// "Draft email from this page" content script. Injected only when you click it in the toolbar menu (activeTab).
// It reads the post you are looking at (your text selection first, else the LinkedIn post in the middle of the
// screen, else the page's main text), asks the extension for a recruiter email, and shows it in a panel to edit
// and copy. It never opens or sends mail.

import type { CapturedPost } from '../parsers/postParser';
import type { EmailFromPostResult } from '../forms/emailService';
import { postInView, textWithBreaks } from './linkedinDom';

declare global {
  interface Window {
    __jobhunterEmail?: { run: () => void };
  }
}

type Resp = ({ ok: true } & EmailFromPostResult) | { ok: false; error: string };

function readPost(): CapturedPost | { error: string } {
  const sel = window.getSelection()?.toString().trim() ?? '';
  const now = Date.now();
  if (sel.length >= 40) return { source: location.hostname.endsWith('linkedin.com') ? 'linkedin-post' : 'google', url: location.href, text: sel.slice(0, 6000), title: document.title };
  if (location.hostname.endsWith('linkedin.com')) {
    const p = postInView(document, now);
    if (p) return p;
  }
  const main = document.querySelector('article, main, [role="main"]') ?? document.body;
  const text = textWithBreaks(main).slice(0, 6000);
  if (text.length < 40) return { error: 'No post text found. Select the post text with your mouse, then try again.' };
  return { source: 'google', url: location.href, text, title: document.title };
}

let host: HTMLElement | null = null;

const CSS = `
:host { all: initial; }
.p { position: fixed; top: 12px; right: 12px; width: 380px; max-height: calc(100vh - 24px); overflow: auto; z-index: 2147483647; background: #fff; color: #0f172a;
  border: 1px solid #cbd5e1; border-radius: 10px; box-shadow: 0 10px 30px rgba(15,23,42,.25); font: 13px/1.4 system-ui, sans-serif; padding: 12px; }
@media (prefers-color-scheme: dark) { .p { background: #0f172a; color: #e2e8f0; border-color: #334155; } input, textarea { background: #1e293b !important; color: #e2e8f0 !important; border-color: #475569 !important; } }
h2 { font-size: 14px; margin: 0 0 8px; display: flex; } h2 button { margin-left: auto; background: none; border: 0; font-size: 16px; cursor: pointer; color: inherit; }
label { display: block; margin: 6px 0; font-size: 12px; color: #64748b; }
input, textarea { display: block; width: 100%; box-sizing: border-box; margin-top: 2px; border: 1px solid #cbd5e1; border-radius: 6px; padding: 6px; font: 12px/1.4 system-ui, sans-serif; color: #0f172a; background: #fff; }
textarea { height: 260px; resize: vertical; }
.a { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.b { border: 1px solid #cbd5e1; background: #f8fafc; color: #0f172a; border-radius: 6px; padding: 5px 9px; cursor: pointer; font: inherit; }
.pri { background: #4f46e5; border-color: #4f46e5; color: #fff; }
.n { margin: 6px 0; padding: 6px 8px; border-radius: 6px; background: #fef3c7; color: #78350f; font-size: 12px; } .ok { background: #dcfce7; color: #14532d; }
.m { font-size: 12px; color: #64748b; }
`;

function show(html: (root: ShadowRoot) => void) {
  if (!host) {
    host = document.createElement('div');
    host.id = 'jobhunter-email-panel';
    host.attachShadow({ mode: 'open' });
    document.documentElement.append(host);
  }
  const root = host.shadowRoot!;
  root.innerHTML = `<style>${CSS}</style><div class="p" role="complementary" aria-label="JobHunter email draft"><h2>JobHunter · email draft<button type="button" class="x" aria-label="Close">✕</button></h2><div class="c"></div></div>`;
  root.querySelector('.x')!.addEventListener('click', () => {
    host?.remove();
    host = null;
  });
  html(root);
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function msg(text: string) {
  show((r) => (r.querySelector('.c')!.innerHTML = `<p class="n">${esc(text)}</p>`));
}

async function run(recruiterName?: string) {
  const post = readPost();
  if ('error' in post) return msg(post.error);
  msg('Reading the post and writing your email…');
  let res: Resp;
  try {
    res = (await chrome.runtime.sendMessage({ type: 'email-from-post', post, recruiterName })) as Resp;
  } catch (e) {
    return msg(`No response from the extension (reload it?): ${String(e)}`);
  }
  if (!res?.ok) return msg(`Could not draft: ${res?.error ?? 'unknown error'}`);
  const r = res;
  show((root) => {
    const c = root.querySelector('.c')!;
    c.innerHTML = `
      <p class="m">${esc(r.job.title)} · ${esc(r.job.company)}${r.job.location ? ` · ${esc(r.job.location)}` : ''} ${r.isNewJob ? '(saved to your dashboard)' : '(already in your dashboard)'}</p>
      ${r.note ? `<p class="n">${esc(r.note)}</p>` : ''}
      <label>To ${r.emails.length > 1 ? `(other addresses in the post: ${esc(r.emails.slice(1).join(', '))})` : ''}<input class="to" value="${esc(r.to ?? '')}" placeholder="No email in the post: add one"></label>
      <label>Recruiter name <input class="rn" value="" placeholder="Hiring Team (press Rewrite after changing)"></label>
      <label>Subject <input class="su" value="${esc(r.subject)}"></label>
      <label>Body <textarea class="bo">${esc(r.body)}</textarea></label>
      <div class="a">
        <button type="button" class="b pri cb">Copy body</button>
        <button type="button" class="b cs">Copy subject</button>
        <button type="button" class="b ct">Copy email address</button>
        <button type="button" class="b rw">Rewrite</button>
        <button type="button" class="b ms">Mark as sent</button>
      </div>
      <p class="m">Paste into your mail app, attach resume.pdf, and send it yourself.</p>
      <div class="st" role="status"></div>`;
    const val = (s: string) => (c.querySelector(s) as HTMLInputElement | HTMLTextAreaElement).value;
    const status = (t: string) => (c.querySelector('.st')!.innerHTML = `<p class="n ok">${esc(t)}</p>`);
    c.querySelector('.cb')!.addEventListener('click', async () => {
      await navigator.clipboard.writeText(val('.bo'));
      void chrome.runtime.sendMessage({ type: 'email-copied', jobId: r.jobId, subject: val('.su'), body: val('.bo'), to: val('.to') });
      status('Body copied. Logged as "email drafted" on the job.');
    });
    c.querySelector('.cs')!.addEventListener('click', () => void navigator.clipboard.writeText(val('.su')).then(() => status('Subject copied.')));
    c.querySelector('.ct')!.addEventListener('click', () => void navigator.clipboard.writeText(val('.to')).then(() => status('Email address copied.')));
    c.querySelector('.rw')!.addEventListener('click', () => void run(val('.rn') || undefined));
    c.querySelector('.ms')!.addEventListener('click', () => {
      void chrome.runtime.sendMessage({ type: 'email-sent', jobId: r.jobId, to: val('.to') });
      status('Marked as applied (email sent).');
    });
  });
}

if (window.__jobhunterEmail) window.__jobhunterEmail.run();
else {
  window.__jobhunterEmail = { run: () => void run() };
  void run();
}
