import { htmlToText } from '../../parsers/text';
import type { AtsKind } from '../../lib/userData';
import { isoToMs, type AtsAdapter, type RawJob } from '../types';

// Public job-board JSON endpoints. One request per company (SmartRecruiters may page).

interface GhJob {
  id: number;
  title: string;
  absolute_url: string;
  location?: { name?: string };
  updated_at?: string;
  first_published?: string;
  content?: string;
  offices?: { name?: string; location?: string }[];
}

export const greenhouse: AtsAdapter = async ({ fetcher }, c) => {
  const data = await fetcher.json<{ jobs: GhJob[] }>(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(c.slug)}/jobs?content=true`);
  return (data.jobs ?? []).map(
    (j): RawJob => ({
      source: 'greenhouse',
      url: j.absolute_url,
      title: j.title,
      company: c.name,
      location: [j.location?.name, ...(j.offices ?? []).map((o) => o.location || o.name)].filter(Boolean).join('; '),
      description: htmlToText(j.content),
      postedAt: isoToMs(j.first_published ?? j.updated_at),
      applyUrl: j.absolute_url,
      applyMethod: 'ats',
    }),
  );
};

interface LeverJob {
  id: string;
  text: string;
  hostedUrl: string;
  applyUrl?: string;
  createdAt?: number;
  workplaceType?: string;
  categories?: { location?: string; allLocations?: string[]; commitment?: string };
  descriptionPlain?: string;
  additionalPlain?: string;
  lists?: { text: string; content: string }[];
}

export const lever: AtsAdapter = async ({ fetcher }, c) => {
  const data = await fetcher.json<LeverJob[]>(`https://api.lever.co/v0/postings/${encodeURIComponent(c.slug)}?mode=json`);
  if (!Array.isArray(data)) throw new Error('Lever returned an unexpected shape');
  return data.map((j): RawJob => {
    const locs = j.categories?.allLocations?.length ? j.categories.allLocations : [j.categories?.location];
    const remote = j.workplaceType === 'remote' ? ['Remote'] : [];
    return {
      source: 'lever',
      url: j.hostedUrl,
      title: j.text,
      company: c.name,
      location: [...locs, ...remote].filter(Boolean).join('; '),
      description: [j.descriptionPlain, ...(j.lists ?? []).map((l) => `${l.text}\n${htmlToText(l.content)}`), j.additionalPlain].filter(Boolean).join('\n\n'),
      postedAt: isoToMs(j.createdAt),
      applyUrl: j.applyUrl ?? j.hostedUrl,
      applyMethod: 'ats',
    };
  });
};

interface AshbyJob {
  title: string;
  location?: string;
  secondaryLocations?: { location?: string }[];
  isRemote?: boolean;
  isListed?: boolean;
  publishedAt?: string;
  jobUrl: string;
  applyUrl?: string;
  descriptionPlain?: string;
}

export const ashby: AtsAdapter = async ({ fetcher }, c) => {
  const data = await fetcher.json<{ jobs: AshbyJob[] }>(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(c.slug)}`);
  return (data.jobs ?? [])
    .filter((j) => j.isListed !== false)
    .map(
      (j): RawJob => ({
        source: 'ashby',
        url: j.jobUrl,
        title: j.title.trim(),
        company: c.name,
        location: [j.location, ...(j.secondaryLocations ?? []).map((s) => s.location), j.isRemote ? 'Remote' : ''].filter(Boolean).join('; '),
        description: j.descriptionPlain,
        postedAt: isoToMs(j.publishedAt),
        applyUrl: j.applyUrl ?? j.jobUrl,
        applyMethod: 'ats',
      }),
    );
};

interface WorkableJob {
  title: string;
  url: string;
  application_url?: string;
  shortlink?: string;
  city?: string;
  state?: string;
  country?: string;
  telecommuting?: boolean;
  published_on?: string;
  created_at?: string;
  experience?: string;
  locations?: { city?: string; region?: string; country?: string; hidden?: boolean }[];
}

export const workable: AtsAdapter = async ({ fetcher }, c) => {
  const data = await fetcher.json<{ name?: string; jobs: WorkableJob[] }>(`https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(c.slug)}`);
  return (data.jobs ?? []).map((j): RawJob => {
    const locs = j.locations?.length
      ? j.locations.filter((l) => !l.hidden).map((l) => [l.city, l.region, l.country].filter(Boolean).join(', '))
      : [[j.city, j.state, j.country].filter(Boolean).join(', ')];
    return {
      source: 'workable',
      url: j.url,
      title: j.title,
      company: c.name,
      location: [...locs, j.telecommuting ? 'Remote' : ''].filter(Boolean).join('; '),
      description: j.experience ? `Experience level: ${j.experience}` : undefined,
      postedAt: isoToMs(j.published_on ?? j.created_at),
      applyUrl: j.application_url ?? j.url,
      applyMethod: 'ats',
    };
  });
};

interface SrPosting {
  id: string;
  name: string;
  releasedDate?: string;
  company?: { identifier?: string; name?: string };
  location?: { city?: string; country?: string; remote?: boolean; hybrid?: boolean; fullLocation?: string };
  experienceLevel?: { label?: string };
}

export const smartrecruiters: AtsAdapter = async ({ fetcher }, c) => {
  const out: RawJob[] = [];
  for (let offset = 0; offset < 300; offset += 100) {
    const page = await fetcher.json<{ totalFound: number; content: SrPosting[] }>(
      `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(c.slug)}/postings?limit=100&offset=${offset}`,
    );
    for (const p of page.content ?? []) {
      const loc = p.location;
      const country = loc?.country?.toLowerCase() === 'in' ? 'India' : loc?.country?.toUpperCase();
      out.push({
        source: 'smartrecruiters',
        url: `https://jobs.smartrecruiters.com/${encodeURIComponent(p.company?.identifier ?? c.slug)}/${p.id}`,
        title: p.name,
        company: p.company?.name ?? c.name,
        location: [loc?.fullLocation?.replace(/,\s*,/g, ',') || [loc?.city, country].filter(Boolean).join(', '), loc?.remote ? 'Remote' : '']
          .filter(Boolean)
          .join('; '),
        description: p.experienceLevel?.label ? `Experience level: ${p.experienceLevel.label}` : undefined,
        postedAt: isoToMs(p.releasedDate),
        applyUrl: `https://jobs.smartrecruiters.com/${encodeURIComponent(p.company?.identifier ?? c.slug)}/${p.id}`,
        applyMethod: 'ats',
      });
    }
    if (!page.content?.length || offset + 100 >= (page.totalFound ?? 0)) break;
  }
  return out;
};

export const ATS_ADAPTERS: Record<AtsKind, AtsAdapter> = { greenhouse, lever, ashby, workable, smartrecruiters };
