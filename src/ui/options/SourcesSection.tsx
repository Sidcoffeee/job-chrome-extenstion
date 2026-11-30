import { useEffect, useState } from 'react';
import { db } from '../../db/schema';
import { saveSettings } from '../../db/repo';
import { hasExtensionApi, notifyContentScripts, notifyReschedule } from '../../lib/messages';
import { SOURCE_IDS, SOURCE_LABELS, type Settings, type SourceId } from '../../lib/settings';
import { RUNNABLE_SOURCES, SOURCE_ORIGINS } from '../../sources/registry';
import { Card, inputCls, Messages } from '../components/ui';
import { RunNowButton } from '../components/RunNowButton';

const NOTES: Partial<Record<SourceId, string>> = {
  googleQuery: 'Opens each saved query (below) in a background tab of your Chrome, daily. google.com',
  linkedinCapture: 'Reads posts and job cards on LinkedIn content-search and Jobs pages you open yourself. No scrolling or clicking. linkedin.com',
};

const hostsOf = (id: SourceId) => SOURCE_ORIGINS[id].map((o) => o.replace(/^https:\/\/|\/\*$/g, '')).join(', ');

export function SourcesSection({ settings }: { settings: Settings }) {
  const [msg, setMsg] = useState<{ ok?: string; errors?: string[] }>({});
  const [missing, setMissing] = useState<Set<SourceId>>(new Set());

  // Which enabled sources lack site access (e.g. revoked from chrome://extensions)?
  useEffect(() => {
    if (!hasExtensionApi()) return;
    void (async () => {
      const m = new Set<SourceId>();
      for (const id of [...RUNNABLE_SOURCES, 'linkedinCapture' as const]) {
        if (settings.sources[id] && !(await chrome.permissions.contains({ origins: SOURCE_ORIGINS[id] }))) m.add(id);
      }
      setMissing(m);
    })();
  }, [settings.sources]);

  async function setSource(id: SourceId, on: boolean) {
    if (hasExtensionApi()) {
      if (on) {
        // Must be the first await: Chrome only shows the prompt during the click.
        const granted = await chrome.permissions.request({ origins: SOURCE_ORIGINS[id] });
        if (!granted) return setMsg({ errors: [`Site access for ${SOURCE_LABELS[id]} was declined, so it stays off.`] });
      } else {
        const stillUsed = new Set(SOURCE_IDS.filter((s) => s !== id && settings.sources[s]).flatMap((s) => SOURCE_ORIGINS[s]));
        const drop = SOURCE_ORIGINS[id].filter((o) => !stillUsed.has(o));
        if (drop.length) await chrome.permissions.remove({ origins: drop });
      }
    }
    await saveSettings(db, { sources: { ...settings.sources, [id]: on } });
    if (id === 'linkedinCapture') notifyContentScripts();
    setMsg({ ok: `${SOURCE_LABELS[id]} turned ${on ? 'on' : 'off'}.` });
  }

  const atsCount = (id: SourceId) => settings.companies.filter((c) => c.enabled && c.ats === id).length;

  return (
    <Card id="sources" title="Schedule & sources" actions={<RunNowButton />}>
      <label className="text-sm font-medium">
        Daily run time
        <input
          type="time"
          className={`${inputCls} ml-3`}
          value={settings.scheduleTime}
          onChange={async (e) => {
            await saveSettings(db, { scheduleTime: e.target.value });
            notifyReschedule();
            setMsg({ ok: `Daily run set for ${e.target.value}. If Chrome was closed at that time, the run happens at the next start.` });
          }}
        />
      </label>
      <fieldset className="mt-4">
        <legend className="mb-1 text-sm font-medium">Sources</legend>
        <p className="mb-2 text-xs text-slate-500 dark:text-slate-400">Turning a source on asks Chrome for access to just its site. Requests are spaced at least 1 second apart per site.</p>
        <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
          {SOURCE_IDS.map((id) => {
            const paused = settings.paused[id];
            const ats = ['greenhouse', 'lever', 'ashby', 'workable', 'smartrecruiters'].includes(id);
            return (
              <li key={id}>
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 accent-indigo-600"
                    checked={settings.sources[id]}
                    onChange={(e) => void setSource(id, e.target.checked)}
                  />
                  <span>
                    {SOURCE_LABELS[id]}
                    {ats && <span className="text-slate-500"> · {atsCount(id)} companies</span>}
                    <span className="block text-xs text-slate-500">{NOTES[id] ?? hostsOf(id)}</span>
                    {paused && (
                      <span className="block text-xs text-amber-700 dark:text-amber-400">
                        ⏸ Paused {new Date(paused.at).toLocaleDateString()}: {paused.reason}.{' '}
                        <button
                          type="button"
                          className="font-medium underline"
                          onClick={async () => {
                            const { [id]: _drop, ...rest } = settings.paused;
                            await saveSettings(db, { paused: rest });
                            setMsg({ ok: `${SOURCE_LABELS[id]} resumed. It runs again on the next run.` });
                          }}
                        >
                          Resume
                        </button>
                      </span>
                    )}
                    {missing.has(id) && (
                      <button type="button" className="text-xs font-medium text-amber-700 underline dark:text-amber-400" onClick={() => void setSource(id, true)}>
                        ⚠ Site access missing: grant
                      </button>
                    )}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>
      <Messages {...msg} />
    </Card>
  );
}
