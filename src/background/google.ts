// Runs one Google query in a background tab of the user's own Chrome and reads the rendered results.
// Queries are spaced apart; a CAPTCHA / consent wall is reported (never solved or retried).

import { buildGoogleUrl, extractGoogleResults, GOOGLE_GAP_MS } from '../sources/google';
import type { GoogleSearchResult } from '../sources/types';

let lastQueryAt = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function waitForComplete(tabId: number, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error('Google results page did not finish loading'));
    }, timeoutMs);
    const listener = (id: number, info: { status?: string }) => {
      if (id === tabId && info.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
  });
}

export async function runGoogleQuery(q: string, recent = true): Promise<GoogleSearchResult> {
  const wait = lastQueryAt + GOOGLE_GAP_MS + Math.random() * 4000 - Date.now();
  if (wait > 0) await sleep(wait);
  lastQueryAt = Date.now();
  const tab = await chrome.tabs.create({ url: buildGoogleUrl(q, recent), active: false });
  const tabId = tab.id!;
  try {
    await waitForComplete(tabId, 25_000);
    const t = await chrome.tabs.get(tabId);
    // Without host access to the page we land on (e.g. consent.google.com), the URL is hidden from us.
    if (!t.url || /\/sorry\/|consent\.google\./.test(t.url)) return { blocked: 'Google showed a CAPTCHA or consent page', results: [] };
    const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: extractGoogleResults });
    return (res?.result as GoogleSearchResult | undefined) ?? { blocked: 'Could not read the Google results page', results: [] };
  } finally {
    await chrome.tabs.remove(tabId).catch(() => undefined);
  }
}
