// Reads LinkedIn pages that are already open. Pure functions over a Document so they can be tested on saved HTML.
// LinkedIn changes its markup often, so every lookup tries several selectors and falls back to plain text.
// Nothing here scrolls, clicks or fetches.

import type { CapturedPost } from '../parsers/postParser';
import type { RawJob } from '../sources/types';

const POST_ROOTS = '[data-urn^="urn:li:activity:"], [data-id^="urn:li:activity:"], [data-urn^="urn:li:share:"], [data-urn^="urn:li:ugcPost:"], [data-chameleon-result-urn^="urn:li:activity:"]';
const POST_TEXT = '.update-components-text, .feed-shared-inline-show-more-text, .feed-shared-update-v2__description, .feed-shared-text, [data-test-id="main-feed-activity-card__commentary"]';
const AUTHOR = '.update-components-actor__title span[aria-hidden="true"], .update-components-actor__name, .feed-shared-actor__name, .update-components-actor__title';
const HEADLINE = '.update-components-actor__description span[aria-hidden="true"], .update-components-actor__description, .feed-shared-actor__description';
const TIME = '.update-components-actor__sub-description span[aria-hidden="true"], .update-components-actor__sub-description, .feed-shared-actor__sub-description';

const BLOCK = new Set(['P', 'DIV', 'LI', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'SECTION', 'ARTICLE']);

/** textContent with line breaks for <br> and block elements (innerText is not reliable off-screen). */
export function textWithBreaks(el: Element | null | undefined): string {
  if (!el) return '';
  let out = '';
  const walk = (n: Node) => {
    if (n.nodeType === 3) out += n.textContent ?? '';
    else if (n.nodeType === 1) {
      const e = n as Element;
      if (e.tagName === 'BR') out += '\n';
      else if (e.classList.contains('visually-hidden')) return; // screen-reader duplicate of visible text
      else {
        if (e.tagName === 'LI') out += '\n• ';
        e.childNodes.forEach(walk);
        if (BLOCK.has(e.tagName)) out += '\n';
      }
    }
  };
  walk(el);
  return out
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/…?\s*(see more|…more)\s*$/i, '')
    .trim();
}

/** Selectors are tried in priority order (a comma list would return the first match in document order instead). */
const firstText = (root: Element, sel: string) => {
  for (const s of sel.split(/,\s*/)) {
    const el = root.querySelector(s);
    if (!el) continue;
    const clone = el.cloneNode(true) as Element;
    clone.querySelectorAll('.visually-hidden').forEach((h) => h.remove());
    const t = (clone.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (t) return t;
  }
  return undefined;
};

/** "3h", "2d •", "1w", "2mo", "Edited · 5d" → epoch ms (approximate, as LinkedIn shows it). */
export function parseRelativeTime(s: string | undefined, now: number): number | undefined {
  const m = /(\d+)\s*(s|m|min|h|hr|d|w|wk|mo|y|yr)\b/i.exec(s ?? '');
  if (!m) return undefined;
  const n = Number(m[1]);
  const unit = m[2]!.toLowerCase();
  const ms = { s: 1e3, m: 6e4, min: 6e4, h: 36e5, hr: 36e5, d: 864e5, w: 6048e5, wk: 6048e5, mo: 2592e6, y: 31536e6, yr: 31536e6 }[unit] ?? 0;
  return now - n * ms;
}

export function extractPosts(doc: Document | Element, now = Date.now()): CapturedPost[] {
  const out = new Map<string, CapturedPost>();
  for (const el of Array.from(doc.querySelectorAll(POST_ROOTS))) {
    const urn = el.getAttribute('data-urn') ?? el.getAttribute('data-id') ?? el.getAttribute('data-chameleon-result-urn');
    if (!urn || out.has(urn)) continue;
    // Skip a container nested inside another post container (reshares are captured with their parent).
    const parent = el.parentElement?.closest(POST_ROOTS);
    if (parent && out.has(parent.getAttribute('data-urn') ?? parent.getAttribute('data-id') ?? '')) continue;
    const text = textWithBreaks(el.querySelector(POST_TEXT));
    if (text.length < 40) continue;
    out.set(urn, {
      source: 'linkedin-post',
      url: `https://www.linkedin.com/feed/update/${urn}/`,
      text,
      author: firstText(el, AUTHOR),
      authorHeadline: firstText(el, HEADLINE),
      postedAt: parseRelativeTime(firstText(el, TIME), now),
    });
  }
  return [...out.values()];
}

/** The post you are looking at: the LinkedIn post container closest to the middle of the screen. */
export function postInView(doc: Document, now = Date.now()): CapturedPost | undefined {
  const mid = (doc.defaultView?.innerHeight ?? 800) / 2;
  let best: { el: Element; d: number } | undefined;
  for (const el of Array.from(doc.querySelectorAll(POST_ROOTS))) {
    if (el.parentElement?.closest(POST_ROOTS)) continue;
    const r = el.getBoundingClientRect();
    const d = r.top <= mid && r.bottom >= mid ? 0 : Math.min(Math.abs(r.top - mid), Math.abs(r.bottom - mid));
    if (!best || d < best.d) best = { el, d };
  }
  if (!best) return undefined;
  const wrap = doc.createElement('div');
  wrap.append(best.el.cloneNode(true));
  return extractPosts(wrap, now)[0];
}

const CARD = '[data-occludable-job-id], [data-job-id], li.jobs-search-results__list-item, .job-card-container';
const CARD_TITLE = 'a.job-card-list__title, .job-card-list__title--link, a.job-card-container__link, .artdeco-entity-lockup__title, a[href*="/jobs/view/"]';
const CARD_COMPANY = '.artdeco-entity-lockup__subtitle, .job-card-container__primary-description, .job-card-container__company-name';
const CARD_LOCATION = '.artdeco-entity-lockup__caption, .job-card-container__metadata-item, .job-card-container__metadata-wrapper li';
const DETAIL_DESC = '.jobs-description__content, .jobs-box__html-content, #job-details, .jobs-description-content__text';
const DETAIL_TITLE = '.job-details-jobs-unified-top-card__job-title, .jobs-unified-top-card__job-title, .t-24.job-details-jobs-unified-top-card__job-title';
const DETAIL_COMPANY = '.job-details-jobs-unified-top-card__company-name, .jobs-unified-top-card__company-name';
const DETAIL_META = '.job-details-jobs-unified-top-card__primary-description-container, .job-details-jobs-unified-top-card__tertiary-description-container, .jobs-unified-top-card__bullet';

const cleanTitle = (s: string | undefined) => s?.replace(/\s+with verification\s*$/i, '').replace(/^(.{4,}?)\s+\1$/, '$1').trim();

/** The job id currently open in the detail pane (?currentJobId=… or /jobs/view/…). */
export function currentJobId(href: string): string | undefined {
  try {
    const u = new URL(href);
    return u.searchParams.get('currentJobId') ?? /\/jobs\/view\/(?:[^/]*-)?(\d+)/.exec(u.pathname)?.[1] ?? undefined;
  } catch {
    return undefined;
  }
}

/** Job cards in a LinkedIn jobs list, plus the description of the job open in the detail pane. */
export function extractJobCards(doc: Document, href: string): RawJob[] {
  const byId = new Map<string, RawJob>();
  for (const el of Array.from(doc.querySelectorAll(CARD))) {
    const id = el.getAttribute('data-occludable-job-id') ?? el.getAttribute('data-job-id') ?? /\/jobs\/view\/(\d+)/.exec(el.querySelector('a[href*="/jobs/view/"]')?.getAttribute('href') ?? '')?.[1];
    if (!id || byId.has(id)) continue;
    const title = cleanTitle(firstText(el, CARD_TITLE));
    if (!title) continue;
    const easy = /easy apply/i.test(el.textContent ?? '');
    byId.set(id, {
      source: 'linkedin-jobs',
      url: `https://www.linkedin.com/jobs/view/${id}`,
      title,
      company: firstText(el, CARD_COMPANY) ?? 'Unknown company',
      location: firstText(el, CARD_LOCATION) ?? '',
      applyUrl: `https://www.linkedin.com/jobs/view/${id}`,
      applyMethod: 'other',
      notes: easy ? ['LinkedIn Easy Apply'] : undefined,
    });
  }
  const openId = currentJobId(href);
  const desc = textWithBreaks(doc.querySelector(DETAIL_DESC));
  if (openId && desc.length > 50) {
    const meta = firstText(doc.body ?? (doc as unknown as Element), DETAIL_META) ?? '';
    const existing = byId.get(openId);
    const detailTitle = cleanTitle(firstText(doc.body ?? (doc as unknown as Element), DETAIL_TITLE));
    byId.set(openId, {
      ...(existing ?? {
        source: 'linkedin-jobs',
        url: `https://www.linkedin.com/jobs/view/${openId}`,
        title: detailTitle ?? 'Unknown title',
        company: firstText(doc.body ?? (doc as unknown as Element), DETAIL_COMPANY) ?? 'Unknown company',
        location: meta.split('·')[0]?.trim() ?? '',
        applyUrl: `https://www.linkedin.com/jobs/view/${openId}`,
        applyMethod: 'other' as const,
      }),
      description: desc,
    });
  }
  return [...byId.values()].filter((j) => j.title !== 'Unknown title');
}

/** Only these pages are read: content search results and job lists/details. */
export function isCapturePage(pathname: string): 'posts' | 'jobs' | null {
  if (/^\/search\/results\/content(\/|$)/.test(pathname)) return 'posts';
  if (/^\/jobs(\/|$)/.test(pathname)) return 'jobs';
  return null;
}
