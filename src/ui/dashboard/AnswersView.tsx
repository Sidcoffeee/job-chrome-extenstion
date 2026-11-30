import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { db } from '../../db/schema';
import { saveAnswers } from '../../db/repo';
import type { Answer } from '../../db/types';
import { normalizeQuestion } from '../../forms/options';
import { Button, cx, fmtDateTime, inputCls } from '../components/ui';

const SOURCE: Record<Answer['source'], { label: string; cls: string }> = {
  manual: { label: 'Yours', cls: 'bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200' },
  profile: { label: 'Profile', cls: 'bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200' },
  llm: { label: 'Generated', cls: 'bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200' },
};

function Row({ a }: { a: Answer }) {
  const [text, setText] = useState(a.answer);
  const dirty = text !== a.answer;
  return (
    <li className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <span className="font-medium">{a.question}</span>
        <span className={cx('rounded px-1.5 py-0.5 text-xs', SOURCE[a.source].cls)}>{SOURCE[a.source].label}</span>
        <span className="ml-auto text-xs text-slate-500">{fmtDateTime(a.updatedAt)}</span>
      </div>
      <label className="block">
        <span className="sr-only">Answer to: {a.question}</span>
        <textarea className={`${inputCls} w-full`} rows={Math.min(8, Math.max(2, Math.ceil(text.length / 90)))} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="mt-2 flex gap-2">
        <Button
          variant="primary"
          disabled={!dirty || !text.trim()}
          onClick={() => void db.answers.update(a.id!, { answer: text.trim(), source: 'manual', updatedAt: Date.now() })}
          title="Saving marks it as your answer: generated answers never overwrite it"
        >
          Save
        </Button>
        {dirty && (
          <Button variant="ghost" onClick={() => setText(a.answer)}>
            Undo
          </Button>
        )}
        <Button variant="danger" className="ml-auto" onClick={() => void db.answers.delete(a.id!)}>
          Delete
        </Button>
      </div>
    </li>
  );
}

/** The answer bank: answers reused on later forms (your own, and generated ones not tied to one company). */
export function AnswersView() {
  const answers = useLiveQuery(() => db.answers.orderBy('updatedAt').reverse().toArray(), []);
  const [q, setQ] = useState('');
  const [newQ, setNewQ] = useState('');
  const [newA, setNewA] = useState('');
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return (answers ?? []).filter((a) => words.every((w) => `${a.question} ${a.answer}`.toLowerCase().includes(w)));
  }, [answers, q]);

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600 dark:text-slate-400">
        Answers reused when the same question appears on another form. Profile facts (name, CTC, notice period…) always come from your profile and are not stored here. Generated answers tied to one company
        (“Why do you want to join us?”) are not saved. On a form, type into the yellow fields and press <strong>Save my answers</strong> in the JobHunter panel to add them here.
      </p>
      <form
        className="grid gap-2 rounded-lg border border-dashed border-slate-300 p-3 sm:grid-cols-[1fr_2fr_auto] dark:border-slate-700"
        onSubmit={async (e) => {
          e.preventDefault();
          await saveAnswers(db, [{ questionNormalized: normalizeQuestion(newQ), question: newQ.trim(), answer: newA.trim(), source: 'manual', updatedAt: Date.now() }]);
          setNewQ('');
          setNewA('');
        }}
      >
        <label>
          <span className="sr-only">Question</span>
          <input className={`${inputCls} w-full`} placeholder="Question, e.g. How did you hear about us?" value={newQ} onChange={(e) => setNewQ(e.target.value)} />
        </label>
        <label>
          <span className="sr-only">Answer</span>
          <input className={`${inputCls} w-full`} placeholder="Your answer" value={newA} onChange={(e) => setNewA(e.target.value)} />
        </label>
        <Button type="submit" disabled={!newQ.trim() || !newA.trim()}>
          Add answer
        </Button>
      </form>
      <label className="block max-w-sm">
        <span className="sr-only">Search answers</span>
        <input className={`${inputCls} w-full`} placeholder="Search answers…" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      {answers && answers.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm text-slate-600 dark:border-slate-700">No saved answers yet.</p>
      ) : (
        <ul className="space-y-3">
          {shown.map((a) => (
            <Row key={`${a.id}-${a.updatedAt}`} a={a} />
          ))}
        </ul>
      )}
    </div>
  );
}
