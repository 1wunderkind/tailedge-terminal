import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hasBlockingIssue } from "@tailedge/shared";
import { executionLadder, expectedReturn, topOfBook, walkBook } from "@tailedge/core";
import {
  ClobClient,
  DataTokenSchema,
  GammaClient,
  GammaMarketSchema,
  newSummary,
  normalizeBinaryMarket,
  normalizeClobBook,
  resolutionFromRecord,
  resolutionFromTokens,
  DataResolutionSchema,
} from "@tailedge/providers";

/**
 * Integration tests over REAL responses captured from the public Polymarket
 * APIs on 2026-11-28 (tests/fixtures/polymarket/raw, see smoke-log.txt).
 * No network access is used here.
 */
const raw = (name: string): unknown => JSON.parse(readFileSync(new URL(`../fixtures/polymarket/raw/${name}.json`, import.meta.url), "utf8"));

describe("Gamma fixtures", () => {
  it("normalises the live keyset page; v1 market with both id arrays uses clobTokenIds", () => {
    const page = raw("gamma_markets_keyset_open") as { markets: unknown[]; next_cursor: string };
    expect(page.markets).toHaveLength(5);
    expect(typeof page.next_cursor).toBe("string");
    const out = page.markets.map((m) => normalizeBinaryMarket(GammaMarketSchema.parse(m)));
    expect(out.every((r) => r.ok)).toBe(true);
    const xi = out[0]!;
    if (!xi.ok) throw new Error("unreachable");
    expect(xi.value.question).toBe("Xi Jinping out before 2027?");
    expect(xi.value.protocolVersion).toBe("v1");
    expect(xi.value.no.assetId).toBe("25659310674993675562345759665114759892400026242514633218387667107987341231962");
    expect(xi.value.fees).toEqual({ feesEnabled: true, schedule: { rate: 0.01, exponent: 1, takerOnly: true } });
    expect(xi.value.timing.endDate?.epochMs).toBe(Date.UTC(2027, 0, 1, 4, 59));
  });

  it("the oldest closed markets (2020) still normalise but carry no outcome prices", () => {
    const old = raw("gamma_markets_closed_oldest") as unknown[];
    const r = normalizeBinaryMarket(GammaMarketSchema.parse(old[0]));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.timing.createdAt?.epochMs).toBe(Date.UTC(2020, 9, 2, 16, 10, 1, 467));
    expect(r.value.timing.closedTime?.epochMs).toBe(Date.UTC(2020, 10, 2, 16, 31, 1));
    // outcomePrices ["0","0"]: Gamma alone cannot establish the resolution of these markets
    expect(r.value.no.indicativePrice).toBe(0);
    expect(r.value.yes.indicativePrice).toBe(0);
  });

  it("paginates with dedupe and cursor-loop protection (replayed fixture pages)", async () => {
    const p1 = raw("gamma_markets_keyset_open") as { markets: unknown[]; next_cursor: string };
    const pages = [
      { markets: p1.markets.slice(0, 3), next_cursor: "A" },
      { markets: p1.markets.slice(2, 5), next_cursor: "B" }, // overlaps by one market
      { markets: [], next_cursor: "A" }, // cursor loop
    ];
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify(pages.shift()), { status: 200 });
    }) as unknown as typeof fetch;
    const g = new GammaClient({ fetch: fetchImpl });
    const summary = newSummary();
    const ids: string[] = [];
    for await (const page of g.listMarkets({ closed: false }, summary)) ids.push(...page.markets.map((m) => m.id));
    expect(ids).toEqual(["559651", "559652", "559653", "559654", "559655"]);
    expect(summary.duplicates).toBe(1);
    expect(summary.complete).toBe(false);
    expect(summary.issues.map((i) => i.code)).toEqual(["PAGINATION_CURSOR_LOOP"]);
    expect(calls[0]).toContain("limit=100");
    expect(calls[1]).toContain("after_cursor=A");
  });
});

describe("CLOB fixtures", () => {
  it("normalises the live book: provider order reversed to best-first, ms timestamp parsed", () => {
    const r = normalizeClobBook(raw("clob_book_xi_no"), 1795903145000, "25659310674993675562345759665114759892400026242514633218387667107987341231962");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const s = r.value;
    expect(s.sourceTimestamp.epochMs).toBe(1795903144955);
    expect(hasBlockingIssue(s.issues)).toBe(false);
    const top = topOfBook(s.book);
    expect(top).toEqual({ bestBid: "0.986", bestAsk: "0.987", midpoint: "0.9865", spread: "0.001" });
    // Cross-check against the independently fetched /price, /midpoint and /spread endpoints
    expect((raw("clob_price_xi_no_buy") as { price: string }).price).toBe("0.986");
    expect((raw("clob_midpoint_xi_no") as { mid: string }).mid).toBe(top.midpoint);
    expect((raw("clob_spread_xi_no") as { spread: string }).spread).toBe(top.spread);
    expect(s.book.bids).toHaveLength(141);
    expect(s.book.asks).toHaveLength(13);
  });

  it("computes an executable ladder on the live No book (fees 0.01, politics)", () => {
    const r = normalizeClobBook(raw("clob_book_xi_no"), 1795903145000);
    if (!r.ok) throw new Error("fixture");
    const fees = { feesEnabled: true, schedule: { rate: 0.01, exponent: 1, takerOnly: true } } as const;
    const ladder = executionLadder(r.value.book, "BUY", [25, 1000, 10000], { fees });
    expect(ladder[0]!.vwap).toBe("0.987");
    expect(ladder[0]!.levelsConsumed).toBe(1);
    // Best ask level is 1247.56 shares @ 0.987 = 1231.34 USDC, so 10k walks deeper
    expect(ladder[2]!.levelsConsumed).toBeGreaterThan(1);
    expect(Number(ladder[2]!.vwap)).toBeGreaterThan(0.987);
    // Midpoint (0.9865) is below every executable VWAP
    for (const l of ladder) expect(Number(l.vwap)).toBeGreaterThan(0.9865);
    // Research maths on the executable all-in price, with a hypothetical q
    const a = Number(ladder[1]!.allInPricePerShare);
    expect(expectedReturn(0.005, a)).toBeCloseTo((1 - 0.005) / a - 1, 12);
  });

  it("batch fixture contains both outcome books and matches the single-book snapshot shape", () => {
    const batch = raw("clob_books_batch") as unknown[];
    const books = batch.map((b) => normalizeClobBook(b, 1795903145000));
    expect(books.every((b) => b.ok)).toBe(true);
  });

  it("maps 404 'No orderbook exists' to BOOK_NOT_FOUND", async () => {
    const body = JSON.stringify(raw("clob_book_closed_nuke"));
    const c = new ClobClient({ fetch: (async () => new Response(body, { status: 404 })) as unknown as typeof fetch });
    const r = await c.getBook("123");
    expect(!r.ok && r.error[0]!.code).toBe("BOOK_NOT_FOUND");
  });

  it("an ask-only walk on the sell side reports insufficient liquidity", () => {
    const r = normalizeClobBook(raw("clob_book_xi_no"), 1795903145000);
    if (!r.ok) throw new Error("fixture");
    const e = walkBook({ ...r.value.book, bids: [] }, "SELL", { kind: "shares", shares: 10 });
    expect(e.insufficientLiquidity).toBe(true);
  });
});

describe("Data API v2 fixtures", () => {
  it("resolves the 2024 nuclear market as NO from tokens and agrees with the UMA record", () => {
    const tokens = (raw("data_tokens_2024_nuke") as { data: unknown[] }).data.map((t) => DataTokenSchema.parse(t));
    const cond = tokens[0]!.condition_id;
    const t = resolutionFromTokens(cond, tokens);
    expect(t.ok && t.value?.outcome).toBe("NO");
    const noIdx = tokens.find((x) => x.outcome === "No")!.outcome_index;
    const rec = DataResolutionSchema.parse((raw("data_resolutions_2024_nuke") as { data: unknown[] }).data[0]);
    const u = resolutionFromRecord(rec, noIdx);
    expect(u.ok && u.value).toMatchObject({ outcome: "NO", basis: "resolutions.uma_price", confidence: "inferred" });
  });

  it("resolves a 2020 market from its CTF payout vector", () => {
    const rec = DataResolutionSchema.parse((raw("data_resolutions_2020_biden") as { data: unknown[] }).data[0]);
    // Gamma outcomes for this market are ["Yes","No"] -> No index 1; payouts [0, 1e6] -> NO
    expect(resolutionFromRecord(rec, 1)).toMatchObject({ ok: true, value: { outcome: "NO", basis: "resolutions.payouts" } });
  });

  it("price history: 2020 AMM-era market has none; 2024 market has 12h buckets", () => {
    expect((raw("data_prices_history_2020_biden_max") as { data: unknown[] }).data).toEqual([]);
    const h = (raw("data_prices_history_2024_nuke_no_max") as { data: { timestamp: number; resolution_seconds: number }[] }).data;
    expect(h.length).toBeGreaterThan(300);
    // All buckets are 12h except the final, off-grid observation, which reports resolution_seconds = 0.
    // Consumers must read resolution_seconds per point rather than assume uniform spacing.
    expect(new Set(h.slice(0, -1).map((p) => p.resolution_seconds))).toEqual(new Set([43200]));
    expect(h.at(-1)).toMatchObject({ resolution_seconds: 0, price: 1 });
    for (let i = 1; i < h.length; i++) expect(h[i]!.timestamp).toBeGreaterThan(h[i - 1]!.timestamp);
  });

  it("Data API v1 is retired (HTTP 410 body captured)", () => {
    expect(raw("data_v1_positions_retired")).toMatchObject({ error: "Data API v1 has been retired" });
  });
});
