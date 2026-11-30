import type { Company, SavedQuery } from './userData';

export const SOURCE_IDS = [
  'greenhouse',
  'lever',
  'ashby',
  'workable',
  'smartrecruiters',
  'reddit',
  'hn',
  'remoteok',
  'weworkremotely',
  'himalayas',
  'fintechpm',
  'googleQuery',
  'linkedinCapture',
] as const;
export type SourceId = (typeof SOURCE_IDS)[number];

export const SOURCE_LABELS: Record<SourceId, string> = {
  greenhouse: 'Greenhouse boards',
  lever: 'Lever boards',
  ashby: 'Ashby boards',
  workable: 'Workable boards',
  smartrecruiters: 'SmartRecruiters boards',
  reddit: 'Reddit (public .json)',
  hn: 'HN "Who is hiring" (Algolia)',
  remoteok: 'RemoteOK feed',
  weworkremotely: 'WeWorkRemotely feed',
  himalayas: 'Himalayas feed',
  fintechpm: 'The Fintech PM jobs page',
  googleQuery: 'Google queries (your Chrome, last 24h)',
  linkedinCapture: 'LinkedIn passive capture (pages you browse)',
};

export interface Criteria {
  titles: string[];
  lowPriorityTitles: string[];
  expMin: number;
  expMax: number;
  allowedLocations: string[];
  rejectLocationPatterns: string[];
}

export interface Settings {
  scheduleTime: string; // "HH:MM", local time
  sources: Record<SourceId, boolean>;
  criteria: Criteria;
  companies: Company[];
  queries: SavedQuery[];
  llm: {
    provider: 'nano' | 'ollama' | 'none';
    ollamaUrl: string;
    ollamaModel: string;
  };
  /** Sources stopped after a CAPTCHA/consent wall; skipped until the user resumes them. */
  paused: Partial<Record<SourceId, { at: number; reason: string }>>;
  form: {
    /** Upper word limit for open-ended answers when the form states none (the lower bound is 2/3 of it, max 80). */
    wordLimit: number;
    /** Generate a cover letter when a form has a cover-letter field. */
    coverLetters: boolean;
    /** Shareable link to your resume (e.g. Google Drive, "anyone with the link"), for forms that ask for a link or cannot take an upload. */
    resumeLink: string;
  };
}

export const DEFAULT_SETTINGS: Settings = {
  scheduleTime: '08:30',
  // Off by default: turning a source on (milestone 2) asks for its host permission.
  sources: Object.fromEntries(SOURCE_IDS.map((s) => [s, false])) as Record<SourceId, boolean>,
  criteria: {
    titles: ['Associate Product Manager', 'Product Manager', 'Product Associate', 'Associate Product Owner', 'Product Owner', 'APM'],
    lowPriorityTitles: ['Senior Product Manager', 'Sr Product Manager', 'Jr Product Manager', 'Junior Product Manager', 'Product Analyst'],
    expMin: 1,
    expMax: 3,
    // "Delhi NCR" = Delhi, Gurugram, Noida, Faridabad, Ghaziabad. Add "Remote" or "India" to widen.
    allowedLocations: ['Delhi NCR'],
    rejectLocationPatterns: ['US only', 'USA only', 'EU only', 'UK only', 'Europe only', 'North America only', 'Americas only', 'must be based in the US'],
  },
  companies: [],
  queries: [],
  llm: { provider: 'nano', ollamaUrl: 'http://localhost:11434', ollamaModel: 'llama3.2:3b' },
  paused: {},
  form: { wordLimit: 120, coverLetters: true, resumeLink: '' },
};

/** Milestone-1 default (all of India + remote); replaced by the stricter Delhi NCR default if never edited. */
const M1_DEFAULT_LOCATIONS = 'India|Bengaluru|Bangalore|Mumbai|Navi Mumbai|Pune|Delhi|New Delhi|NCR|Gurugram|Gurgaon|Noida|Hyderabad|Chennai|Kolkata|Ahmedabad|Jaipur|Chandigarh|Kochi|Indore|Coimbatore|Remote';

export const LOCATION_PRESETS: { label: string; value: string[] }[] = [
  { label: 'Delhi NCR only', value: ['Delhi NCR'] },
  { label: 'Delhi NCR + remote', value: ['Delhi NCR', 'Remote'] },
  { label: 'Anywhere in India', value: ['India'] },
  { label: 'India + remote', value: ['India', 'Remote'] },
];

/** Merge stored (possibly older/partial) settings onto defaults so new keys always exist. */
export function mergeSettings(stored: unknown): Settings {
  if (!stored || typeof stored !== 'object') return structuredClone(DEFAULT_SETTINGS);
  const s = stored as Partial<Settings>;
  return {
    ...structuredClone(DEFAULT_SETTINGS),
    ...s,
    sources: { ...DEFAULT_SETTINGS.sources, ...(s.sources ?? {}) },
    criteria: migrateCriteria({ ...DEFAULT_SETTINGS.criteria, ...(s.criteria ?? {}) }),
    llm: { ...DEFAULT_SETTINGS.llm, ...(s.llm ?? {}) },
    companies: s.companies ?? [],
    queries: s.queries ?? [],
    paused: s.paused ?? {},
    form: { ...DEFAULT_SETTINGS.form, ...(s.form ?? {}) },
  };
}

function migrateCriteria(c: Criteria): Criteria {
  if (c.allowedLocations.join('|') === M1_DEFAULT_LOCATIONS) return { ...c, allowedLocations: [...DEFAULT_SETTINGS.criteria.allowedLocations] };
  return c;
}
