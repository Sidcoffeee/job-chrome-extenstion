import { useState } from 'react';
import { db } from '../../db/schema';
import { saveSettings } from '../../db/repo';
import type { Settings } from '../../lib/settings';
import { MAX_QUERIES_PER_RUN, SUGGESTED_QUERIES } from '../../sources/google';
import { Button, Card, inputCls, Messages } from '../components/ui';

export function QueriesSection({ settings }: { settings: Settings }) {
  const [draft, setDraft] = useState('');
  const [msg, setMsg] = useState<{ ok?: string; errors?: string[] }>({});
  const list = settings.queries;
  const save = (queries: Settings['queries']) => saveSettings(db, { queries });
  const on = list.filter((q) => q.enabled).length;

  return (
    <Card
      id="queries"
      title={`Google queries (${on} on)`}
      actions={
        <Button
          onClick={async () => {
            const add = SUGGESTED_QUERIES.filter((q) => !list.some((x) => x.q === q)).map((q) => ({ q, enabled: true }));
            await save([...list, ...add]);
            setMsg({ ok: `Added ${add.length} suggested Delhi NCR queries.` });
          }}
        >
          Add suggested queries
        </Button>
      }
    >
      <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">
        Once a day each query opens in a background tab of your Chrome, limited to the last 24 hours, and the results are read. At most {MAX_QUERIES_PER_RUN} queries per run, about 10 s apart. If Google shows a CAPTCHA or consent page, Google queries pause until you resume them under Sources.
      </p>
      {list.length > 0 && (
        <ul className="divide-y divide-slate-200 rounded-md border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
          {list.map((q, i) => (
            <li key={`${i}-${q.q}`} className="flex items-start gap-2 px-3 py-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-indigo-600"
                aria-label={`Run query ${i + 1}`}
                checked={q.enabled}
                onChange={(e) => save(list.map((x, j) => (j === i ? { ...x, enabled: e.target.checked } : x)))}
              />
              <code className="flex-1 break-all text-xs">{q.q}</code>
              <button type="button" className="text-xs text-red-700 hover:underline dark:text-red-400" onClick={() => save(list.filter((_, j) => j !== i))} aria-label={`Remove query ${i + 1}`}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="mt-3 flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const q = draft.trim();
          if (!q) return;
          await save([...list, { q, enabled: true }]);
          setDraft('');
          setMsg({ ok: 'Query added.' });
        }}
      >
        <label className="flex-1">
          <span className="sr-only">New Google query</span>
          <input className={`${inputCls} w-full font-mono text-xs`} placeholder='site:linkedin.com/posts "hiring" "Associate Product Manager" Noida' value={draft} onChange={(e) => setDraft(e.target.value)} />
        </label>
        <Button type="submit">Add</Button>
      </form>
      <Messages {...msg} />
    </Card>
  );
}
