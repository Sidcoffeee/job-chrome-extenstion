import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { JobHunterDB } from '../src/db/schema';
import { addFoundJob, bulkSkip, getSettings, logEvent, saveFile, saveProfile, saveSettings } from '../src/db/repo';
import { exportBackup, importBackup } from '../src/db/backup';
import { validateProfile } from '../src/profile/validate';
import { loadDemoData, removeDemoData } from '../src/dev/demoData';

// Milestone 1 integration test: import → track → back up → restore into a fresh database.

const dbs: JobHunterDB[] = [];
const fresh = (name: string) => {
  const d = new JobHunterDB(`${name}-${Math.random()}`);
  dbs.push(d);
  return d;
};
afterEach(async () => {
  for (const d of dbs.splice(0)) await d.delete();
});

describe('database + backup round trip', () => {
  it('tracks events, dedupes, and restores everything including the resume bytes', async () => {
    const db = fresh('a');

    const p = validateProfile(JSON.parse(readFileSync(new URL('./fixtures/user-data/profile.json', import.meta.url), 'utf8')));
    if (!p.ok) throw new Error(p.errors.join('\n'));
    await saveProfile(db, p.value);
    const pdf = readFileSync(new URL('./fixtures/user-data/resume.pdf', import.meta.url));
    const pdfBytes = pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength);
    await saveFile(db, { id: 'resume', name: 'resume.pdf', mimeType: 'application/pdf', size: pdf.byteLength, data: pdfBytes });
    await saveSettings(db, { scheduleTime: '07:15' });

    const job = { canonicalUrl: 'https://jobs.example/1', dedupeKey: 'acme|apm|noida', title: 'APM', company: 'Acme', location: 'Noida', source: 'greenhouse', applyMethod: 'ats' as const, foundAt: Date.now(), score: 70, scoreReasons: [] };
    const id = await addFoundJob(db, job);
    expect(id).toBeTypeOf('number');
    expect(await addFoundJob(db, job)).toBeNull(); // same URL
    expect(await addFoundJob(db, { ...job, canonicalUrl: 'https://other.example/1' })).toBeNull(); // same company/title/location

    await logEvent(db, id!, 'form_filled', { green: 10, blue: 2, yellow: 1 });
    expect((await db.jobs.get(id!))?.status).toBe('form_filled');
    await bulkSkip(db, [id!]);
    expect((await db.jobs.get(id!))?.status).toBe('skipped');
    expect((await db.events.where('jobId').equals(id!).toArray()).map((e) => e.type)).toEqual(['found', 'form_filled', 'status_changed']);

    // JSON round trip, exactly as the file download/upload would do it.
    const backup = JSON.parse(JSON.stringify(await exportBackup(db)));
    const restored = fresh('b');
    const counts = await importBackup(restored, backup);
    expect(counts).toMatchObject({ jobs: 1, events: 3, profile: 1, files: 1, settings: 1 });
    expect((await getSettings(restored)).scheduleTime).toBe('07:15');
    expect((await restored.profile.get('me'))?.data.name).toBe(p.value.name);
    const resume = await restored.files.get('resume');
    expect(new Uint8Array(resume!.data!)).toEqual(new Uint8Array(pdfBytes));
  });

  it('rejects a non-backup file without touching existing data', async () => {
    const db = fresh('c');
    await saveSettings(db, { scheduleTime: '09:00' });
    await expect(importBackup(db, { hello: 'world' })).rejects.toThrow(/not a JobHunter backup/);
    expect((await getSettings(db)).scheduleTime).toBe('09:00');
  });

  it('demo data loads once and removes cleanly', async () => {
    const db = fresh('d');
    expect(await loadDemoData(db)).toBe(6);
    expect(await loadDemoData(db)).toBe(0);
    expect(await removeDemoData(db)).toBe(6);
    expect(await db.events.count()).toBe(0);
  });
});
