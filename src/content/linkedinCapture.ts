// Content script for www.linkedin.com (registered only while "LinkedIn passive capture" is on).
// It reads posts / job cards that are already rendered on content-search and jobs pages you open yourself and
// sends them to the extension. It never scrolls, clicks, fetches, or runs on other LinkedIn pages.

import { extractJobCards, extractPosts, isCapturePage } from './linkedinDom';

const sent = new Set<string>();
let timer: number | undefined;
let lastHref = location.href;

function toast(text: string) {
  const el = document.createElement('div');
  el.setAttribute('role', 'status');
  el.textContent = text;
  el.style.cssText =
    'position:fixed;right:16px;bottom:16px;z-index:2147483647;background:#4f46e5;color:#fff;padding:8px 12px;border-radius:8px;font:13px system-ui,sans-serif;box-shadow:0 4px 12px rgba(0,0,0,.2);';
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

async function scan() {
  const kind = isCapturePage(location.pathname);
  if (!kind) return;
  const posts = extractPosts(document).filter((p) => !sent.has(p.url));
  const jobs = kind === 'jobs' ? extractJobCards(document, location.href).filter((j) => !sent.has(`${j.url}|${j.description ? 'd' : ''}`)) : [];
  if (!posts.length && !jobs.length) return;
  posts.forEach((p) => sent.add(p.url));
  jobs.forEach((j) => sent.add(`${j.url}|${j.description ? 'd' : ''}`));
  try {
    const res = (await chrome.runtime.sendMessage({ type: 'captured', posts, jobs })) as { ok: boolean; newCount?: number } | undefined;
    if (res?.ok && res.newCount) toast(`JobHunter saved ${res.newCount} matching ${res.newCount === 1 ? 'job' : 'jobs'}`);
  } catch {
    // Extension reloaded or offscreen busy: allow a retry on the next scan.
    posts.forEach((p) => sent.delete(p.url));
  }
}

function schedule() {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void scan(), 1500);
}

// LinkedIn is a single-page app: watch for new content and for URL changes.
new MutationObserver(() => {
  if (location.href !== lastHref) lastHref = location.href;
  schedule();
}).observe(document.documentElement, { childList: true, subtree: true });
schedule();
