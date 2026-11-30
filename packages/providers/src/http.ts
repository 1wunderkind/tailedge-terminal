import { backoffDelayMs } from "@tailedge/core";

export class ProviderHttpError extends Error {
  readonly status: number;
  readonly url: string;
  readonly bodySnippet: string;

  constructor(status: number, url: string, bodySnippet: string) {
    super(`HTTP ${status} for ${url}`);
    this.name = "ProviderHttpError";
    this.status = status;
    this.url = url;
    this.bodySnippet = bodySnippet;
  }
}

export function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

export async function readJson(
  fetchImpl: typeof fetch,
  url: string,
  init?: RequestInit,
): Promise<{ status: number; body: unknown; retryAfter: string | null }> {
  const response = await fetchImpl(url, {
    ...init,
    headers: {
      accept: "application/json",
      "user-agent": "tailedge-terminal-readonly/0.1",
      ...(init?.headers ?? {}),
    },
  });
  const text = await response.text();
  let body: unknown = text;
  if (text) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      body = { unparsed: text.slice(0, 500) };
    }
  }
  return { status: response.status, body, retryAfter: response.headers.get("retry-after") };
}

export async function withRetries<T>(options: {
  attempts: number;
  baseMs: number;
  capMs: number;
  random01: () => number;
  sleep: (ms: number) => Promise<void>;
  run: (attempt: number) => Promise<T>;
  retryOn: (error: unknown) => boolean;
}): Promise<{ ok: true; value: T; attempts: number } | { ok: false; error: unknown; attempts: number }> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= options.attempts; attempt += 1) {
    try {
      const value = await options.run(attempt);
      return { ok: true, value, attempts: attempt };
    } catch (error) {
      lastError = error;
      const retry = attempt < options.attempts && options.retryOn(error);
      if (!retry) return { ok: false, error, attempts: attempt };
      const delay = backoffDelayMs(attempt, options.baseMs, options.capMs, options.random01());
      if (delay === null) return { ok: false, error, attempts: attempt };
      await options.sleep(delay);
    }
  }
  return { ok: false, error: lastError, attempts: options.attempts };
}
