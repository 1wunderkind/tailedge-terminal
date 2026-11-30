import { describe, expect, it } from "vitest";
import { backoffDelay, HttpClient, parseRetryAfter } from "@tailedge/providers";

function fakeFetch(responses: Array<Response | Error>) {
  const calls: string[] = [];
  const f = (async (url: string | URL | Request) => {
    calls.push(String(url));
    const r = responses.shift();
    if (!r) throw new Error("no more responses");
    if (r instanceof Error) throw r;
    return r;
  }) as typeof fetch;
  return { f, calls };
}
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

describe("HttpClient", () => {
  it("retries 429 honouring Retry-After, then succeeds", async () => {
    const { f, calls } = fakeFetch([json(429, {}, { "retry-after": "2" }), json(200, { ok: 1 })]);
    const sleeps: number[] = [];
    const c = new HttpClient({ baseUrl: "https://x.test", fetch: f, sleep: async (ms) => void sleeps.push(ms), now: () => 1000 });
    const r = await c.get("/a", { q: 1, skip: undefined });
    expect(r.ok && r.value.status).toBe(200);
    expect(r.ok && r.value.attempts).toBe(2);
    expect(r.ok && r.value.receivedAtMs).toBe(1000);
    expect(sleeps).toEqual([2000]);
    expect(calls[0]).toBe("https://x.test/a?q=1");
  });

  it("retries network errors and 5xx with jittered backoff, then gives up", async () => {
    const { f } = fakeFetch([new Error("ECONNRESET"), json(503, {}), json(502, {})]);
    const sleeps: number[] = [];
    const c = new HttpClient({ baseUrl: "https://x.test", fetch: f, maxRetries: 2, baseDelayMs: 100, random: () => 0.5, sleep: async (ms) => void sleeps.push(ms) });
    const r = await c.get("/a");
    // attempt 0 network error -> sleep 50; attempt 1 503 -> sleep 100; attempt 2 is last: 502 returned to caller
    expect(sleeps).toEqual([50, 100]);
    expect(r.ok && r.value.status).toBe(502);
  });

  it("returns retries-exhausted when every attempt fails at the network layer", async () => {
    const { f } = fakeFetch([new Error("a"), new Error("b")]);
    const c = new HttpClient({ baseUrl: "https://x.test", fetch: f, maxRetries: 1, sleep: async () => {} });
    const r = await c.get("/a");
    expect(!r.ok && r.error.code).toBe("HTTP_RETRIES_EXHAUSTED");
  });

  it("does not retry 404 and passes it to the caller", async () => {
    const { f, calls } = fakeFetch([json(404, { error: "No orderbook exists for the requested token id" })]);
    const c = new HttpClient({ baseUrl: "https://x.test", fetch: f, sleep: async () => {} });
    const r = await c.get("/book");
    expect(r.ok && r.value.status).toBe(404);
    expect(calls).toHaveLength(1);
  });

  it("reports invalid JSON explicitly", async () => {
    const { f } = fakeFetch([new Response("<html>", { status: 200 })]);
    const c = new HttpClient({ baseUrl: "https://x.test", fetch: f });
    const r = await c.get("/a");
    expect(!r.ok && r.error.code).toBe("HTTP_ERROR");
  });

  it("parses Retry-After and bounds backoff", () => {
    expect(parseRetryAfter("3", 0)).toBe(3000);
    expect(parseRetryAfter(new Date(10_000).toUTCString(), 4_000)).toBe(6000);
    expect(parseRetryAfter("soon", 0)).toBeNull();
    expect(backoffDelay(10, 500, 30_000, () => 0.999999)).toBeLessThan(30_000);
  });
});
