import type { LLMProvider } from '../src/llm/types';
import type { Fetcher } from '../src/sources/http';

/** LLM that returns canned outputs in order and records prompts (lives here so importing it re-runs no tests). */
export function scriptedLLM(outputs: (string | Error)[]): LLMProvider & { prompts: string[] } {
  const prompts: string[] = [];
  return {
    id: 'ollama',
    prompts,
    available: async () => ({ provider: 'ollama', state: 'available', detail: 'fake' }),
    generate: async (p) => {
      prompts.push(p);
      const o = outputs.shift();
      if (o === undefined) throw new Error('scripted LLM: no more outputs');
      if (o instanceof Error) throw o;
      return o;
    },
  };
}

/** Fetcher that serves fixtures by URL substring; records requested URLs. */
export function fixtureFetcher(routes: Record<string, string | (() => never)>): Fetcher & { calls: string[] } {
  const calls: string[] = [];
  const find = (url: string) => {
    calls.push(url);
    const hit = Object.entries(routes).find(([k]) => url.includes(k));
    if (!hit) throw new Error(`no fixture for ${url}`);
    return typeof hit[1] === 'function' ? hit[1]() : hit[1];
  };
  return { calls, text: async (u) => find(u), json: async (u) => JSON.parse(find(u)) };
}

