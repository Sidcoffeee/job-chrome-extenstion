// Offscreen document: runs discovery, classifies captured LinkedIn posts, and answers form fields. It outlives service-worker sleeps.
import { db } from '../db/schema';
import { getSettings } from '../db/repo';
import { answerForm } from '../forms/service';
import { draftEmailFromPost } from '../forms/emailService';
import type { CapturedResponse, FormAnswerResponse, ToBackground, ToOffscreen } from '../lib/messages';
import { createProvider } from '../llm/providers';
import { PoliteFetcher } from '../sources/http';
import { ingestCaptured } from '../sources/posts';
import { runDiscovery } from '../sources/runner';
import type { GoogleSearchResult } from '../sources/types';

let current: Promise<void> | null = null;

async function googleSearch(q: string): Promise<GoogleSearchResult> {
  const r = (await chrome.runtime.sendMessage({ type: 'google-search', q } satisfies ToBackground)) as GoogleSearchResult & { error?: string };
  if (r?.error) throw new Error(r.error);
  return r;
}

chrome.runtime.onMessage.addListener((msg: ToOffscreen, sender, sendResponse) => {
  if (msg?.target !== 'offscreen' || sender.id !== chrome.runtime.id) return false;

  if (msg.type === 'ingest-captured') {
    void (async () => {
      try {
        const settings = await getSettings(db);
        const res = await ingestCaptured(db, { posts: msg.posts, jobs: msg.jobs }, createProvider(settings.llm));
        sendResponse({ ok: true, ...res } satisfies CapturedResponse);
      } catch (e) {
        sendResponse({ ok: false, error: String(e) } satisfies CapturedResponse);
      }
    })();
    return true;
  }

  if (msg.type === 'email-from-post') {
    void (async () => {
      try {
        const settings = await getSettings(db);
        sendResponse({ ok: true, ...(await draftEmailFromPost(db, msg.post, createProvider(settings.llm), msg.recruiterName)) });
      } catch (e) {
        sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) });
      }
    })();
    return true;
  }

  if (msg.type === 'answer-form') {
    void (async () => {
      try {
        const settings = await getSettings(db);
        const res = await answerForm(db, msg.page, msg.fields, createProvider(settings.llm), msg.linkedJobId);
        sendResponse({ ok: true, ...res } satisfies FormAnswerResponse);
      } catch (e) {
        sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) } satisfies FormAnswerResponse);
      }
    })();
    return true;
  }

  if (msg.type === 'run') {
    current ??= (async () => {
      let runId = -1;
      let newCount = 0;
      try {
        const settings = await getSettings(db);
        const run = await runDiscovery(db, {
          trigger: msg.trigger,
          enabledSources: msg.enabledSources,
          fetcher: new PoliteFetcher(),
          llm: createProvider(settings.llm),
          googleSearch,
        });
        runId = run.id!;
        newCount = run.sources.reduce((a, s) => a + s.newCount, 0);
      } catch (e) {
        console.error('Discovery run failed', e);
      } finally {
        current = null;
        await chrome.runtime.sendMessage({ type: 'run-finished', runId, newCount } satisfies ToBackground).catch(() => undefined);
      }
    })();
  }
  return false;
});
