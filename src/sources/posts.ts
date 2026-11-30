import type { JobHunterDB } from '../db/schema';
import { getSettings } from '../db/repo';
import type { Criteria } from '../lib/settings';
import type { LLMProvider, LLMStatus } from '../llm/types';
import { LLMUnavailableError } from '../llm/types';
import { classifyPost } from '../parsers/classifyPost';
import { canonicalizeUrl } from '../parsers/dedupe';
import type { CapturedPost } from '../parsers/postParser';
import { ingest } from './runner';
import type { RawJob } from './types';

/** Check availability once per batch instead of once per post. */
export function withCachedStatus(llm: LLMProvider): LLMProvider {
  let status: Promise<LLMStatus> | undefined;
  return {
    id: llm.id,
    available: () => (status ??= llm.available()),
    generate: async (prompt, opts) => {
      const s = await (status ??= llm.available());
      if (s.state !== 'available') throw new LLMUnavailableError(s.detail);
      return llm.generate(prompt, opts);
    },
  };
}

export interface ClassifyBatchResult {
  raws: RawJob[];
  skippedSeen: number;
  rejected: { url: string; reason: string }[];
}

/** Classify posts not seen before; remember every verdict so no post goes to the LLM twice. */
export async function classifyPosts(db: JobHunterDB, posts: CapturedPost[], criteria: Criteria, llm?: LLMProvider): Promise<ClassifyBatchResult> {
  const out: ClassifyBatchResult = { raws: [], skippedSeen: 0, rejected: [] };
  const model = llm ? withCachedStatus(llm) : undefined;
  const batch = new Set<string>();
  for (const post of posts) {
    if (!post.url || !post.text?.trim()) continue;
    const key = canonicalizeUrl(post.url);
    if (batch.has(key) || (await db.seen.get(key))) {
      out.skippedSeen++;
      continue;
    }
    batch.add(key);
    const r = await classifyPost(post, criteria, model);
    await db.seen.put({ key, ts: Date.now(), verdict: r.accept ? 'accepted' : 'rejected', reason: r.reason, source: post.source });
    if (r.accept && r.raw) out.raws.push(r.raw);
    else out.rejected.push({ url: post.url, reason: r.reason });
  }
  return out;
}

export interface CaptureResult {
  posts: number;
  jobsSeen: number;
  matched: number;
  newCount: number;
  skippedSeen: number;
}

/** Posts and job cards captured from pages the user is browsing (LinkedIn): classify, score, store. */
export async function ingestCaptured(db: JobHunterDB, input: { posts: CapturedPost[]; jobs: RawJob[] }, llm?: LLMProvider, now = Date.now()): Promise<CaptureResult> {
  const { criteria } = await getSettings(db);
  const c = await classifyPosts(db, input.posts, criteria, llm);
  const counts = await ingest(db, [...c.raws, ...input.jobs], now);
  return { posts: input.posts.length, jobsSeen: input.jobs.length, matched: counts.found, newCount: counts.newCount, skippedSeen: c.skippedSeen };
}
