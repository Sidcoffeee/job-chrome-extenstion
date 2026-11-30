import { useEffect, useState, type ReactNode } from 'react';
import { db } from '../../db/schema';
import { saveProfile } from '../../db/repo';
import type { Profile } from '../../profile/schema';
import { emptyAchievement, emptyProfileForm, fillFromText, profileFromForm, profileToForm, type AchievementForm, type ProfileForm, type YesNo } from '../../profile/plainForm';
import { Button, cx, inputCls, Messages } from '../components/ui';

type Outcome = { ok?: string; errors?: string[]; warnings?: string[] };

function Field({ id, label, hint, children, wide }: { id: string; label: string; hint?: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? 'sm:col-span-2' : undefined}>
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      {hint && <p className="text-xs text-slate-500 dark:text-slate-400">{hint}</p>}
      <div className="mt-1">{children}</div>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
      <legend className="px-1 text-sm font-semibold">{title}</legend>
      <div className="grid gap-3 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

export function ProfileFormSection({ stored }: { stored?: { data: Profile } | null }) {
  const [f, setF] = useState<ProfileForm>(emptyProfileForm);
  const [loaded, setLoaded] = useState(false);
  const [out, setOut] = useState<Outcome>({});
  const [paste, setPaste] = useState('');
  const [pasteOpen, setPasteOpen] = useState(false);

  // Open with what is stored (once), so the form edits your current profile.
  useEffect(() => {
    if (loaded || stored === undefined) return;
    if (stored) setF(profileToForm(stored.data));
    setLoaded(true);
  }, [stored, loaded]);

  const text = (key: Exclude<keyof ProfileForm, 'achievements' | 'willingToRelocate' | 'hybridOk' | 'remoteOk'>, label: string, opts: { hint?: string; placeholder?: string; type?: string; area?: number; wide?: boolean; required?: boolean } = {}) => (
    <Field id={`pf-${key}`} label={`${label}${opts.required ? ' *' : ''}`} hint={opts.hint} wide={opts.wide || !!opts.area}>
      {opts.area ? (
        <textarea id={`pf-${key}`} rows={opts.area} className={`${inputCls} w-full`} placeholder={opts.placeholder} value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} />
      ) : (
        <input id={`pf-${key}`} type={opts.type ?? 'text'} className={`${inputCls} w-full`} placeholder={opts.placeholder} value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} />
      )}
    </Field>
  );

  const tri = (key: 'willingToRelocate' | 'hybridOk' | 'remoteOk', label: string) => (
    <Field id={`pf-${key}`} label={label}>
      <select id={`pf-${key}`} className={`${inputCls} w-full`} value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value as YesNo })}>
        <option value="">Leave blank on forms</option>
        <option value="yes">Yes</option>
        <option value="no">No</option>
      </select>
    </Field>
  );

  const setAch = (i: number, patch: Partial<AchievementForm>) => setF({ ...f, achievements: f.achievements.map((a, j) => (j === i ? { ...a, ...patch } : a)) });

  const save = async () => {
    const v = profileFromForm(f);
    if (!v.ok) return setOut({ errors: v.errors });
    await saveProfile(db, v.value);
    setOut({ ok: `Profile for ${v.value.name} saved.`, warnings: v.warnings });
  };

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-800/50">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-slate-600 dark:text-slate-300">Type or paste into the fields below. Leave a field empty to keep it blank on forms.</p>
          <Button variant="ghost" aria-expanded={pasteOpen} onClick={() => setPasteOpen(!pasteOpen)}>
            {pasteOpen ? 'Hide paste box' : 'Paste everything at once…'}
          </Button>
        </div>
        {pasteOpen && (
          <div className="mt-2 space-y-2">
            <label htmlFor="pf-paste" className="block text-xs text-slate-500 dark:text-slate-400">
              One <code>Label: value</code> per line. Lists go on the lines under their label. Start each story with <code>Achievement: title</code>, then <code>Context:</code>, <code>Action:</code>, <code>Result:</code>, <code>Metrics:</code>, <code>Tags:</code>.
            </label>
            <textarea
              id="pf-paste"
              rows={10}
              className={`${inputCls} w-full font-mono text-xs`}
              value={paste}
              onChange={(e) => setPaste(e.target.value)}
              placeholder={`Name: Aarav Sharma\nPhone: +91 98765 43210\nEmail: aarav@example.com\nCity: Bengaluru\nCompany: PaySetu\nRole: Product Analyst\nExperience: 2.5\nCurrent CTC: 12\nExpected CTC: 18\nNotice period: 30 days\nLinkedIn: linkedin.com/in/aarav\nSectors: Fintech, B2B SaaS\nSkills:\nSQL - 3\nFigma - 1\nEducation: B.Tech, IIT Delhi, 2021\n\nAchievement: UPI autopay checkout revamp\nContext: Drop-off at mandate step\nAction: Redesigned the flow and ran A/B tests\nResult: Higher completion\nMetrics: +18% conversion\nTags: growth, payments`}
            />
            <Button
              disabled={!paste.trim()}
              onClick={() => {
                const r = fillFromText(paste, f);
                setF(r.form);
                setOut(r.filled.length ? { ok: `Filled ${r.filled.length} field${r.filled.length === 1 ? '' : 's'} from your text. Check them below, then save.` } : { errors: ['No "Label: value" lines recognised. Try "Name: …", "Phone: …", "Skills:".'] });
              }}
            >
              Fill the form from this text
            </Button>
          </div>
        )}
      </div>

      <Group title="About you">
        {text('name', 'Full name', { required: true, placeholder: 'Aarav Sharma' })}
        {text('email', 'Email', { required: true, type: 'email', placeholder: 'you@example.com' })}
        {text('phone', 'Phone', { required: true, type: 'tel', placeholder: '+91 98765 43210' })}
        {text('gender', 'Gender', { hint: 'Exactly as forms should show it. Empty = you fill it yourself.' })}
        {text('city', 'City', { required: true, placeholder: 'Bengaluru' })}
        {text('state', 'State', { placeholder: 'Karnataka' })}
        {text('country', 'Country')}
        {text('linkedinUrl', 'LinkedIn URL', { placeholder: 'linkedin.com/in/you' })}
        {text('portfolioUrl', 'Portfolio / website', { placeholder: 'yoursite.com' })}
      </Group>

      <Group title="Work">
        {text('currentCompany', 'Current company', { required: true })}
        {text('currentRole', 'Current role', { required: true, placeholder: 'Product Analyst' })}
        {text('yearsOfExperience', 'Years of experience', { required: true, placeholder: '2.5' })}
        {text('noticePeriodDays', 'Notice period', { placeholder: '30 days, 2 months, Immediate' })}
        {text('currentCtcLpa', 'Current CTC (LPA)', { placeholder: '12', hint: 'Empty = left blank on forms' })}
        {text('expectedCtcLpa', 'Expected CTC (LPA)', { placeholder: '18', hint: 'Empty = left blank on forms' })}
        {text('sectors', 'Sectors', { wide: true, placeholder: 'Fintech, B2B SaaS' })}
        {text('skills', 'Skills', { area: 4, hint: 'One per line with years: "SQL - 3", "Figma, 1.5 years"', placeholder: 'SQL - 3\nFigma - 1\nA/B testing - 2' })}
        {text('education', 'Education', { area: 2, hint: 'One per line: "Degree, Institution, Year". If a name has a comma, use | instead: "B.Tech, CSE | IIT Delhi | 2021"', placeholder: 'B.Tech, IIT Delhi, 2021' })}
      </Group>

      <Group title="Location preferences">
        {tri('willingToRelocate', 'Willing to relocate?')}
        {text('preferredCities', 'Preferred cities', { placeholder: 'Bengaluru, Gurugram' })}
        {tri('hybridOk', 'Okay with hybrid?')}
        {tri('remoteOk', 'Okay with remote?')}
      </Group>

      <fieldset className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
        <legend className="px-1 text-sm font-semibold">Achievement stories (3 to 6)</legend>
        <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">The local LLM builds answers and cover letters only from these. Empty cards are ignored.</p>
        <div className="space-y-3">
          {f.achievements.map((a, i) => (
            <div key={i} className="rounded-md border border-slate-200 p-3 dark:border-slate-700">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-medium">Story {i + 1}</span>
                {f.achievements.length > 3 && (
                  <Button variant="ghost" className="text-xs" onClick={() => setF({ ...f, achievements: f.achievements.filter((_, j) => j !== i) })}>
                    Remove
                  </Button>
                )}
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {(
                  [
                    ['title', 'Title *', 'UPI autopay checkout revamp', 0],
                    ['tags', 'Tags', 'growth, payments, ai', 0],
                    ['context', 'Context', 'Situation or problem', 2],
                    ['action', 'What you did *', 'Redesigned the mandate flow and ran A/B tests', 2],
                    ['result', 'Result *', 'More users finished checkout', 2],
                    ['metrics', 'Metrics', '+18% conversion (one per line)', 2],
                  ] as const
                ).map(([k, label, ph, rows]) => {
                  const id = `pf-a${i}-${k}`;
                  return (
                    <div key={k}>
                      <label htmlFor={id} className="block text-xs font-medium">
                        {label}
                      </label>
                      {rows ? (
                        <textarea id={id} rows={rows} className={cx(inputCls, 'mt-0.5 w-full')} placeholder={ph} value={a[k]} onChange={(e) => setAch(i, { [k]: e.target.value })} />
                      ) : (
                        <input id={id} className={cx(inputCls, 'mt-0.5 w-full')} placeholder={ph} value={a[k]} onChange={(e) => setAch(i, { [k]: e.target.value })} />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        {f.achievements.length < 6 && (
          <Button className="mt-3" onClick={() => setF({ ...f, achievements: [...f.achievements, emptyAchievement()] })}>
            + Add a story
          </Button>
        )}
      </fieldset>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" type="submit">
          Save profile
        </Button>
        {stored && (
          <Button
            variant="ghost"
            onClick={() => {
              setF(profileToForm(stored.data));
              setOut({});
            }}
          >
            Undo my edits
          </Button>
        )}
      </div>
      <Messages {...out} />
    </form>
  );
}
