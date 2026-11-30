// Form adapters behind one interface. Each knows where its form lives on the page, how to read the job it
// belongs to, and when the page is a confirmation. Workday is deliberately not supported.

import type { AdapterId, PageInfo } from '../forms/types';
import { currentJobId } from '../content/linkedinDom';
import { clean, collectButtonGroups, collectFields, type ExtractedField } from './dom';
import { collectGoogleForm, googleFormTitle } from './googleForms';

export interface FormAdapter {
  id: AdapterId;
  /** The part of the page to read; null when there is nothing to fill yet (e.g. Easy Apply not opened). */
  root(doc: Document): Element | null;
  /** Shown when root() is null. */
  notReady: string;
  extract(doc: Document, root: Element): ExtractedField[];
  pageInfo(doc: Document, url: URL): Omit<PageInfo, 'url' | 'adapter'>;
  /** Multi-step forms: the assistant fills only the step on screen and never presses Next / Review / Submit. */
  stepwise?: boolean;
}

const first = (doc: ParentNode, sels: string[]) => {
  for (const s of sels) {
    const el = doc.querySelector(s);
    if (el) return el;
  }
  return null;
};
const text = (doc: ParentNode, sels: string[]) => {
  for (const s of sels) {
    const t = clean(doc.querySelector(s)?.textContent);
    if (t) return t;
  }
  return undefined;
};
/** Company slug from the first path segment ("/acme-pay/123" → "Acme Pay"). */
const slugCompany = (url: URL) => {
  const seg = url.pathname.split('/').filter(Boolean)[0];
  return seg ? decodeURIComponent(seg).replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : undefined;
};

const generic = (doc: Document, root: Element) => [...collectFields(root), ...collectButtonGroups(root)];

export const ADAPTERS: Record<AdapterId, FormAdapter> = {
  googleForms: {
    id: 'googleForms',
    root: (doc) => doc.querySelector('form') ?? doc.body,
    notReady: 'No form found on this page.',
    extract: (doc) => collectGoogleForm(doc),
    pageInfo: (doc) => ({ title: googleFormTitle(doc) }),
  },

  linkedinEasyApply: {
    id: 'linkedinEasyApply',
    stepwise: true,
    root: (doc) =>
      first(doc, ['.jobs-easy-apply-modal', '[data-test-modal-id="easy-apply-modal"]', '.jobs-easy-apply-content']) ??
      Array.from(doc.querySelectorAll('[role="dialog"]')).find((d) => /easy apply|apply to /i.test(d.textContent ?? '') && d.querySelector('input, select, textarea')) ??
      null,
    notReady: 'Open the job and click "Easy Apply" first, then fill each step.',
    extract: (doc, root) => collectFields(root, 'li'),
    pageInfo: (doc, url) => {
      const header = text(doc, ['.jobs-easy-apply-modal h2', '[role="dialog"] h2', '#jobs-apply-header']);
      return {
        jobKey: currentJobId(url.href),
        title: text(doc, ['.job-details-jobs-unified-top-card__job-title', '.jobs-unified-top-card__job-title', '.t-24.t-bold']),
        company: text(doc, ['.job-details-jobs-unified-top-card__company-name', '.jobs-unified-top-card__company-name']) ?? header?.replace(/^apply to\s+/i, ''),
      };
    },
  },

  greenhouse: {
    id: 'greenhouse',
    root: (doc) => first(doc, ['#application_form', 'form#application-form', '#application form', 'form[action*="greenhouse"]', 'main form', 'form']),
    notReady: 'No application form on this page. Open the job and scroll to "Apply".',
    extract: generic,
    pageInfo: (doc, url) => ({ title: text(doc, ['.app-title', '.job__title h1', 'h1.section-header', 'h1']), company: text(doc, ['.company-name', '.job__header .company']) ?? slugCompany(url) }),
  },

  lever: {
    id: 'lever',
    root: (doc) => first(doc, ['#application-form', 'form.application-form', '.application-form form', 'form[action*="/apply"]']),
    notReady: 'Open the "Apply for this job" page first.',
    extract: generic,
    pageInfo: (doc, url) => ({ title: text(doc, ['.posting-headline h2', '.posting-header h2', 'h2']), company: slugCompany(url) }),
  },

  ashby: {
    id: 'ashby',
    root: (doc) => first(doc, ['form[class*="application"]', '[class*="ApplicationForm"] form', 'main form', 'form']),
    notReady: 'Open the "Application" tab of the job first.',
    extract: generic,
    pageInfo: (doc, url) => ({ title: text(doc, ['h1[class*="title"]', 'h1']), company: slugCompany(url) }),
  },

  generic: {
    id: 'generic',
    root: (doc) => doc.body,
    notReady: 'No form fields found on this page.',
    extract: generic,
    pageInfo: (doc, url) => ({
      title: text(doc, ['h1']) ?? (clean(doc.title) || undefined),
      company: clean(doc.querySelector('meta[property="og:site_name"]')?.getAttribute('content')) || url.hostname.replace(/^www\./, ''),
    }),
  },

  workable: {
    id: 'workable',
    root: (doc) => first(doc, ['form[data-ui="application-form"]', 'main form', 'form']),
    notReady: 'Open the application form ("Apply for this job") first.',
    extract: generic,
    pageInfo: (doc, url) => ({ title: text(doc, ['h1[data-ui="job-title"]', 'h1']), company: slugCompany(url) }),
  },
};
