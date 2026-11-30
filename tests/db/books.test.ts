import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations, upsertMarket, withTransaction, type Pool } from "@tailedge/database";
import { ClobClient, GammaMarketSchema, normalizeBinaryMarket } from "@tailedge/providers";
import { runBookRefresh } from "../../apps/worker/src/books.ts";
import { freshDatabase, MIGRATIONS_DIR, PG_TEST_URL } from "./helpers.ts";

const raw = (name: string): unknown => JSON.parse(readFileSync(new URL(`../fixtures/polymarket/raw/${name}.json`, import.meta.url), "utf8"));
const count = async (pool: Pool, sql: string) => Number((await pool.query(sql)).rows[0].n);
const XI_NO = "25659310674993675562345759665114759892400026242514633218387667107987341231962";
const NOW = Date.parse("2026-11-28T22:00:00Z");

describe.skipIf(!PG_TEST_URL)("candidate book refresh", () => {
  let db: Awaited<ReturnType<typeof freshDatabase>>;
  let requested: string[][] = [];
  let receivedAt = NOW;
  const clob = new ClobClient({
    maxRetries: 0,
    now: () => receivedAt,
    fetch: (async (_url: string, init?: RequestInit) => {
      const ids = (JSON.parse(String(init?.body)) as { token_id: string }[]).map((x) => x.token_id);
      requested.push(ids);
      const xi = raw("clob_book_xi_no");
      return new Response(JSON.stringify(ids.includes(XI_NO) ? [xi] : []), { status: 200 });
    }) as unknown as typeof fetch,
  });

  beforeAll(async () => {
    db = await freshDatabase();
    await runMigrations(db.pool, MIGRATIONS_DIR);
    const page = (raw("gamma_markets_keyset_open") as { markets: unknown[] }).markets;
    await withTransaction(db.pool, async (c) => {
      for (const m of page) {
        const n = normalizeBinaryMarket(GammaMarketSchema.parse(m));
        if (n.ok) await upsertMarket(c, n.value, m, new Date(NOW - 60_000));
      }
    });
  });
  afterAll(async () => db?.dispose());

  it("selects only markets inside the structural pre-filter and stores the current book + one archive", async () => {
    const r = await runBookRefresh({ pool: db.pool, clob, maxCandidates: 100, keepAlive: async () => true, now: () => NOW });
    // Xi (ends 2027-01-01, implied No 0.987) qualifies; the four 2028-nomination markets end > 365 days out.
    expect(requested).toEqual([[XI_NO]]);
    expect(r).toEqual({ candidates: 1, fetched: 1, notFound: 0, blocking: 0, changed: 1, archived: 1, unknownToken: 0 });
    const cb = (await db.pool.query(`SELECT best_bid, best_ask, bid_levels, ask_levels, jsonb_array_length(bids) AS stored_bids, source_ts, received_at FROM current_books`)).rows[0];
    expect([cb.best_bid, cb.best_ask, cb.bid_levels, cb.ask_levels, cb.stored_bids]).toEqual(["0.986", "0.987", 141, 13, 50]);
    expect((cb.source_ts as Date).getTime()).toBe(1795903144955);
    expect((cb.received_at as Date).getTime()).toBe(NOW);
    expect(await count(db.pool, "SELECT count(*) AS n FROM book_snapshots")).toBe(1);
  });

  it("a later unchanged book refreshes confirmation time without a new archive; archives again after an hour", async () => {
    receivedAt = NOW + 5 * 60_000;
    const r = await runBookRefresh({ pool: db.pool, clob, maxCandidates: 100, keepAlive: async () => true, now: () => receivedAt });
    expect(r).toMatchObject({ fetched: 1, changed: 0, archived: 0 });
    expect(((await db.pool.query(`SELECT received_at FROM current_books`)).rows[0].received_at as Date).getTime()).toBe(receivedAt);
    expect(await count(db.pool, "SELECT count(*) AS n FROM book_snapshots")).toBe(1);

    receivedAt = NOW + 61 * 60_000;
    const later = await runBookRefresh({ pool: db.pool, clob, maxCandidates: 100, keepAlive: async () => true, now: () => receivedAt });
    expect(later).toMatchObject({ archived: 1 });
    expect(await count(db.pool, "SELECT count(*) AS n FROM book_snapshots")).toBe(2);
    expect(await count(db.pool, "SELECT count(*) AS n FROM book_levels")).toBe(2 * (20 + 13));
  });

  it("reports tokens without a book instead of inventing one", async () => {
    const emptyClob = new ClobClient({ maxRetries: 0, fetch: (async () => new Response("[]", { status: 200 })) as unknown as typeof fetch });
    const r = await runBookRefresh({ pool: db.pool, clob: emptyClob, maxCandidates: 100, keepAlive: async () => true, now: () => NOW });
    expect(r).toMatchObject({ candidates: 1, fetched: 0, notFound: 1 });
  });
});
