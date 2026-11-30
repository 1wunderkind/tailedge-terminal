import { issue, ReasonCode, type Issue } from "@tailedge/shared";
import { err, ok, type Result } from "@tailedge/shared";

/**
 * Minimal, dependency-free HTTP client for read-only public APIs.
 * - Injectable fetch/clock/sleep/random for deterministic tests.
 * - Retries network errors, 408, 429 and 5xx with exponential backoff + full jitter.
 * - Honours Retry-After (seconds or HTTP date) when present, capped by maxDelayMs.
 * - Per-request timeout via AbortController. Polymarket throttles (delays) rather than
 *   rejects over-limit requests (docs/api-reference/rate-limits), so timeouts matter.
 * - Records local receipt time for provenance. Never fabricates a source timestamp.
 */

export interface HttpClientOptions {
  readonly baseUrl: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
  readonly baseDelayMs?: number;
  readonly maxDelayMs?: number;
  readonly userAgent?: string;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly random?: () => number;
}

export interface HttpResponse<T = unknown> {
  readonly url: string;
  readonly status: number;
  readonly body: T;
  /** Local receipt time (epoch ms) of the response. */
  readonly receivedAtMs: number;
  readonly attempts: number;
}

export type Query = Record<string, string | number | boolean | undefined>;

const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);

export function parseRetryAfter(value: string | null, nowMs: number): number | null {
  if (!value) return null;
  const s = value.trim();
  if (/^\d+$/.test(s)) return Number(s) * 1000;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : Math.max(0, t - nowMs);
}

export function backoffDelay(attempt: number, baseDelayMs: number, maxDelayMs: number, random: () => number): number {
  const cap = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
  return Math.floor(random() * cap); // "full jitter"
}

export class HttpClient {
  private readonly o: Required<Omit<HttpClientOptions, "fetch" | "userAgent">> & { readonly userAgent: string | undefined };
  private readonly fetchImpl: typeof fetch;

  constructor(opts: HttpClientOptions) {
    this.fetchImpl = opts.fetch ?? globalThis.fetch.bind(globalThis);
    this.o = {
      baseUrl: opts.baseUrl.replace(/\/+$/, ""),
      timeoutMs: opts.timeoutMs ?? 15_000,
      maxRetries: opts.maxRetries ?? 4,
      baseDelayMs: opts.baseDelayMs ?? 500,
      maxDelayMs: opts.maxDelayMs ?? 30_000,
      userAgent: opts.userAgent,
      now: opts.now ?? Date.now,
      sleep: opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
      random: opts.random ?? Math.random,
    };
  }

  buildUrl(path: string, query: Query = {}): string {
    const u = new URL(this.o.baseUrl + (path.startsWith("/") ? path : `/${path}`));
    for (const [k, v] of Object.entries(query)) if (v !== undefined) u.searchParams.set(k, String(v));
    return u.toString();
  }

  async request<T = unknown>(method: "GET" | "POST", path: string, query: Query = {}, body?: unknown): Promise<Result<HttpResponse<T>, Issue>> {
    const url = this.buildUrl(path, query);
    let lastIssue: Issue | null = null;
    for (let attempt = 0; attempt <= this.o.maxRetries; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.o.timeoutMs);
      let res: Response;
      try {
        const headers: Record<string, string> = { accept: "application/json" };
        if (body !== undefined) headers["content-type"] = "application/json";
        if (this.o.userAgent) headers["user-agent"] = this.o.userAgent;
        const init: RequestInit = { method, headers, signal: ctrl.signal };
        if (body !== undefined) init.body = JSON.stringify(body);
        res = await this.fetchImpl(url, init);
      } catch (e) {
        clearTimeout(timer);
        lastIssue = issue(ReasonCode.HTTP_ERROR, `Network error: ${(e as Error).message}`, "error", { url, attempt });
        if (attempt < this.o.maxRetries) await this.o.sleep(backoffDelay(attempt, this.o.baseDelayMs, this.o.maxDelayMs, this.o.random));
        continue;
      }
      clearTimeout(timer);
      const receivedAtMs = this.o.now();
      if (RETRYABLE.has(res.status) && attempt < this.o.maxRetries) {
        const ra = parseRetryAfter(res.headers.get("retry-after"), receivedAtMs);
        lastIssue = issue(ReasonCode.HTTP_ERROR, `Retryable HTTP ${res.status}`, "error", { url, status: res.status, attempt });
        await this.o.sleep(Math.min(this.o.maxDelayMs, ra ?? backoffDelay(attempt, this.o.baseDelayMs, this.o.maxDelayMs, this.o.random)));
        continue;
      }
      const text = await res.text();
      let parsed: unknown;
      try {
        parsed = text.length ? JSON.parse(text) : null;
      } catch {
        return err(issue(ReasonCode.HTTP_ERROR, "Response is not valid JSON", "error", { url, status: res.status, sample: text.slice(0, 200) }));
      }
      // Non-retryable statuses (including 404) are returned to the caller, which
      // decides whether they mean "not found" or an error.
      return ok({ url, status: res.status, body: parsed as T, receivedAtMs, attempts: attempt + 1 });
    }
    return err(issue(ReasonCode.HTTP_RETRIES_EXHAUSTED, "Retries exhausted", "error", { url, last: lastIssue }));
  }

  get<T = unknown>(path: string, query: Query = {}) {
    return this.request<T>("GET", path, query);
  }
  post<T = unknown>(path: string, body: unknown, query: Query = {}) {
    return this.request<T>("POST", path, query, body);
  }
}

/** Official public hosts, verified against docs.polymarket.com on 2026-11-28. */
export const POLYMARKET_HOSTS = {
  gamma: "https://gamma-api.polymarket.com",
  clob: "https://clob.polymarket.com",
  data: "https://data-api.polymarket.com",
  marketWs: "wss://ws-subscriptions-clob.polymarket.com/ws/market",
} as const;
