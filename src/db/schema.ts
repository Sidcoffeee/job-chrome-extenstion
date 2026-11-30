import Dexie, { type EntityTable } from 'dexie';
import type { CompanyResearch } from '../research/types';
import type { Answer, Job, JobEvent, ProfileRecord, Run, SeenPost, SettingRecord, StoredFile } from './types';

export class JobHunterDB extends Dexie {
  jobs!: EntityTable<Job, 'id'>;
  events!: EntityTable<JobEvent, 'id'>;
  answers!: EntityTable<Answer, 'id'>;
  runs!: EntityTable<Run, 'id'>;
  profile!: EntityTable<ProfileRecord, 'id'>;
  files!: EntityTable<StoredFile, 'id'>;
  settings!: EntityTable<SettingRecord, 'key'>;
  seen!: EntityTable<SeenPost, 'key'>;
  research!: EntityTable<CompanyResearch, 'id'>;

  constructor(name = 'jobhunter') {
    super(name);
    // Only indexed fields are listed. Add new versions below; never edit a shipped one.
    this.version(1).stores({
      jobs: '++id, &canonicalUrl, dedupeKey, company, source, applyMethod, status, score, foundAt, postedAt',
      events: '++id, jobId, type, ts, [jobId+ts]',
      answers: '++id, &questionNormalized, updatedAt',
      runs: '++id, startedAt, status',
      profile: 'id',
      files: 'id',
      settings: 'key',
    });
    this.version(2).stores({ seen: '&key, ts, verdict' });
    this.version(3).stores({ research: '++id, &key, name, updatedAt, status' });
  }
}

export const TABLE_NAMES = ['jobs', 'events', 'answers', 'runs', 'profile', 'files', 'settings', 'seen', 'research'] as const;
export type TableName = (typeof TABLE_NAMES)[number];

export const db = new JobHunterDB();
