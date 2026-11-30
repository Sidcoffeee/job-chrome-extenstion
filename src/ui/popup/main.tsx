import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles.css';
import { detectAdapter, type Detected } from '../../adapters/match';
import { ADAPTER_LABELS } from '../../forms/types';
import type { FillTabResponse } from '../../lib/messages';
import { db } from '../../db/schema';
import { getSettings } from '../../db/repo';
import { Button } from '../components/ui';

// Toolbar popup. Opening it grants activeTab for the current tab only, which is what lets "Fill this page"
// inject the form assistant without any site permission.

function Popup() {
  const [tab, setTab] = useState<chrome.tabs.Tab | null>(null);
  const [error, setError] = useState('');
  const [resumeLink, setResumeLink] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    void chrome.tabs.query({ active: true, currentWindow: true }).then(([t]) => setTab(t ?? null));
    void getSettings(db).then((s) => setResumeLink(s.form.resumeLink.trim()));
  }, []);
  const copyLink = async () => {
    await navigator.clipboard.writeText(resumeLink);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const detected: Detected | null = tab?.url ? detectAdapter(tab.url) : null;

  const fill = async () => {
    if (tab?.id == null) return;
    const r = (await chrome.runtime.sendMessage({ type: 'fill-tab', tabId: tab.id })) as FillTabResponse;
    if (r.ok) window.close();
    else setError(r.error);
  };
  const draft = async () => {
    if (tab?.id == null) return;
    const r = (await chrome.runtime.sendMessage({ type: 'draft-tab', tabId: tab.id })) as FillTabResponse;
    if (r.ok) window.close();
    else setError(r.error);
  };
  const open = (page: string) => {
    void chrome.tabs.create({ url: chrome.runtime.getURL(page) });
    window.close();
  };

  return (
    <main className="w-72 space-y-3 p-4 text-sm">
      <h1 className="text-base font-semibold">JobHunter</h1>
      <section aria-labelledby="fill-h" className="space-y-2 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
        <h2 id="fill-h" className="font-medium">
          Form assistant
        </h2>
        {!detected ? (
          <p className="text-slate-500">Reading this tab…</p>
        ) : 'id' in detected ? (
          <p>
            Detected: <strong>{ADAPTER_LABELS[detected.id]}</strong>
          </p>
        ) : (
          <p className="text-slate-600 dark:text-slate-400">{detected.unsupported}</p>
        )}
        <Button variant="primary" className="w-full" disabled={tab?.id == null} onClick={() => void fill()}>
          Fill this page
        </Button>
        <Button className="w-full" disabled={!resumeLink} title={resumeLink || 'Add your resume link in Settings → Form assistant'} onClick={() => void copyLink()}>
          {copied ? 'Copied ✓' : resumeLink ? 'Copy resume link' : 'Copy resume link (set it in Settings)'}
        </Button>
        <p className="text-xs text-slate-500 dark:text-slate-400">Fills from your profile and highlights every field. It never presses Submit or Next. Shortcut: Alt+Shift+F.</p>
        {error && (
          <p role="alert" className="text-xs text-red-700 dark:text-red-400">
            {error}
          </p>
        )}
      </section>
      <section aria-labelledby="mail-h" className="space-y-2 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
        <h2 id="mail-h" className="font-medium">
          Recruiter email
        </h2>
        <Button className="w-full" disabled={tab?.id == null} onClick={() => void draft()}>
          Draft email from this page
        </Button>
        <p className="text-xs text-slate-500 dark:text-slate-400">Uses the hiring post in the middle of your screen (or the text you select). Saves the job and gives you text to copy. Nothing is sent.</p>
      </section>
      <div className="flex gap-2">
        <Button className="flex-1" onClick={() => open('dashboard.html')}>
          Dashboard
        </Button>
        <Button className="flex-1" onClick={() => open('options.html')}>
          Settings
        </Button>
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Popup />
  </StrictMode>,
);
