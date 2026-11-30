import type { z } from 'zod';

export type ProviderId = 'nano' | 'ollama' | 'none';

export interface LLMStatus {
  provider: ProviderId;
  /** available = ready now; downloadable/downloading = Nano model not on disk yet. */
  state: 'available' | 'downloadable' | 'downloading' | 'unavailable' | 'error';
  detail: string;
}

export interface GenerateOptions {
  /** JSON schema the output must follow (Nano responseConstraint / Ollama format). */
  schema?: Record<string, unknown>;
  system?: string;
  maxWords?: number;
  signal?: AbortSignal;
}

export interface LLMProvider {
  readonly id: ProviderId;
  available(): Promise<LLMStatus>;
  generate(prompt: string, opts?: GenerateOptions): Promise<string>;
}

export class LLMUnavailableError extends Error {
  constructor(detail: string) {
    super(`LLM unavailable: ${detail}`);
    this.name = 'LLMUnavailableError';
  }
}

/** Pull a JSON object out of model output (tolerates code fences / leading prose). */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)?.[1] ?? text;
  const start = fenced.indexOf('{');
  const end = fenced.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no JSON object in model output');
  return JSON.parse(fenced.slice(start, end + 1));
}

/**
 * Small-model hygiene: schema-constrained call, validated with Zod, retried once, then null (caller falls back).
 * Never throws for model mistakes; throws LLMUnavailableError only when the provider cannot run at all.
 */
export async function generateJson<T>(
  llm: LLMProvider,
  prompt: string,
  schema: z.ZodType<T>,
  jsonSchema: Record<string, unknown>,
  opts: Omit<GenerateOptions, 'schema'> = {},
): Promise<{ value: T | null; error?: string }> {
  let lastErr = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    let raw: string;
    try {
      raw = await llm.generate(attempt === 0 ? prompt : `${prompt}\n\nReturn ONLY valid JSON matching the schema.`, { ...opts, schema: jsonSchema });
    } catch (e) {
      if (e instanceof LLMUnavailableError) throw e;
      lastErr = e instanceof Error ? e.message : String(e);
      continue;
    }
    try {
      const parsed = schema.safeParse(extractJson(raw));
      if (parsed.success) return { value: parsed.data };
      lastErr = `schema mismatch: ${parsed.error.issues[0]?.message ?? 'invalid'}`;
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
    }
  }
  return { value: null, error: lastErr };
}

/** Trim to a word limit (post-check for free text). */
export function limitWords(text: string, max: number): string {
  const words = text.trim().split(/\s+/);
  return words.length <= max ? text.trim() : `${words.slice(0, max).join(' ')}…`;
}
