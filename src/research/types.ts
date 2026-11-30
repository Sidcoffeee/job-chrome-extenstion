import type { CompanyFacts, CompanyType, Person, Rating, SizeRange, Sourced } from './parse';

export interface ResearchQuery {
  label: string;
  q: string;
  results: number;
  blocked?: string;
}

/** One company's research, kept in IndexedDB (table `research`) and updated live while it runs. */
export interface CompanyResearch {
  id?: number;
  /** companyKey(name): one record per company. */
  key: string;
  name: string;
  status: 'running' | 'done' | 'partial' | 'error';
  step: number;
  steps: number;
  stepLabel: string;
  error?: string;
  startedAt: number;
  updatedAt: number;

  website?: Sourced<string>;
  size?: Sourced<SizeRange>;
  industry?: string;
  products: string[];
  summary?: string;
  facts?: CompanyFacts;
  type?: { type: CompanyType; why: string };
  ratings: Rating[];
  people: Person[];
  recruiters: Person[];
  emails: Sourced<string>[];
  fit?: { score: number; reasons: string[]; summary?: string };
  worth?: { score: number; parts: { label: string; value: number; max: number }[] };
  llmNote?: string;
  queries: ResearchQuery[];
}
