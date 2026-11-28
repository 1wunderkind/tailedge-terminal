import { readFileSync } from "node:fs";

/**
 * Demo mode: Gamma requests are served from the real response captured on 2026-11-28
 * (tests/fixtures/polymarket/raw/gamma_markets_keyset_open.json, 5 markets), as a single page.
 * No network access happens in demo mode; data written in demo mode is fixture data and the
 * database is marked `data_mode = demo` so it can never be mistaken for live data.
 */
export function demoGammaFetch(fixturePath: string): typeof fetch {
  const page = JSON.parse(readFileSync(fixturePath, "utf8")) as { markets: unknown[] };
  return (async (input: string | URL | Request) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.pathname !== "/markets/keyset") return new Response(JSON.stringify({ error: "not available in demo mode" }), { status: 404 });
    return new Response(JSON.stringify({ markets: page.markets, next_cursor: null }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}
