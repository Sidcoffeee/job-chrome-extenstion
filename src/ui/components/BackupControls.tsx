import { useRef, useState } from 'react';
import { db } from '../../db/schema';
import { exportBackup, importBackup } from '../../db/backup';
import { downloadText, stamp } from '../../lib/exporters';
import { parseJsonText } from '../../profile/validate';
import { Button, Messages } from './ui';

export function BackupControls({ compact = false }: { compact?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ ok?: string; errors?: string[] }>({});

  async function onExport() {
    const backup = await exportBackup(db);
    downloadText(`jobhunter-backup_${stamp()}.json`, JSON.stringify(backup, null, 2), 'application/json');
    setMsg({ ok: `Backup saved (${backup.tables.jobs.length} jobs, ${backup.tables.events.length} events).` });
  }

  async function onFile(file: File) {
    const parsed = parseJsonText(await file.text());
    if (!parsed.ok) return setMsg({ errors: [parsed.error] });
    if (!window.confirm('Importing a backup REPLACES everything currently stored (jobs, events, profile, resume, settings). Continue?')) return;
    try {
      const counts = await importBackup(db, parsed.value);
      setMsg({ ok: `Restored ${counts.jobs} jobs, ${counts.events} events, ${counts.runs} runs, ${counts.files} files.` });
    } catch (e) {
      setMsg({ errors: [e instanceof Error ? e.message : String(e)] });
    }
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        <Button onClick={onExport} title="Download everything, including your resume, as one JSON file">
          {compact ? 'Backup (JSON)' : 'Export full backup (JSON)'}
        </Button>
        <Button onClick={() => input.current?.click()}>Import backup…</Button>
        <input
          ref={input}
          type="file"
          accept="application/json,.json"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void onFile(f);
          }}
        />
      </div>
      <Messages errors={msg.errors} ok={msg.ok} />
    </div>
  );
}
