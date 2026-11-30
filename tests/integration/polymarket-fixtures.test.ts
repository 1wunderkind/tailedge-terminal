import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { migrationProblems, readPhase1Migration } from "@tailedge/database";
import { GammaClient, normalizeClobBook, parseGammaMarket, parseMarketFrame, parsePositionSummaries, parseUserStats } from "@tailedge/providers";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/polymarket");

function load(name: string): { observedAt?: string; status?: number; body: unknown; url?: string; messages?: { data: string }[] } {
  return JSON.parse(readFileSync(join(fixtures, name), "utf8")) as never;
}

describe("Gamma fixtures", () => {
  it("parses the live keyset page and identifies No by label", () => {
    const fixture = load("gamma-markets-keyset-page1.json");
    expect(fixture.observedAt).toBe("2026-11-30T12:36:27.655Z");
    const body = fixture.body as { markets: unknown[]; next_cursor: string };
    expect(body.markets).toHaveLength(2);
    const parsed = parseGammaMarket(body.markets[0]);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const raw = body.markets[0] as { outcomes: string; clobTokenIds: string };
    const outcomes = JSON.parse(raw.outcomes) as string[];
    const tokens = JSON.parse(raw.clobTokenIds) as string[];
    const noIndex = outcomes.findIndex((label) => label.trim().toLowerCase() === "no");
    expect(parsed.market.no.tokenId).toBe(tokens[noIndex]);
    expect(parsed.market.yes.sourceIndex).not.toBe(parsed.market.no.sourceIndex);
    expect(parsed.market.feeRateStatus).toBe("uncertain");
    expect(parsed.market.feeRate).toBeNull();
    expect(parsed.market.category).toBe("other");
  });

  it("walks two live keyset pages without sending offset", async () => {
    const page1 = load("gamma-markets-keyset-page1.json").body as { next_cursor: string; markets: unknown[] };
    const page2 = load("gamma-markets-keyset-page2.json").body as { markets: unknown[]; next_cursor: string };
    const seen: string[] = [];
    const client = new GammaClient({
      fetchImpl: async (input) => {
        const url = String(input);
        seen.push(url);
        expect(url.includes("offset=")).toBe(false);
        const body = url.includes("after_cursor=") ? { markets: page2.markets, next_cursor: null } : page1;
        return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      },
    });
    const discovered = await client.discoverBinaryMarkets({ pageSize: 2, maxPages: 5 });
    expect(discovered.pages).toBe(2);
    expect(discovered.markets).toHaveLength(4);
    expect(new Set(discovered.markets.map((market) => market.marketId)).size).toBe(4);
    expect(discovered.duplicateIds).toEqual([]);
    expect(discovered.stopReason).toBe("end");
    expect(seen).toHaveLength(2);
  });

  it("records the live keyset offset rejection", () => {
    const fixture = load("gamma-offset-rejected.json");
    expect(fixture.status).toBe(422);
    expect(fixture.body).toEqual({ type: "validation error", error: "offset is not allowed on keyset endpoints" });
  });
});

describe("CLOB and WebSocket fixtures", () => {
  it("normalizes the live book using its source timestamp", () => {
    const fixture = load("clob-book.json");
    const body = fixture.body as {
      timestamp: string;
      bids: { price: string; size: string }[];
      asks: { price: string; size: string }[];
    };
    const receivedAtMs = Number(body.timestamp) + 500;
    const book = normalizeClobBook(body, receivedAtMs, 15_000);
    expect(book.ok).toBe(true);
    if (!book.ok) return;
    const bidPrices = body.bids.map((level) => Number(level.price));
    const askPrices = body.asks.map((level) => Number(level.price));
    expect(book.bestBid).toBe(Math.max(...bidPrices));
    expect(book.bestAsk).toBe(Math.min(...askPrices));
    expect(book.bestBid).not.toBe(Number(body.bids[0]?.price));
    expect(book.sourceTimestampMs).toBe(Number(body.timestamp));
    expect(book.spread).toBeCloseTo(0.002, 6);
  });

  it("parses the live snapshot array and PONG", () => {
    const fixture = load("ws-market.json");
    const frames = fixture.messages ?? [];
    expect(frames.length).toBeGreaterThanOrEqual(2);
    const first = frames[0]?.data ?? "";
    const snapshot = parseMarketFrame(first);
    expect(snapshot.event.kind).toBe("snapshot");
    expect(snapshot.sequence).toBeNull();
    if (snapshot.event.kind === "snapshot") expect(snapshot.event.books.length).toBeGreaterThan(0);
    expect(parseMarketFrame("PONG").event).toEqual({ kind: "pong" });
    expect(parseMarketFrame("{").event).toEqual({ kind: "unparsed", reason: "invalid_json" });
  });

  it("keeps the empty 2020 price history empty", () => {
    const fixture = load("clob-prices-history-2020-market-empty.json");
    expect(fixture.status).toBe(200);
    expect((fixture.body as { history: unknown[] }).history).toEqual([]);
  });
});

describe("reference wallet fixture", () => {
  it("matches the public momom profile to the abbreviated address", () => {
    const profile = load("gamma-public-profile-momom.json");
    const body = profile.body as { name: string; proxyWallet: string; pseudonym: string };
    expect(body.name).toBe("momom");
    expect(body.pseudonym).toBe("Massive-Phase");
    expect(body.proxyWallet.startsWith("0x3c8a")).toBe(true);
    expect(body.proxyWallet.endsWith("b45a")).toBe(true);
    expect(body.proxyWallet).toBe("0x3c8ac6a99d9c7a41860aec2ae7520c7aaa68b45a");
    const search = load("gamma-search-momom-profiles.json");
    const profiles = (search.body as { profiles: { name: string; proxyWallet: string }[] }).profiles;
    const exact = profiles.filter((item) => item.name === "momom");
    expect(exact).toHaveLength(1);
    expect(exact[0]?.proxyWallet).toBe(body.proxyWallet);
  });

  it("reconciles closed-position accounting without treating zero entry cost as deployed capital", () => {
    const fixture = load("momom-positions-slim.json");
    const positions = parsePositionSummaries((fixture as unknown as { positions: unknown[] }).positions);
    expect(positions).not.toBeNull();
    if (!positions) return;
    const closed = positions.filter((position) => position.status === "CLOSED");
    const open = positions.filter((position) => position.status === "OPEN");
    expect(closed).toHaveLength(43);
    expect(open).toHaveLength(7);
    expect(closed.filter((position) => position.outcome === "No")).toHaveLength(42);
    expect(open.every((position) => position.outcome === "No")).toBe(true);
    const profitable = closed.filter((position) => (position.realizedPnl ?? 0) > 0);
    expect(profitable).toHaveLength(42);
    const realized = closed.reduce((sum, position) => sum + (position.realizedPnl ?? 0), 0);
    expect(realized).toBeCloseTo(98098.5608, 3);
    const entryCost = closed.reduce((sum, position) => sum + (position.entryCostUsdc ?? 0), 0);
    expect(entryCost).toBeLessThan(1);
    const estimated = closed.reduce((sum, position) => sum + (position.estimatedEntryNotional ?? 0), 0);
    expect(estimated).toBeCloseTo(1_313_875.8666, 2);
    const stats = parseUserStats(load("data-user-stats-momom.json").body);
    expect(stats?.data.proxy_wallet).toBe("0x3c8ac6a99d9c7a41860aec2ae7520c7aaa68b45a");
    expect(stats?.data.all_time_pnl.deposits).toBeNull();
    expect(stats?.data.all_time_pnl.withdrawals).toBeNull();
  });
});

describe("phase 1 migration", () => {
  it("declares the core tables without zero-default prices", () => {
    expect(migrationProblems(readPhase1Migration())).toEqual([]);
  });
});
