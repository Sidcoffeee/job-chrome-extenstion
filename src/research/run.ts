// Company research run: ~9 Google searches in the user's own Chrome (spaced like discovery queries), parsed by
// rules, then one optional local-LLM call for the industry / product summary and the fit write-up.
// The record in IndexedDB is updated after every step, so the dashboard shows progress live. A CAPTCHA stops
// the run and keeps what was found so far (status "partial").

import { z } from 'zod';
import type { JobHunterDB } from '../db/schema';
import { generateJson, LLMUnavailableError, type LLMProvider } from '../llm/types';
import type { Profile } from '../profile/schema';
import type { GoogleResultItem, GoogleSearchResult } from '../sources/types';
import { classifyType, companyKey, findEmails, findFacts, findRating, findSize, fitScore, guessWebsite, parsePeople, topPeople, worthScore } from './parse';
import type { CompanyResearch } from './types';

export type ResearchSearch = (q: string) => Promise<GoogleSearchResult>;

export function researchQueries(name: string, domain?: string): { label: string; q: string }[] {
  const n = `"${name.replace(/"/g, '')}"`;
  return [
    { label: 'Overview', q: `${n} company industry employees founded headquarters` },
    { label: 'LinkedIn page', q: `site:linkedin.com/company ${n}` },
    { label: 'Products', q: `${n} products platform software customers` },
    { label: 'Funding and type', q: `${n} (funding OR raised OR "series a" OR "family owned" OR MNC OR subsidiary)` },
    { label: 'Glassdoor', q: `site:glassdoor.co.in OR site:glassdoor.com ${n} reviews` },
    { label: 'AmbitionBox', q: `site:ambitionbox.com ${n} reviews` },
    { label: 'Senior people', q: `site:linkedin.com/in ${n} (founder OR CEO OR director OR head OR VP OR manager)` },
    { label: 'Recruiters', q: `site:linkedin.com/in ${n} (recruiter OR "talent acquisition" OR HR)` },
    { label: 'Recruiter email', q: domain ? `"@${domain}" (hr OR careers OR hiring OR recruiter OR talent)` : `${n} (hr OR careers OR hiring) email "@"` },
  ];
}

const SummarySchema = z.object({
  industry: z.string().nullable(),
  products: z.array(z.string()).max(8).nullable(),
  summary: z.string().nullable(),
  fit: z.string().nullable(),
});
const SUMMARY_JSON_SCHEMA = {
  type: 'object',
  properties: {
    industry: { type: ['string', 'null'] },
    products: { type: ['array', 'null'], items: { type: 'string' }, maxItems: 8 },
    summary: { type: ['string', 'null'] },
    fit: { type: ['string', 'null'] },
  },
  required: ['industry', 'products', 'summary', 'fit'],
};

const RESEARCH_SYSTEM =
  'You summarise a company for a job seeker using ONLY the search results given. If the results do not say something, use null. Never invent products, numbers or facts. Plain ASCII punctuation only.';

function summaryPrompt(name: string, results: GoogleResultItem[], me: string) {
  const lines = results.slice(0, 30).map((r, i) => `[${i + 1}] ${r.title} :: ${r.snippet}`);
  return `COMPANY: ${name}

SEARCH RESULTS:
${lines.join('\n')}

ME (the job seeker):
${me}

Return JSON:
- industry: the company's industry in 2-5 words
- products: names of its products / software / platforms (up to 8), exactly as written in the results
- summary: 2 sentences on what the company does
- fit: 2-3 sentences on how my background matches or does not match this company, using only the facts above`;
}

/** Industry as LinkedIn / AmbitionBox snippets state it, when no LLM is available. */
export function industryFromSnippets(results: GoogleResultItem[]): string | undefined {
  for (const r of results) {
    const m = /\bindustry\s*[:\-]?\s*([A-Z][A-Za-z&,/ -]{3,40}?)(?:\s*[·|.;]|\s+company size|\s+\d|$)/i.exec(`${r.title} ${r.snippet}`);
    if (m) return m[1]!.trim();
  }
  return undefined;
}

export interface ResearchDeps {
  db: JobHunterDB;
  search: ResearchSearch;
  llm: LLMProvider;
  profile: Profile | null;
  now?: () => number;
}

export async function researchCompany(name: string, deps: ResearchDeps): Promise<CompanyResearch> {
  const { db, search, llm, profile } = deps;
  const now = deps.now ?? Date.now;
  const key = companyKey(name) || name.toLowerCase();
  const existing = await db.research.where('key').equals(key).first();
  const rec: CompanyResearch = {
    id: existing?.id,
    key,
    name: name.trim(),
    status: 'running',
    step: 0,
    steps: researchQueries(name).length + 1,
    stepLabel: 'Starting',
    startedAt: now(),
    updatedAt: now(),
    products: [],
    ratings: [],
    people: [],
    recruiters: [],
    emails: [],
    queries: [],
  };
  const save = async () => {
    rec.updatedAt = now();
    rec.id = await db.research.put({ ...rec });
  };
  await save();

  const all: GoogleResultItem[] = [];
  const byLabel = new Map<string, GoogleResultItem[]>();
  let domain: string | undefined;
  let blocked: string | undefined;

  for (const { label } of researchQueries(name)) {
    // The email query needs the website found by the earlier ones, so queries are rebuilt each step.
    const q = researchQueries(name, domain).find((x) => x.label === label)!.q;
    rec.step++;
    rec.stepLabel = `Searching: ${label}`;
    await save();
    let res: GoogleSearchResult;
    try {
      res = await search(q);
    } catch (e) {
      rec.queries.push({ label, q, results: 0, blocked: e instanceof Error ? e.message : String(e) });
      continue;
    }
    if (res.blocked) {
      blocked = res.blocked;
      rec.queries.push({ label, q, results: 0, blocked: res.blocked });
      break;
    }
    rec.queries.push({ label, q, results: res.results.length });
    byLabel.set(label, res.results);
    all.push(...res.results);
    // Update what we can after each search, so the page fills in as it goes.
    if (!rec.website) rec.website = guessWebsite(all, name) ?? undefined;
    domain = rec.website?.value;
    rec.size = findSize(all) ?? undefined;
    rec.industry = rec.industry ?? industryFromSnippets(all);
    const g = findRating(byLabel.get('Glassdoor') ?? [], 'glassdoor', name);
    const a = findRating(byLabel.get('AmbitionBox') ?? [], 'ambitionbox', name);
    rec.ratings = [g, a].filter((x) => x !== null);
    const people = topPeople(parsePeople(all, name));
    rec.people = people.top;
    rec.recruiters = people.recruiters;
    rec.emails = findEmails(all, domain);
    rec.facts = findFacts(all);
    rec.type = classifyType(rec.size?.value ?? null, rec.facts);
  }

  // LLM summary (optional).
  rec.step = rec.steps;
  rec.stepLabel = 'Summarising';
  await save();
  const me = profile
    ? [`Role: ${profile.currentRole} at ${profile.currentCompany}, ${profile.yearsOfExperience} years`, `Sectors: ${profile.sectors.join(', ') || 'none listed'}`, `Skills: ${profile.skills.map((s) => s.name).join(', ') || 'none listed'}`, ...profile.achievements.map((x) => `Achievement: ${x.title} - ${x.result}`)].join('\n')
    : 'No profile imported.';
  if (all.length) {
    try {
      const r = await generateJson(llm, summaryPrompt(name, all, me), SummarySchema, SUMMARY_JSON_SCHEMA, { system: RESEARCH_SYSTEM });
      if (r.value) {
        const corpus = all.map((x) => `${x.title} ${x.snippet}`).join(' ').toLowerCase();
        rec.industry = r.value.industry?.trim() || rec.industry;
        // Keep only products the results actually name.
        rec.products = (r.value.products ?? []).map((p) => p.trim()).filter((p) => p && corpus.includes(p.toLowerCase()));
        rec.summary = r.value.summary?.trim() || undefined;
        rec.fit = { score: 0, reasons: [], summary: r.value.fit?.trim() || undefined };
      } else rec.llmNote = `Summary not generated (${r.error ?? 'no answer'})`;
    } catch (e) {
      rec.llmNote = e instanceof LLMUnavailableError ? e.message : `Summary failed: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  const companyText = [rec.industry, rec.summary, ...rec.products, ...all.map((x) => `${x.title} ${x.snippet}`)].filter(Boolean).join(' ');
  const fit = fitScore({ sectors: profile?.sectors ?? [], skills: profile?.skills.map((s) => s.name) ?? [], role: profile?.currentRole ?? '' }, companyText, [...rec.people, ...parsePeople(all, name)]);
  rec.fit = { ...fit, summary: rec.fit?.summary };
  rec.worth = worthScore(rec.ratings, fit.score, rec.type?.type ?? 'Unknown');
  rec.status = blocked ? 'partial' : all.length ? 'done' : 'error';
  rec.error = blocked ? `${blocked}. Results so far are kept; solve it in a Google tab, then press Research again.` : all.length ? undefined : 'No search results came back.';
  rec.stepLabel = rec.status === 'done' ? 'Done' : rec.status === 'partial' ? 'Stopped early' : 'Failed';
  await save();
  return rec;
}
