import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { db } from '../../db/schema';
import { requestRunNow } from '../../lib/messages';
import { Button } from './ui';

/** Starts a discovery run via the service worker and shows live progress from the runs table. */
export function RunNowButton() {
  const [note, setNote] = useState<string>();
  const running = useLiveQuery(() => db.runs.where('status').equals('running').last(), []);
  const done = running?.tasks?.filter((t) => t.status !== 'pending').length ?? 0;
  const total = running?.tasks?.length ?? 0;
  return (
    <span className="inline-flex items-center gap-2">
      <span className="text-xs text-slate-600 dark:text-slate-400" role="status" aria-live="polite">
        {running ? `Running… ${done}/${total}` : note}
      </span>
      <Button
        variant="primary"
        disabled={!!running}
        onClick={async () => {
          setNote('Starting…');
          const r = await requestRunNow();
          setNote(r.ok ? (r.started ? (r.reason ?? 'Started.') : r.reason) : r.error);
        }}
      >
        Run now
      </Button>
    </span>
  );
}
