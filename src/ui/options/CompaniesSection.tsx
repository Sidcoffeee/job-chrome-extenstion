import { useState } from 'react';
import { db } from '../../db/schema';
import { saveSettings } from '../../db/repo';
import type { Settings } from '../../lib/settings';
import { ATS_KINDS, type AtsKind, type Company } from '../../lib/userData';
import DEFAULT_COMPANIES from '../../defaults/companies.json';
import { Button, Card, inputCls, Messages } from '../components/ui';

const keyOf = (c: Pick<Company, 'ats' | 'slug'>) => `${c.ats}:${c.slug.toLowerCase()}`;

export function CompaniesSection({ settings }: { settings: Settings }) {
  const [msg, setMsg] = useState<{ ok?: string; errors?: string[] }>({});
  const [draft, setDraft] = useState<{ name: string; ats: AtsKind; slug: string }>({ name: '', ats: 'greenhouse', slug: '' });
  const list = settings.companies;
  const save = (companies: Company[]) => saveSettings(db, { companies });

  return (
    <Card
      id="companies"
      title={`Companies (${list.filter((c) => c.enabled).length} of ${list.length} on)`}
      actions={
        <Button
          onClick={async () => {
            const have = new Set(list.map(keyOf));
            const add = (DEFAULT_COMPANIES as Company[]).filter((c) => !have.has(keyOf(c)));
            await save([...list, ...add]);
            setMsg({ ok: `Added ${add.length} verified companies (${DEFAULT_COMPANIES.length - add.length} were already listed).` });
          }}
        >
          Add {DEFAULT_COMPANIES.length} verified companies
        </Button>
      }
    >
      <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">
        Career boards fetched on each run (when that platform is turned on above). Untick a company to pause it. Import a <code>companies.json</code> above to replace the whole list.
      </p>
      {list.length > 0 && (
        <div className="max-h-80 overflow-y-auto rounded-md border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-900">
              <tr>
                <th scope="col" className="px-3 py-1.5 font-medium">On</th>
                <th scope="col" className="px-3 py-1.5 font-medium">Company</th>
                <th scope="col" className="px-3 py-1.5 font-medium">Platform</th>
                <th scope="col" className="px-3 py-1.5 font-medium">Slug</th>
                <th scope="col" className="px-3 py-1.5" />
              </tr>
            </thead>
            <tbody>
              {list.map((c, i) => (
                <tr key={keyOf(c)} className="border-t border-slate-100 dark:border-slate-800">
                  <td className="px-3 py-1">
                    <input
                      type="checkbox"
                      aria-label={`Fetch ${c.name}`}
                      className="h-4 w-4 accent-indigo-600"
                      checked={c.enabled}
                      onChange={(e) => save(list.map((x, j) => (j === i ? { ...x, enabled: e.target.checked } : x)))}
                    />
                  </td>
                  <td className="px-3 py-1">{c.name}</td>
                  <td className="px-3 py-1 text-slate-600 dark:text-slate-400">{c.ats}</td>
                  <td className="px-3 py-1 font-mono text-xs">{c.slug}</td>
                  <td className="px-3 py-1 text-right">
                    <button type="button" className="text-xs text-red-700 hover:underline dark:text-red-400" aria-label={`Remove ${c.name}`} onClick={() => save(list.filter((_, j) => j !== i))}>
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <form
        className="mt-3 flex flex-wrap items-end gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const c: Company = { name: draft.name.trim(), ats: draft.ats, slug: draft.slug.trim(), enabled: true };
          if (!c.name || !/^[A-Za-z0-9._-]+$/.test(c.slug)) return setMsg({ errors: ['Enter a name and a slug (letters, digits, ".", "_" or "-").'] });
          if (list.some((x) => keyOf(x) === keyOf(c))) return setMsg({ errors: [`${c.ats}/${c.slug} is already listed.`] });
          await save([...list, c]);
          setDraft({ ...draft, name: '', slug: '' });
          setMsg({ ok: `Added ${c.name}. It is checked on the next run; a wrong slug shows as "not found (404)" in Runs.` });
        }}
      >
        <label className="text-sm">
          <span className="block text-xs text-slate-500">Company</span>
          <input className={inputCls} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        </label>
        <label className="text-sm">
          <span className="block text-xs text-slate-500">Platform</span>
          <select className={inputCls} value={draft.ats} onChange={(e) => setDraft({ ...draft, ats: e.target.value as AtsKind })}>
            {ATS_KINDS.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="block text-xs text-slate-500">Slug (from the careers URL)</span>
          <input className={`${inputCls} font-mono`} value={draft.slug} onChange={(e) => setDraft({ ...draft, slug: e.target.value })} />
        </label>
        <Button type="submit">Add</Button>
      </form>
      <Messages {...msg} />
    </Card>
  );
}
