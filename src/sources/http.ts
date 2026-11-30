// Polite HTTP: at most one request per second per host, no cookies, one gentle retry on network/5xx,
// and a hard stop (HostBlockedError) on 429/403 so the run flags the source instead of hammering it.

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
    message?: string,
  ) {
    super(message ?? `HTTP ${status} from ${new URL(url).host}`);
    this.name = 'HttpError';
  }
}

export class HostBlockedError extends HttpError {
  constructor(status: number, url: string) {
    super(status, url, `${new URL(url).host} answered ${status} (${status === 429 ? 'rate limited' : 'blocked'}); paused until the next run`);
    this.name = 'HostBlockedError';
  }
}

export interface Fetcher {
  text(url: string, init?: RequestInit): Promise<string>;
  json<T = unknown>(url: string, init?: RequestInit): Promise<T>;
}

/** Hosts known to rate-limit harder than 1 req/s get a longer gap. */
export const HOST_INTERVALS_MS: Record<string, number> = { 'apply.workable.com': 3000, 'www.reddit.com': 2000 };

export interface PoliteOptions {
  minIntervalMs?: number;
  hostIntervalMs?: Record<string, number>;
  timeoutMs?: number;
  retryDelayMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class PoliteFetcher implements Fetcher {
  private readonly last = new Map<string, number>();
  private readonly chains = new Map<string, Promise<unknown>>();
  private readonly o: Required<PoliteOptions>;
  readonly blockedHosts = new Set<string>();

  constructor(opts: PoliteOptions = {}) {
    this.o = {
      minIntervalMs: 1000,
      hostIntervalMs: HOST_INTERVALS_MS,
      timeoutMs: 20_000,
      retryDelayMs: 3000,
      fetchImpl: (...a) => fetch(...a),
      sleep: realSleep,
      now: () => Date.now(),
      ...opts,
    };
  }

  /** Serialise requests per host and space them out. */
  private schedule<T>(host: string, task: () => Promise<T>): Promise<T> {
    const prev = this.chains.get(host) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(async () => {
      const gap = Math.max(this.o.minIntervalMs, this.o.hostIntervalMs[host] ?? 0);
      const prevAt = this.last.get(host);
      const wait = prevAt === undefined ? 0 : prevAt + gap - this.o.now();
      if (wait > 0) await this.o.sleep(wait);
      this.last.set(host, this.o.now());
      return task();
    });
    this.chains.set(host, next);
    return next;
  }

  private async request(url: string, init: RequestInit = {}, attempt = 0): Promise<Response> {
    const host = new URL(url).host;
    if (this.blockedHosts.has(host)) throw new HostBlockedError(429, url);
    let res: Response;
    try {
      res = await this.schedule(host, () =>
        this.o.fetchImpl(url, { credentials: 'omit', redirect: 'follow', signal: AbortSignal.timeout(this.o.timeoutMs), ...init }),
      );
    } catch (e) {
      if (attempt === 0) {
        await this.o.sleep(this.o.retryDelayMs);
        return this.request(url, init, 1);
      }
      throw new Error(`Network error for ${host}: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (res.status === 429 || res.status === 403) {
      this.blockedHosts.add(host);
      throw new HostBlockedError(res.status, url);
    }
    if (res.status >= 500 && attempt === 0) {
      await this.o.sleep(this.o.retryDelayMs);
      return this.request(url, init, 1);
    }
    if (!res.ok) throw new HttpError(res.status, url);
    return res;
  }

  async text(url: string, init?: RequestInit) {
    return (await this.request(url, init)).text();
  }

  async json<T = unknown>(url: string, init?: RequestInit): Promise<T> {
    const body = await this.text(url, { headers: { accept: 'application/json' }, ...init });
    try {
      return JSON.parse(body) as T;
    } catch {
      throw new Error(`${new URL(url).host} did not return JSON (got ${JSON.stringify(body.slice(0, 60))})`);
    }
  }
}

/** The source hit a wall (CAPTCHA, consent page): stop it and keep it paused until the user resumes it. */
export class SourcePausedError extends Error {
  constructor(
    readonly source: string,
    readonly reason: string,
  ) {
    super(`${reason}. Paused until you resume it in Settings → Sources.`);
    this.name = 'SourcePausedError';
  }
}
