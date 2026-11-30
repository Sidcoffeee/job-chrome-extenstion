import type { JobHunterDB } from './schema';
import { TABLE_NAMES, type TableName } from './schema';
import type { StoredFile } from './types';

export const BACKUP_FORMAT = 'jobhunter-backup';
export const BACKUP_VERSION = 1;

type SerializedFile = Omit<StoredFile, 'data'> & { dataBase64?: string };

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  tables: Record<Exclude<TableName, 'files'>, unknown[]> & { files: SerializedFile[] };
}

export function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function fromBase64(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

/** Everything in the database, including the resume (base64), as one JSON-safe object. */
export async function exportBackup(db: JobHunterDB): Promise<Backup> {
  const [jobs, events, answers, runs, profile, files, settings, seen, research] = await Promise.all([
    db.jobs.toArray(),
    db.events.toArray(),
    db.answers.toArray(),
    db.runs.toArray(),
    db.profile.toArray(),
    db.files.toArray(),
    db.settings.toArray(),
    db.seen.toArray(),
    db.research.toArray(),
  ]);
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    tables: {
      jobs,
      events,
      answers,
      runs,
      profile,
      settings,
      seen,
      research,
      files: files.map(({ data, ...rest }) => (data ? { ...rest, dataBase64: toBase64(data) } : rest)),
    },
  };
}

export function checkBackup(data: unknown): { ok: true; backup: Backup } | { ok: false; error: string } {
  if (!data || typeof data !== 'object') return { ok: false, error: 'This file is not a JobHunter backup.' };
  const b = data as Partial<Backup>;
  if (b.format !== BACKUP_FORMAT) return { ok: false, error: 'This file is not a JobHunter backup (missing "format": "jobhunter-backup").' };
  if (typeof b.version !== 'number' || b.version > BACKUP_VERSION) {
    return { ok: false, error: `Backup version ${String(b.version)} is newer than this extension understands (${BACKUP_VERSION}). Update the extension first.` };
  }
  if (!b.tables || typeof b.tables !== 'object') return { ok: false, error: 'Backup has no "tables".' };
  for (const t of TABLE_NAMES) {
    const rows = (b.tables as Record<string, unknown>)[t];
    if (rows !== undefined && !Array.isArray(rows)) return { ok: false, error: `Backup table "${t}" is not a list.` };
  }
  return { ok: true, backup: b as Backup };
}

/** Replace all data with the backup's contents, in one transaction (all or nothing). */
export async function importBackup(db: JobHunterDB, data: unknown): Promise<Record<TableName, number>> {
  const res = checkBackup(data);
  if (!res.ok) throw new Error(res.error);
  const t = res.backup.tables;
  const files: StoredFile[] = (t.files ?? []).map(({ dataBase64, ...rest }) => (dataBase64 ? { ...rest, data: fromBase64(dataBase64) } : rest));
  const counts = {} as Record<TableName, number>;
  await db.transaction('rw', [db.jobs, db.events, db.answers, db.runs, db.profile, db.files, db.settings, db.seen, db.research], async () => {
    for (const name of TABLE_NAMES) {
      const table = db.table(name);
      await table.clear();
      const rows = name === 'files' ? files : ((t as Record<string, unknown[]>)[name] ?? []);
      await table.bulkAdd(rows);
      counts[name] = rows.length;
    }
  });
  return counts;
}
