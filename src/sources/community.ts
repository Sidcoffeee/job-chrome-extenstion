import { findRoleInText } from '../parsers/title';
import { analyzeLocation } from '../parsers/location';
import type { CapturedPost } from '../parsers/postParser';
import { firstEmail, htmlToText, URL_RE } from '../parsers/text';
import { applyMethodFor, isoToMs, type RawJob, type SourceContext } from './types';

// Reddit: posts go through the hiring-post classifier (regex + local LLM). Hacker News comments are structured
// ("Company | Role | Location"), so they are parsed directly.

export const SUBREDDITS = ['ProductManagement', 'developersIndia', 'indiajobs', 'IndianProductManagers'];

interface RedditChild {
  data: { title: string; selftext?: string; permalink: string; created_utc: number; author?: string; stickied?: boolean };
}

export async function fetchSubreddit(ctx: SourceContext, sub: string): Promise<RawJob[]> {
  if (!ctx.classify) throw new Error('post classifier not available in this context');
  const data = await ctx.fetcher.json<{ data?: { children?: RedditChild[] } }>(`https://www.reddit.com/r/${sub}/new.json?limit=50&raw_json=1`);
  const posts: CapturedPost[] = (data.data?.children ?? [])
    .filter(({ data: p }) => !p.stickied)
    .map(({ data: p }) => ({
      source: 'reddit',
      url: `https://www.reddit.com${p.permalink}`,
      text: `${p.title}

${p.selftext ?? ''}`,
      author: p.author ? `u/${p.author}` : undefined,
      postedAt: isoToMs(p.created_utc),
    }));
  return ctx.classify(posts);
}

interface HnHit {
  objectID: string;
  title?: string;
  created_at?: string;
  comment_text?: string;
  parent_id?: number;
}

/** Latest "Ask HN: Who is hiring?" thread, top-level comments mentioning product roles. */
export async function fetchHn(ctx: SourceContext): Promise<RawJob[]> {
  const stories = await ctx.fetcher.json<{ hits: HnHit[] }>('https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=5');
  const thread = stories.hits.find((h) => /who is hiring/i.test(h.title ?? ''));
  if (!thread) throw new Error('No "Who is hiring" thread found');
  const out: RawJob[] = [];
  const seen = new Set<string>();
  for (const q of ['product manager', 'product owner']) {
    const res = await ctx.fetcher.json<{ hits: HnHit[] }>(
      `https://hn.algolia.com/api/v1/search?tags=comment,story_${thread.objectID}&query=${encodeURIComponent(q)}&hitsPerPage=100`,
    );
    for (const h of res.hits) {
      if (String(h.parent_id) !== thread.objectID || seen.has(h.objectID) || !h.comment_text) continue;
      seen.add(h.objectID);
      const text = htmlToText(h.comment_text);
      const firstLine = text.split('\n')[0] ?? '';
      const parts = firstLine.split('|').map((s) => s.trim()).filter(Boolean);
      // Title = the pipe-separated segment naming the role ("Senior PM, Payments"), else the role phrase found in the body.
      const role = parts.find((p) => p.length <= 80 && findRoleInText(p, ctx.settings.criteria)) ?? findRoleInText(text, ctx.settings.criteria);
      if (!role) continue;
      const locPart = parts.filter((p) => analyzeLocation(p).tags.length || /remote|onsite|hybrid/i.test(p)).join('; ');
      const links = text.match(URL_RE) ?? [];
      const email = firstEmail(text);
      out.push({
        source: 'hn',
        url: `https://news.ycombinator.com/item?id=${h.objectID}`,
        title: role,
        company: (parts[0] ?? 'HN company').replace(/https?:\/\/\S+/, '').slice(0, 60).trim() || 'HN company',
        location: locPart || firstLine,
        description: text,
        rawText: text,
        postedAt: isoToMs(h.created_at),
        applyUrl: links.find((l) => !/ycombinator\.com/.test(l)),
        applyEmail: email,
        applyMethod: applyMethodFor(links[0], email),
      });
    }
  }
  return out;
}
