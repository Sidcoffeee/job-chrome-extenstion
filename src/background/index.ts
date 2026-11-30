// Service worker: toolbar popup actions, daily alarm, startup catch-up, starting runs in the offscreen document,
// and the form assistant's plumbing (inject on request, forward fields to the answer engine, record fills).
// The worker may be stopped at any time, so it holds no state: runs live in IndexedDB and in the offscreen document.

import { db } from '../db/schema';
import { getSettings, recordApplied, recordFormFill, saveAnswers } from '../db/repo';
import { detectConfirmation } from '../adapters/confirm';
import { normalizeQuestion } from '../forms/options';
import { detectAdapter } from '../adapters/match';
import { logEvent } from '../db/repo';
import type { CapturedResponse, FillTabResponse, FormAnswerResponse, RunNowResponse, ToBackground, ToOffscreen } from '../lib/messages';
import { runGoogleQuery } from './google';
import { nextRunAt, needsCatchUp } from '../lib/schedule';
import type { SourceId } from '../lib/settings';
import { RUNNABLE_SOURCES, SOURCE_ORIGINS } from '../sources/registry';
import { lastFinishedRunAt } from '../sources/runner';

const ALARM = 'daily-run';
const OFFSCREEN_URL = 'offscreen.html';

// Keyboard shortcut (default Alt+Shift+F) = "Fill this page" from the popup. Both grant activeTab for that tab only.
chrome.commands?.onCommand.addListener((cmd, tab) => {
  if (cmd === 'fill-form' && tab?.id != null) void injectFormAssistant(tab.id);
});

chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === 'complete') void checkConfirmation(tabId);
});
chrome.tabs.onRemoved.addListener((tabId) => {
  void setPending(tabId, null);
  void setJobTab(tabId, null);
});

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') void chrome.runtime.openOptionsPage();
  void scheduleDaily();
  void syncContentScripts();
});

chrome.runtime.onStartup.addListener(() => {
  void scheduleDaily();
  void syncContentScripts();
  void catchUp();
});

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === ALARM) void startRun('alarm');
});

chrome.runtime.onMessage.addListener((msg: ToBackground & { target?: string }, sender, sendResponse) => {
  if (msg.target === 'offscreen' || sender.id !== chrome.runtime.id) return false;
  if (msg.type === 'captured') {
    // Only from our LinkedIn content script, running in a tab.
    if (!sender.tab || !(sender.url ?? '').startsWith('https://www.linkedin.com/')) return false;
    forwardCaptured(msg.posts, msg.jobs).then(sendResponse, (e: unknown) => sendResponse({ ok: false, error: String(e) } satisfies CapturedResponse));
    return true;
  }
  if (msg.type === 'google-search') {
    // Only from our offscreen runner.
    if (sender.url !== chrome.runtime.getURL(OFFSCREEN_URL)) return false;
    runGoogleQuery(msg.q, msg.recent ?? true).then(sendResponse, (e: unknown) => sendResponse({ blocked: null, results: [], error: String(e) }));
    return true;
  }
  if (msg.type === 'research-company') {
    // Only from our own pages (dashboard). Runs in the offscreen document; progress is written to IndexedDB.
    if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
    ensureOffscreen()
      .then(() => chrome.runtime.sendMessage({ target: 'offscreen', type: 'research-company', name: msg.name } satisfies ToOffscreen))
      .catch(() => undefined);
    sendResponse({ ok: true });
    return false;
  }
  if (msg.type === 'fill-tab') {
    // Only from our popup.
    if (sender.url !== chrome.runtime.getURL('popup.html')) return false;
    injectFormAssistant(msg.tabId).then(sendResponse, (e: unknown) => sendResponse({ ok: false, error: String(e) } satisfies FillTabResponse));
    return true;
  }
  if (msg.type === 'form-answer' || msg.type === 'form-filled' || msg.type === 'form-confirmed' || msg.type === 'save-answers') {
    // Only from our form-assistant script, running in a tab.
    if (!sender.tab?.id) return false;
    handleForm(msg, sender.tab.id).then(sendResponse, (e: unknown) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (msg.type === 'draft-tab') {
    if (sender.url !== chrome.runtime.getURL('popup.html')) return false;
    chrome.scripting
      .executeScript({ target: { tabId: msg.tabId }, files: ['content/emailAssistant.js'] })
      .then(() => sendResponse({ ok: true }), (e: unknown) => sendResponse({ ok: false, error: `Cannot run on this page (${e instanceof Error ? e.message : String(e)})` }));
    return true;
  }
  if (msg.type === 'email-from-post' || msg.type === 'email-copied' || msg.type === 'email-sent') {
    if (!sender.tab?.id) return false;
    handleEmail(msg).then(sendResponse, (e: unknown) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (msg.type === 'open-job') {
    // Only from our own pages (dashboard).
    if (sender.tab && !sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
    void openJob(msg.jobId, msg.url);
    return false;
  }
  if (msg.type === 'open-resume') {
    if (!sender.tab && !sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
    void chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html#resume') });
  }
  if (msg.type === 'sync-content-scripts') void syncContentScripts();
  if (msg.type === 'run-now') {
    startRun('manual').then(sendResponse, (e: unknown) => sendResponse({ ok: false, error: String(e) } satisfies RunNowResponse));
    return true; // async response
  }
  if (msg.type === 'reschedule') void scheduleDaily();
  if (msg.type === 'run-finished') void onRunFinished(msg.newCount);
  return false;
});

async function scheduleDaily() {
  const { scheduleTime } = await getSettings(db);
  await chrome.alarms.clear(ALARM);
  await chrome.alarms.create(ALARM, { when: nextRunAt(Date.now(), scheduleTime), periodInMinutes: 24 * 60 });
}

async function catchUp() {
  if (needsCatchUp(Date.now(), await lastFinishedRunAt(db))) await startRun('startup');
}

/** Enabled sources whose host permission the user has granted. */
async function permittedSources(): Promise<{ ok: SourceId[]; missing: SourceId[] }> {
  const { sources } = await getSettings(db);
  const ok: SourceId[] = [];
  const missing: SourceId[] = [];
  for (const id of RUNNABLE_SOURCES) {
    if (!sources[id]) continue;
    const granted = await chrome.permissions.contains({ origins: SOURCE_ORIGINS[id] });
    (granted ? ok : missing).push(id);
  }
  return { ok, missing };
}

async function startRun(trigger: 'alarm' | 'startup' | 'manual'): Promise<RunNowResponse> {
  const { ok, missing } = await permittedSources();
  if (ok.length === 0) {
    return { ok: true, started: false, reason: missing.length ? `Grant site access for: ${missing.join(', ')} (Settings → Sources).` : 'No sources are turned on (Settings → Sources).' };
  }
  // Idempotent: a recent run still in progress is left alone (the offscreen runner resumes it if needed).
  const running = await db.runs.where('status').equals('running').first();
  if (running && Date.now() - running.startedAt < 10 * 60_000 && (await hasOffscreen())) {
    return { ok: true, started: false, reason: 'A run is already in progress.' };
  }
  await ensureOffscreen();
  const msg: ToOffscreen = { target: 'offscreen', type: 'run', trigger, enabledSources: ok };
  await chrome.runtime.sendMessage(msg);
  return { ok: true, started: true, reason: missing.length ? `Skipped (no site access): ${missing.join(', ')}` : undefined };
}

async function hasOffscreen(): Promise<boolean> {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType] });
  return contexts.length > 0;
}

let creating: Promise<void> | null = null;
async function ensureOffscreen() {
  if (await hasOffscreen()) return;
  creating ??= chrome.offscreen
    .createDocument({
      url: OFFSCREEN_URL,
      reasons: ['DOM_PARSER' as chrome.offscreen.Reason],
      justification: 'Fetch and parse public job-board feeds for the daily discovery run without being cut off when the service worker sleeps.',
    })
    .finally(() => {
      creating = null;
    });
  await creating;
}

async function addToBadge(n: number) {
  if (n <= 0) return;
  const cur = Number(await chrome.action.getBadgeText({})) || 0;
  await chrome.action.setBadgeBackgroundColor({ color: '#4f46e5' });
  await chrome.action.setBadgeText({ text: String(Math.min(cur + n, 999)) });
}

async function onRunFinished(newCount: number) {
  await addToBadge(newCount);
}

async function forwardCaptured(posts: unknown[], jobs: unknown[]): Promise<CapturedResponse> {
  const { sources } = await getSettings(db);
  if (!sources.linkedinCapture) return { ok: false, error: 'LinkedIn capture is turned off' };
  await ensureOffscreen();
  const res = (await chrome.runtime.sendMessage({ target: 'offscreen', type: 'ingest-captured', posts, jobs } as ToOffscreen)) as CapturedResponse;
  if (res?.ok) await addToBadge(res.newCount);
  return res;
}

const CAPTURE_SCRIPT_ID = 'linkedin-capture';

/** Register the LinkedIn content script only while the source is on and site access is granted. */
async function syncContentScripts() {
  const { sources } = await getSettings(db);
  const want = sources.linkedinCapture && (await chrome.permissions.contains({ origins: SOURCE_ORIGINS.linkedinCapture }));
  const have = (await chrome.scripting.getRegisteredContentScripts({ ids: [CAPTURE_SCRIPT_ID] })).length > 0;
  if (want && !have) {
    await chrome.scripting.registerContentScripts([
      { id: CAPTURE_SCRIPT_ID, matches: ['https://www.linkedin.com/*'], js: ['content/linkedinCapture.js'], runAt: 'document_idle', persistAcrossSessions: true },
    ]);
  } else if (!want && have) {
    await chrome.scripting.unregisterContentScripts({ ids: [CAPTURE_SCRIPT_ID] });
  }
}

// ---- Form assistant ----------------------------------------------------------------------------------------

async function injectFormAssistant(tabId: number): Promise<FillTabResponse> {
  try {
    const tab = await chrome.tabs.get(tabId);
    const det = tab.url ? detectAdapter(tab.url) : null;
    if (det && 'unsupported' in det) {
      // A job opened from the dashboard landed on a form we cannot fill: record that on the job.
      const link = (await getJobTabs())[String(tabId)];
      if (link) await logEvent(db, link.jobId, 'failed', { reason: 'unsupported_form', url: tab.url, detail: det.unsupported });
      return { ok: false, error: det.unsupported + (link ? ' (logged on the job as failed: unsupported form)' : '') };
    }
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content/formAssistant.js'] });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: `Cannot run on this page (${e instanceof Error ? e.message : String(e)})` };
  }
}

type Pending = Record<string, { jobId: number; at: number }>;
const PENDING_KEY = 'pendingFills';
const PENDING_TTL = 6 * 3_600_000;

async function getPending(): Promise<Pending> {
  const rec = await db.settings.get(PENDING_KEY);
  const all = (rec?.value ?? {}) as Pending;
  const now = Date.now();
  return Object.fromEntries(Object.entries(all).filter(([, v]) => now - v.at < PENDING_TTL));
}

async function setPending(tabId: number, v: { jobId: number; at: number } | null) {
  const all = await getPending();
  if (v) all[String(tabId)] = v;
  else if (!(String(tabId) in all)) return;
  else delete all[String(tabId)];
  await db.settings.put({ key: PENDING_KEY, value: all });
}

/** After a filled form's tab finishes loading a new page, look for a thank-you page (only works while activeTab still covers the tab). */
async function checkConfirmation(tabId: number) {
  const p = (await getPending())[String(tabId)];
  if (!p) return;
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: detectConfirmation });
    const how = r?.result as string | null | undefined;
    if (how) {
      const tab = await chrome.tabs.get(tabId);
      await recordApplied(db, p.jobId, { detectedBy: how, url: tab.url });
      await setPending(tabId, null);
    }
  } catch {
    // No access any more (navigated elsewhere): the dashboard still lets you mark it applied.
  }
}

async function handleForm(msg: Extract<ToBackground, { type: 'form-answer' | 'form-filled' | 'form-confirmed' | 'save-answers' }>, tabId: number) {
  if (msg.type === 'form-answer') {
    await ensureOffscreen();
    const link = (await getJobTabs())[String(tabId)];
    return (await chrome.runtime.sendMessage({ target: 'offscreen', type: 'answer-form', page: msg.page, fields: msg.fields, linkedJobId: link?.jobId } satisfies ToOffscreen)) as FormAnswerResponse;
  }
  if (msg.type === 'form-filled') {
    await recordFormFill(db, msg.jobId, msg.meta);
    await setPending(tabId, { jobId: msg.jobId, at: Date.now() });
    return { ok: true };
  }
  if (msg.type === 'form-confirmed') {
    // Only for the job this tab filled.
    const p = (await getPending())[String(tabId)];
    if (!p || p.jobId !== msg.jobId) return { ok: false, error: 'no fill recorded for this tab' };
    await recordApplied(db, msg.jobId, { detectedBy: msg.how, url: msg.url });
    await setPending(tabId, null);
    return { ok: true };
  }
  const now = Date.now();
  const n = await saveAnswers(
    db,
    msg.entries.slice(0, 200).map((e) => ({ questionNormalized: normalizeQuestion(e.question), question: e.question.slice(0, 500), answer: e.answer.slice(0, 5000), source: 'manual' as const, updatedAt: now })),
  );
  return { ok: true, saved: n };
}

// ---- Tabs opened from the dashboard for a job ("opened" event; lnkd.in links resolve in the tab) -----------

const JOB_TABS_KEY = 'jobTabs';

async function getJobTabs(): Promise<Pending> {
  const rec = await db.settings.get(JOB_TABS_KEY);
  const now = Date.now();
  return Object.fromEntries(Object.entries((rec?.value ?? {}) as Pending).filter(([, v]) => now - v.at < 24 * 3_600_000));
}

async function setJobTab(tabId: number, v: { jobId: number; at: number } | null) {
  const all = await getJobTabs();
  if (!v && !(String(tabId) in all)) return;
  if (v) all[String(tabId)] = v;
  else delete all[String(tabId)];
  await db.settings.put({ key: JOB_TABS_KEY, value: all });
}

async function openJob(jobId: number, url: string) {
  if (!/^https?:\/\//i.test(url)) return;
  const tab = await chrome.tabs.create({ url });
  if (tab.id != null) await setJobTab(tab.id, { jobId, at: Date.now() });
  await logEvent(db, jobId, 'opened', { url });
}

// ---- Email from the open page -------------------------------------------------------------------------------

async function handleEmail(msg: Extract<ToBackground, { type: 'email-from-post' | 'email-copied' | 'email-sent' }>) {
  if (msg.type === 'email-from-post') {
    await ensureOffscreen();
    return chrome.runtime.sendMessage({ target: 'offscreen', type: 'email-from-post', post: msg.post, recruiterName: msg.recruiterName } satisfies ToOffscreen);
  }
  if (!(await db.jobs.get(msg.jobId))) return { ok: false, error: 'job not found' };
  if (msg.type === 'email-copied') await logEvent(db, msg.jobId, 'email_drafted', { subject: msg.subject, body: msg.body, to: msg.to });
  else if ((await db.jobs.get(msg.jobId))?.status !== 'applied') await logEvent(db, msg.jobId, 'applied', { via: 'email', to: msg.to });
  return { ok: true };
}
