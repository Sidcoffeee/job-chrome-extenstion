import { useCallback, useEffect, useState } from 'react';
import { db } from '../../db/schema';
import { saveSettings } from '../../db/repo';
import { hasExtensionApi } from '../../lib/messages';
import type { Settings } from '../../lib/settings';
import { createProvider, NanoProvider, OLLAMA_ORIGIN } from '../../llm/providers';
import type { LLMStatus } from '../../llm/types';
import { classifyPost } from '../../parsers/classifyPost';
import { Button, Card, cx, inputCls, Messages } from '../components/ui';

const SAMPLE = `We're hiring at FreechargeBiz: Associate Product Managers\n📍 Gurugram (Hybrid) | 2-5 years\nApply here: https://lnkd.in/gX9bQ2kz`;

const TONE: Record<LLMStatus['state'], string> = {
  available: 'text-emerald-700 dark:text-emerald-400',
  downloadable: 'text-amber-700 dark:text-amber-400',
  downloading: 'text-sky-700 dark:text-sky-300',
  unavailable: 'text-slate-600 dark:text-slate-400',
  error: 'text-red-700 dark:text-red-400',
};

export function LlmSection({ settings }: { settings: Settings }) {
  const llm = settings.llm;
  const [status, setStatus] = useState<LLMStatus>();
  const [progress, setProgress] = useState<number>();
  const [msg, setMsg] = useState<{ ok?: string; errors?: string[] }>({});
  const [test, setTest] = useState<string>();

  const refresh = useCallback(async () => setStatus(await createProvider(llm).available()), [llm]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const save = (patch: Partial<Settings['llm']>) => saveSettings(db, { llm: { ...llm, ...patch } });

  async function grantOllama() {
    if (!hasExtensionApi()) return;
    const ok = await chrome.permissions.request({ origins: [OLLAMA_ORIGIN] });
    setMsg(ok ? { ok: 'Access to localhost:11434 granted.' } : { errors: ['Access to localhost:11434 was declined; Ollama cannot be reached.'] });
    await refresh();
  }

  return (
    <Card id="llm" title="Local LLM">
      <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">
        Used only to decide whether a post is a real hiring post for your target roles and to fill fields the rules missed. It sees only the post text, runs on this machine, and its answers are kept only if they appear in the post.
      </p>
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="text-sm font-medium">
          Provider
          <select className={`${inputCls} mt-1 block w-full`} value={llm.provider} onChange={(e) => save({ provider: e.target.value as Settings['llm']['provider'] })}>
            <option value="nano">Chrome built-in (Gemini Nano)</option>
            <option value="ollama">Ollama (localhost)</option>
            <option value="none">None (rules only)</option>
          </select>
        </label>
        {llm.provider === 'ollama' && (
          <>
            <label className="text-sm font-medium">
              Ollama URL
              <input className={`${inputCls} mt-1 block w-full`} value={llm.ollamaUrl} onChange={(e) => save({ ollamaUrl: e.target.value })} />
            </label>
            <label className="text-sm font-medium">
              Model
              <input className={`${inputCls} mt-1 block w-full`} value={llm.ollamaModel} onChange={(e) => save({ ollamaModel: e.target.value })} />
            </label>
          </>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2" role="status" aria-live="polite">
        <span className="text-sm font-medium">Status:</span>
        <span className={cx('text-sm', status && TONE[status.state])}>{status ? status.detail : 'Checking…'}</span>
        {progress != null && progress < 1 && <span className="text-sm">({Math.round(progress * 100)}%)</span>}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button onClick={() => void refresh()}>Check again</Button>
        {llm.provider === 'nano' && (status?.state === 'downloadable' || status?.state === 'downloading') && (
          <Button
            variant="primary"
            onClick={async () => {
              try {
                setProgress(0);
                await new NanoProvider().download(setProgress);
                setProgress(1);
                await refresh();
              } catch (e) {
                setMsg({ errors: [String(e)] });
              }
            }}
          >
            Download model
          </Button>
        )}
        {llm.provider === 'ollama' && <Button onClick={() => void grantOllama()}>Grant access to localhost:11434</Button>}
        <Button
          disabled={status?.state !== 'available'}
          onClick={async () => {
            setTest('Running…');
            const r = await classifyPost({ source: 'linkedin-post', url: 'https://example.com/test', text: SAMPLE }, settings.criteria, createProvider(llm));
            setTest(`${r.accept ? 'Accepted' : 'Rejected'} by ${r.method}: ${r.reason}\n${JSON.stringify(r.llm ?? null, null, 2)}`);
          }}
        >
          Test on a sample post
        </Button>
      </div>
      {llm.provider === 'ollama' && (
        <p className="mt-2 text-xs text-slate-500">
          Ollama must allow this extension: start it with <code>OLLAMA_ORIGINS=chrome-extension://*</code> (Windows: set it as a user environment variable, then restart Ollama).
        </p>
      )}
      {test && <pre className="mt-3 max-h-60 overflow-auto whitespace-pre-wrap rounded-md bg-slate-50 p-3 text-xs dark:bg-slate-950">{test}</pre>}
      <Messages {...msg} />
    </Card>
  );
}
