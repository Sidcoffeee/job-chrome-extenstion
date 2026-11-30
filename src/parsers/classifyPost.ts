import type { Criteria } from '../lib/settings';
import { generateJson, LLMUnavailableError, type LLMProvider } from '../llm/types';
import { POST_SYSTEM, POST_VERDICT_JSON_SCHEMA, postVerdictPrompt, PostVerdictSchema, type PostVerdict } from '../llm/prompts';
import type { RawJob } from '../sources/types';
import { analyzeLocation } from './location';
import { parsePost, type CapturedPost, type ParsedPost } from './postParser';
import { matchTitle } from './title';

export interface ClassifyResult {
  accept: boolean;
  reason: string;
  method: 'regex' | 'llm' | 'regex-fallback';
  parsed: ParsedPost;
  llm?: PostVerdict;
  raw?: RawJob;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9@.]+/g, ' ').trim();

/** Anti-hallucination: keep an LLM value only if the post actually contains it. */
export function groundedValues(v: PostVerdict, post: CapturedPost, criteria: Pick<Criteria, 'titles' | 'lowPriorityTitles'>) {
  const hay = norm(`${post.title ?? ''} ${post.text} ${post.author ?? ''} ${post.authorHeadline ?? ''}`);
  const has = (s: string | null) => !!s && norm(s).length > 1 && hay.includes(norm(s));
  const textTags = analyzeLocation(`${post.title ?? ''}\n${post.text}`).tags;
  const locOk = (s: string | null) => !!s && (has(s) || (analyzeLocation(s).tags.length > 0 && analyzeLocation(s).tags.every((t) => textTags.includes(t))));
  const numOk = (n: number | null) => n != null && new RegExp(`(^|[^\\d.])${String(n).replace('.', '\\.')}([^\\d]|$)`).test(post.text);
  return {
    title: v.title && has(v.title) && matchTitle(v.title, criteria).tier !== 'none' ? v.title : undefined,
    company: has(v.company) ? v.company! : undefined,
    location: locOk(v.location) ? v.location! : undefined,
    expMin: numOk(v.expMin) ? v.expMin : null,
    expMax: numOk(v.expMax) ? v.expMax : null,
  };
}

export function toRawJob(post: CapturedPost, p: Pick<ParsedPost, 'title' | 'company' | 'location' | 'expMin' | 'expMax' | 'applyEmail' | 'applyUrl' | 'applyMethod'>, notes: string[]): RawJob {
  const exp = p.expMin != null ? `\nExperience: ${p.expMin}${p.expMax != null ? `-${p.expMax}` : '+'} years` : '';
  return {
    source: post.source === 'linkedin-post' ? 'linkedin-post' : post.source === 'google' ? 'googleQuery' : 'reddit',
    url: post.url,
    title: p.title!,
    company: p.company ?? (post.author ? `${post.author} (poster)` : 'Unknown company'),
    location: p.location ?? '',
    // Description drives the experience parser in the scorer; put the parsed range first so it wins.
    description: `${exp}\n${post.text}`.trim(),
    rawText: [post.author && `Author: ${post.author}${post.authorHeadline ? ` — ${post.authorHeadline}` : ''}`, post.title, post.text].filter(Boolean).join('\n\n'),
    postedAt: post.postedAt,
    applyEmail: p.applyEmail,
    applyUrl: p.applyUrl,
    applyMethod: p.applyMethod,
    notes,
  };
}

/**
 * Regex first (drops noise for free), then the local LLM decides "real hiring post for a target role?" and fills
 * gaps the regex left. Without an LLM, only clear regex "hiring" posts are kept.
 */
export async function classifyPost(post: CapturedPost, criteria: Criteria, llm?: LLMProvider): Promise<ClassifyResult> {
  const parsed = parsePost(post, criteria);
  if (parsed.verdict === 'noise') return { accept: false, reason: parsed.reason, method: 'regex', parsed };

  let llmNote: string | undefined;
  if (llm && llm.id !== 'none') {
    try {
      const prompt = postVerdictPrompt({ text: `${post.title ? `${post.title}\n` : ''}${post.text}`, author: post.author, headline: post.authorHeadline, targetTitles: criteria.titles });
      const { value, error } = await generateJson(llm, prompt, PostVerdictSchema, POST_VERDICT_JSON_SCHEMA, { system: POST_SYSTEM });
      if (value) {
        const tag = llm.id === 'nano' ? 'Gemini Nano' : 'Ollama';
        if (!value.isHiringPost) return { accept: false, reason: `${tag}: not a hiring post (${value.reason})`, method: 'llm', parsed, llm: value };
        if (!value.isTargetRole) return { accept: false, reason: `${tag}: not a target role (${value.reason})`, method: 'llm', parsed, llm: value };
        const g = groundedValues(value, post, criteria);
        const merged = {
          ...parsed,
          title: parsed.title ?? g.title,
          company: parsed.company ?? g.company,
          location: parsed.location ?? g.location,
          expMin: parsed.expMin ?? g.expMin,
          expMax: parsed.expMax ?? g.expMax,
        };
        if (!merged.title) return { accept: false, reason: `${tag} said target role, but no target title appears in the post`, method: 'llm', parsed, llm: value };
        const filled = (['company', 'location', 'expMin'] as const).filter((k) => parsed[k] == null && merged[k] != null);
        const notes = [`${tag}: hiring post for a target role (${value.reason})`, ...(filled.length ? [`Filled by ${tag}: ${filled.join(', ')}`] : [])];
        return { accept: true, reason: notes[0]!, method: 'llm', parsed, llm: value, raw: toRawJob(post, merged, notes) };
      }
      llmNote = `LLM gave no usable answer (${error}); used rules`;
    } catch (e) {
      llmNote = e instanceof LLMUnavailableError ? 'LLM unavailable; used rules only' : `LLM error; used rules only`;
    }
  } else {
    llmNote = 'No LLM configured; used rules only';
  }

  if (parsed.verdict === 'hiring') return { accept: true, reason: parsed.reason, method: 'regex-fallback', parsed, raw: toRawJob(post, parsed, [`Rules: ${parsed.reason}`, llmNote]) };
  return { accept: false, reason: `${parsed.reason}; ${llmNote}`, method: 'regex-fallback', parsed };
}
