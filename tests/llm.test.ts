import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/lib/settings';
import { NanoProvider, OllamaProvider } from '../src/llm/providers';
import { cleanModelText, extractJson, generateJson, LLMUnavailableError, type LLMProvider } from '../src/llm/types';
import { CoverLetterSchema, COVER_LETTER_JSON_SCHEMA } from '../src/llm/formPrompts';
import { PostVerdictSchema, POST_VERDICT_JSON_SCHEMA, type PostVerdict } from '../src/llm/prompts';
import { classifyPost } from '../src/parsers/classifyPost';
import { post } from './postParser.test';

const C = DEFAULT_SETTINGS.criteria;

/** Scripted fake provider: returns the queued outputs in order and records prompts. */
export function fakeLLM(outputs: (string | Error)[], id: 'nano' | 'ollama' = 'nano'): LLMProvider & { prompts: string[] } {
  const prompts: string[] = [];
  return {
    id,
    prompts,
    available: async () => ({ provider: id, state: 'available', detail: 'fake' }),
    generate: async (p) => {
      prompts.push(p);
      const o = outputs.shift();
      if (o === undefined) throw new Error('fake LLM: no more outputs');
      if (o instanceof Error) throw o;
      return o;
    },
  };
}
const verdict = (v: Partial<PostVerdict>) =>
  JSON.stringify({ isHiringPost: true, isTargetRole: true, title: null, company: null, location: null, expMin: null, expMax: null, reason: 'hiring APM', ...v });

describe('generateJson (small-model hygiene)', () => {
  it('accepts fenced JSON, retries once on garbage, then gives up gracefully', async () => {
    expect(extractJson('Sure!\n```json\n{"a":1}\n```')).toEqual({ a: 1 });
    const ok = await generateJson(fakeLLM(['not json', verdict({})]), 'p', PostVerdictSchema, POST_VERDICT_JSON_SCHEMA);
    expect(ok.value?.isHiringPost).toBe(true);
    const bad = await generateJson(fakeLLM(['nope', '{"isHiringPost":"yes"}']), 'p', PostVerdictSchema, POST_VERDICT_JSON_SCHEMA);
    expect(bad).toMatchObject({ value: null, error: expect.stringMatching(/schema mismatch/) });
  });
});

describe('classifyPost', () => {
  it('drops noise with rules alone: the LLM is never called', async () => {
    const llm = fakeLLM([]);
    for (const f of ['noise-whatsapp.txt', 'noise-open-to-work.txt', 'noise-advice.txt']) expect((await classifyPost(post(f), C, llm)).accept).toBe(false);
    expect(llm.prompts).toHaveLength(0);
  });

  it('accepts the email-apply post and keeps the regex fields (email never comes from the LLM)', async () => {
    const r = await classifyPost(post('email-apply.txt'), C, fakeLLM([verdict({ company: 'KreditPe' })]));
    expect(r).toMatchObject({ accept: true, method: 'llm' });
    expect(r.raw).toMatchObject({ source: 'linkedin-post', title: 'Associate Product Manager', company: 'KreditPe', location: 'Noida', applyEmail: 'priya.k@kreditpe.in', applyMethod: 'email' });
    expect(r.raw!.notes![0]).toMatch(/^Gemini Nano: hiring post/);
  });

  it('lets the LLM reject an "unclear" post, and fill gaps on another', async () => {
    const no = await classifyPost(post('unclear-referral.txt'), C, fakeLLM([verdict({ isHiringPost: false, reason: 'informal referral ask' })]));
    expect(no).toMatchObject({ accept: false, reason: 'Gemini Nano: not a hiring post (informal referral ask)' });
    const yes = await classifyPost(
      { source: 'reddit', url: 'https://reddit.com/r/x/1', text: 'Opening for a Product Manager at our startup. 2 to 3 years. DM me.' },
      C,
      fakeLLM([verdict({ company: 'our startup', expMin: 2, expMax: 3 })]),
    );
    expect(yes.accept).toBe(true);
    expect(yes.raw!.notes).toContain('Filled by Gemini Nano: company');
  });

  it('discards invented values that are not in the post (anti-hallucination)', async () => {
    const r = await classifyPost(
      { source: 'reddit', url: 'https://reddit.com/r/x/2', text: "We're hiring a Product Manager. DM for details." },
      C,
      fakeLLM([verdict({ company: 'Google', location: 'Gurugram', expMin: 2, expMax: 4 })]),
    );
    expect(r.raw).toMatchObject({ company: 'Unknown company', location: '' });
    expect(r.raw!.description).not.toMatch(/Experience/);
  });

  it('falls back to rules when the LLM is unavailable, and says so', async () => {
    const down = fakeLLM([new LLMUnavailableError('model not downloaded')]);
    const ok = await classifyPost(post('link-apply.txt'), C, down);
    expect(ok).toMatchObject({ accept: true, method: 'regex-fallback' });
    expect(ok.raw!.notes).toContain('LLM unavailable; used rules only');
    const unclear = await classifyPost(post('unclear-referral.txt'), C, undefined);
    expect(unclear).toMatchObject({ accept: false, method: 'regex-fallback' });
  });
});

describe('providers', () => {
  it('Nano: reports availability states and passes the JSON schema as responseConstraint', async () => {
    const calls: unknown[] = [];
    const lm = {
      availability: async () => 'available' as const,
      create: async () => ({
        prompt: async (_p: string, o?: { responseConstraint?: unknown }) => {
          calls.push(o?.responseConstraint);
          return verdict({});
        },
        destroy: () => undefined,
      }),
    };
    const nano = new NanoProvider(lm);
    expect((await nano.available()).state).toBe('available');
    await nano.generate('x', { schema: POST_VERDICT_JSON_SCHEMA });
    expect(calls[0]).toBe(POST_VERDICT_JSON_SCHEMA);
    expect((await new NanoProvider(undefined).available()).state).toBe('unavailable');
    await expect(new NanoProvider({ ...lm, availability: async () => 'downloadable' as const }).generate('x')).rejects.toBeInstanceOf(LLMUnavailableError);
  });

  it('Ollama: model check, schema in "format", and a clear hint on 403', async () => {
    const bodies: Record<string, unknown>[] = [];
    const fake = (async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/tags')) return new Response(JSON.stringify({ models: [{ name: 'llama3.2:3b' }] }));
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ response: verdict({}) }));
    }) as typeof fetch;
    const o = new OllamaProvider('http://localhost:11434/', 'llama3.2:3b', fake);
    expect((await o.available()).state).toBe('available');
    expect((await new OllamaProvider('http://localhost:11434', 'qwen2.5:3b', fake).available()).detail).toMatch(/ollama pull qwen2.5:3b/);
    await o.generate('hi', { schema: { type: 'object' } });
    expect(bodies[0]).toMatchObject({ model: 'llama3.2:3b', stream: false, format: { type: 'object' }, options: { temperature: 0 } });
    const forbidden = new OllamaProvider('http://localhost:11434', 'm', (async () => new Response('', { status: 403 })) as typeof fetch);
    expect((await forbidden.available()).detail).toMatch(/OLLAMA_ORIGINS/);
    await expect(forbidden.generate('x')).rejects.toBeInstanceOf(LLMUnavailableError);
  });
});

describe('cleanModelText (broken characters from local models)', () => {
  it('repairs U+FFFD, mojibake and fancy punctuation in a generated cover letter', async () => {
    const raw = JSON.stringify({ letter: 'I�m excited about the role � I led an end�to�end revamp. It’s “fast” — saved ₹12 lakh… Weâ€™re ready 🚀' });
    const out = await generateJson(fakeLLM([raw]), 'p', CoverLetterSchema, COVER_LETTER_JSON_SCHEMA);
    expect(out.value?.letter).toBe('I\'m excited about the role - I led an end-to-end revamp. It\'s "fast" - saved Rs 12 lakh... We\'re ready ');
    expect(out.value?.letter).not.toMatch(/[�—“]/);
  });
  it('leaves plain text alone', () => {
    expect(cleanModelText('{"a":"Plain text - with \\"quotes\\" and it\'s fine."}')).toBe('{"a":"Plain text - with \\"quotes\\" and it\'s fine."}');
  });
});
