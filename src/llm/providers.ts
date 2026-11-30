import type { Settings } from '../lib/settings';
import { LLMUnavailableError, type GenerateOptions, type LLMProvider, type LLMStatus } from './types';

// ---- Chrome built-in Prompt API (Gemini Nano, on-device) -----------------------------------------------------

interface LanguageModelSession {
  prompt(input: string, opts?: { responseConstraint?: unknown; signal?: AbortSignal }): Promise<string>;
  destroy(): void;
}
interface LanguageModelStatic {
  availability(opts?: unknown): Promise<'unavailable' | 'downloadable' | 'downloading' | 'available'>;
  create(opts?: {
    initialPrompts?: { role: 'system' | 'user' | 'assistant'; content: string }[];
    expectedInputs?: unknown;
    expectedOutputs?: unknown;
    monitor?: (m: EventTarget) => void;
    signal?: AbortSignal;
  }): Promise<LanguageModelSession>;
}

const IO = { expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] };

export function getLanguageModel(): LanguageModelStatic | undefined {
  return (globalThis as { LanguageModel?: LanguageModelStatic }).LanguageModel;
}

export class NanoProvider implements LLMProvider {
  readonly id = 'nano' as const;
  constructor(private readonly lm: LanguageModelStatic | undefined = getLanguageModel()) {}

  async available(): Promise<LLMStatus> {
    if (!this.lm) return { provider: 'nano', state: 'unavailable', detail: 'Chrome Prompt API (LanguageModel) is not exposed here. Needs Chrome 138+ on a supported device.' };
    try {
      const a = await this.lm.availability(IO);
      const detail = {
        available: 'Gemini Nano is ready on this device.',
        downloadable: 'Gemini Nano can be downloaded (~2 GB, once). Use "Download model" in Settings.',
        downloading: 'Gemini Nano is downloading…',
        unavailable: 'This device does not meet Gemini Nano requirements (storage, GPU/RAM).',
      }[a];
      return { provider: 'nano', state: a, detail };
    } catch (e) {
      return { provider: 'nano', state: 'error', detail: String(e) };
    }
  }

  /** Starts (or continues) the model download; must be called from a click. */
  async download(onProgress?: (fraction: number) => void): Promise<void> {
    if (!this.lm) throw new LLMUnavailableError('Prompt API not exposed');
    const s = await this.lm.create({
      ...IO,
      monitor: (m) => m.addEventListener('downloadprogress', (e) => onProgress?.((e as ProgressEvent).loaded)),
    });
    s.destroy();
  }

  async generate(prompt: string, opts: GenerateOptions = {}): Promise<string> {
    const status = await this.available();
    if (status.state !== 'available') throw new LLMUnavailableError(status.detail);
    const session = await this.lm!.create({ ...IO, initialPrompts: opts.system ? [{ role: 'system', content: opts.system }] : undefined, signal: opts.signal });
    try {
      return await session.prompt(prompt, { responseConstraint: opts.schema, signal: opts.signal });
    } finally {
      session.destroy();
    }
  }
}

// ---- Ollama on localhost ---------------------------------------------------------------------------------------

export const OLLAMA_ORIGIN = 'http://localhost:11434/*';

export class OllamaProvider implements LLMProvider {
  readonly id = 'ollama' as const;
  constructor(
    private readonly baseUrl: string,
    private readonly model: string,
    private readonly fetchImpl: typeof fetch = (...a) => fetch(...a),
  ) {}

  private url(path: string) {
    return `${this.baseUrl.replace(/\/+$/, '')}${path}`;
  }

  async available(): Promise<LLMStatus> {
    try {
      const res = await this.fetchImpl(this.url('/api/tags'), { signal: AbortSignal.timeout(3000) });
      if (res.status === 403) {
        return { provider: 'ollama', state: 'error', detail: 'Ollama refused this extension (403). Start it with OLLAMA_ORIGINS=chrome-extension://* (see README).' };
      }
      if (!res.ok) return { provider: 'ollama', state: 'error', detail: `Ollama answered HTTP ${res.status}` };
      const data = (await res.json()) as { models?: { name: string }[] };
      const names = (data.models ?? []).map((m) => m.name);
      const has = names.some((n) => n === this.model || n === `${this.model}:latest` || n.split(':')[0] === this.model);
      return has
        ? { provider: 'ollama', state: 'available', detail: `Ollama is running with ${this.model}.` }
        : { provider: 'ollama', state: 'unavailable', detail: `Ollama is running but "${this.model}" is not pulled. Run: ollama pull ${this.model}. Installed: ${names.join(', ') || 'none'}` };
    } catch {
      return { provider: 'ollama', state: 'unavailable', detail: `Cannot reach Ollama at ${this.baseUrl}. Is it running, and is site access granted?` };
    }
  }

  async generate(prompt: string, opts: GenerateOptions = {}): Promise<string> {
    let res: Response;
    try {
      res = await this.fetchImpl(this.url('/api/generate'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: opts.signal ?? AbortSignal.timeout(60_000),
        body: JSON.stringify({ model: this.model, prompt, system: opts.system, stream: false, format: opts.schema ?? undefined, options: { temperature: 0 } }),
      });
    } catch (e) {
      throw new LLMUnavailableError(`cannot reach Ollama (${e instanceof Error ? e.message : String(e)})`);
    }
    if (res.status === 403) throw new LLMUnavailableError('Ollama refused the request (403): set OLLAMA_ORIGINS');
    if (res.status === 404) throw new LLMUnavailableError(`model "${this.model}" not found in Ollama`);
    if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
    return ((await res.json()) as { response?: string }).response ?? '';
  }
}

// ---- None -------------------------------------------------------------------------------------------------------

export class NoProvider implements LLMProvider {
  readonly id = 'none' as const;
  async available(): Promise<LLMStatus> {
    return { provider: 'none', state: 'unavailable', detail: 'LLM turned off: rules and templates only.' };
  }
  async generate(): Promise<string> {
    throw new LLMUnavailableError('LLM turned off in Settings');
  }
}

export function createProvider(llm: Settings['llm']): LLMProvider {
  if (llm.provider === 'nano') return new NanoProvider();
  if (llm.provider === 'ollama') return new OllamaProvider(llm.ollamaUrl, llm.ollamaModel);
  return new NoProvider();
}
