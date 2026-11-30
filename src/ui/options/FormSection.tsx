import { useEffect, useState } from 'react';
import { db } from '../../db/schema';
import { saveSettings } from '../../db/repo';
import type { Settings } from '../../lib/settings';
import { Button, Card, inputCls, Messages } from '../components/ui';

export function FormSection({ settings }: { settings: Settings }) {
  const [f, setF] = useState(settings.form);
  const [ok, setOk] = useState('');
  useEffect(() => setF(settings.form), [settings.form]);
  const linkOk = !f.resumeLink.trim() || /^https:\/\/\S+$/.test(f.resumeLink.trim());
  const valid = Number.isFinite(f.wordLimit) && f.wordLimit >= 30 && f.wordLimit <= 400 && linkOk;

  return (
    <Card id="form" title="Form assistant">
      <div className="space-y-3 text-sm">
        <p className="text-slate-600 dark:text-slate-400">
          Click the JobHunter icon on a Google Form, LinkedIn Easy Apply, Greenhouse, Lever, Ashby or Workable page and press <strong>Fill this page</strong> (or Alt+Shift+F). Fields turn
          <span className="mx-1 font-medium text-green-700 dark:text-green-400">green</span>(from your profile or your saved answers),
          <span className="mx-1 font-medium text-blue-700 dark:text-blue-400">blue</span>(written by your local LLM: review them) or
          <span className="mx-1 font-medium text-yellow-700 dark:text-yellow-400">yellow</span>(left for you). It never presses Submit, Next or Review. Workday is not supported.
        </p>
        <label className="block">
          <span className="font-medium">Default answer length (words)</span>
          <span className="block text-xs text-slate-500">Upper limit for open-ended questions when the form gives none; the lower bound is two-thirds of it (max 80). A limit stated on the form always wins.</span>
          <input type="number" min={30} max={400} className={`${inputCls} mt-1 w-28`} value={f.wordLimit} onChange={(e) => setF({ ...f, wordLimit: Number(e.target.value) })} />
        </label>
        <label className="block">
          <span className="font-medium">Resume link</span>
          <span className="block text-xs text-slate-500">
            A shareable link to the same resume (e.g. Google Drive → Share → "Anyone with the link"). Filled into "resume link / CV URL" questions; on upload fields the panel offers <strong>Copy resume link</strong>.
          </span>
          <input type="url" className={`${inputCls} mt-1 w-full`} placeholder="https://drive.google.com/file/d/…/view" value={f.resumeLink} onChange={(e) => setF({ ...f, resumeLink: e.target.value })} />
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={f.coverLetters} onChange={(e) => setF({ ...f, coverLetters: e.target.checked })} />
          Write a cover letter (150–200 words, from cover-letter-style.md) when a form has a cover-letter box
        </label>
        <Button
          variant="primary"
          disabled={!valid}
          onClick={async () => {
            await saveSettings(db, { form: { ...f, resumeLink: f.resumeLink.trim() } });
            setOk('Saved.');
            setTimeout(() => setOk(''), 2000);
          }}
        >
          Save
        </Button>
        <Messages errors={[...(f.wordLimit >= 30 && f.wordLimit <= 400 ? [] : ['Answer length must be between 30 and 400 words.']), ...(linkOk ? [] : ['Resume link must start with https://'])]} ok={ok} />
      </div>
    </Card>
  );
}
