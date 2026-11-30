import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  claimJob, completeJob, enqueueJob, extendLease, failJob, insertBookSnapshot, loadMigrations, MigrationError, outcomeTokenIds,
  recordRejection, runMigrations, upsertMarket, withTransaction, type Pool,
} from "@tailedge/database";
import { GammaMarketSchema, normalizeBinaryMarket, normalizeClobBook, type BinaryMarket } from "@tailedge/providers";
import { freshDatabase, MIGRATIONS_DIR, PG_TEST_URL } from "./helpers.ts";

const raw = (name: string): unknown => JSON.parse(readFileSync(new URL(`../fixtures/polymarket/raw/${name}.json`, import.meta.url), "utf8"));
const count = async (pool: Pool, sql: string) => Number((await pool.query(sql)).rows[0].n);

describe.skipIf(!PG_TEST_URL)("migration runner", () => {
  const ALL = loadMigrations(MIGRATIONS_DIR).map((m) => m.version);
  it("ships migrations in contiguous order from 0001", () => {
    expect(ALL.map((v) => Number(v.slice(0, 4)))).toEqual(ALL.map((_, i) => i + 1));
  });

  it("applies all migrations once, is a no-op on re-run, and records checksums", async () => {
    const db = await freshDatabase();
    try {
      const first = await runMigrations(db.pool, MIGRATIONS_DIR);
      expect(first.applied).toEqual(ALL);
      const second = await runMigrations(db.pool, MIGRATIONS_DIR);
      expect(second.applied).toEqual([]);
      expect(second.alreadyApplied).toHaveLength(ALL.length);
      expect(await count(db.pool, "SELECT count(*) AS n FROM schema_migrations WHERE checksum IS NOT NULL")).toBe(ALL.length);
    } finally {
      await db.dispose();
    }
  });

  it("two concurrent runners apply each migration exactly once (advisory lock)", async () => {
    const db = await freshDatabase();
    try {
      const [a, b] = await Promise.all([runMigrations(db.pool, MIGRATIONS_DIR), runMigrations(db.pool, MIGRATIONS_DIR)]);
      expect([...a.applied, ...b.applied].sort()).toEqual(ALL);
      expect(await count(db.pool, "SELECT count(*) AS n FROM schema_migrations")).toBe(ALL.length);
    } finally {
      await db.dispose();
    }
  });

  it("refuses an edited applied migration and an out-of-order new one", async () => {
    const db = await freshDatabase();
    const dir = mkdtempSync(join(tmpdir(), "tailedge-mig-"));
    try {
      cpSync(MIGRATIONS_DIR, dir, { recursive: true });
      await runMigrations(db.pool, dir);
      writeFileSync(join(dir, "0002_fractional_outcomes.sql"), readFileSync(join(dir, "0002_fractional_outcomes.sql"), "utf8") + "\n-- edited\n");
      await expect(runMigrations(db.pool, dir)).rejects.toThrow(/edited after being applied/);
      cpSync(MIGRATIONS_DIR, dir, { recursive: true }); // restore
      writeFileSync(join(dir, "0002_zz_late.sql"), "BEGIN; INSERT INTO schema_migrations (version) VALUES ('0002_zz_late'); COMMIT;");
      await expect(runMigrations(db.pool, dir)).rejects.toBeInstanceOf(MigrationError);
    } finally {
      await db.dispose();
    }
  });
});

describe.skipIf(!PG_TEST_URL)("repositories and jobs", () => {
  let db: Awaited<ReturnType<typeof freshDatabase>>;
  const page = (raw("gamma_markets_keyset_open") as { markets: unknown[] }).markets;
  const markets = page.map((m) => {
    const n = normalizeBinaryMarket(GammaMarketSchema.parse(m));
    if (!n.ok) throw new Error("fixture");
    return { m: n.value, raw: m };
  });

  beforeAll(async () => {
    db = await freshDatabase();
    await runMigrations(db.pool, MIGRATIONS_DIR);
  });
  afterAll(async () => db?.dispose());

  it("upserts markets idempotently with tokens, events, snapshots and rules version 1", async () => {
    const t1 = new Date("2026-11-28T21:59:05Z");
    // Sequential on one client: upsertMarket uses a savepoint and must not be interleaved on a connection.
    const upsertAll = () => withTransaction(db.pool, async (c) => {
      const out = [];
      for (const { m, raw: r } of markets) out.push(await upsertMarket(c, m, r, t1));
      return out;
    });
    const res = await upsertAll();
    expect(res.map((x) => x.ok && x.action)).toEqual(Array(5).fill("inserted"));
    expect(res.every((x) => x.ok && x.rulesVersion === 1)).toBe(true);
    const again = await upsertAll();
    expect(again.map((x) => x.ok && x.action)).toEqual(Array(5).fill("unchanged"));
    expect(await count(db.pool, "SELECT count(*) AS n FROM markets")).toBe(5);
    expect(await count(db.pool, "SELECT count(*) AS n FROM outcome_tokens")).toBe(10);
    expect(await count(db.pool, "SELECT count(*) AS n FROM market_snapshots")).toBe(5);
    expect(await count(db.pool, "SELECT count(*) AS n FROM resolution_rules")).toBe(5);
    expect(await count(db.pool, "SELECT count(*) AS n FROM events")).toBe(2); // Xi market + one shared Democratic-nominee event
    const xi = (await db.pool.query(`SELECT m.fee_rate, m.end_date, t.asset_id FROM markets m JOIN outcome_tokens t ON t.market_id = m.id AND t.outcome_side = 'NO' WHERE m.source_market_id = '559651'`)).rows[0];
    expect(xi.fee_rate).toBe("0.01"); // NUMERIC returned as an exact string
    expect(xi.asset_id).toBe("25659310674993675562345759665114759892400026242514633218387667107987341231962");
    expect((xi.end_date as Date).toISOString()).toBe("2027-01-01T04:59:00.000Z");
  });

  it("ignores volatile-only changes, refreshes hourly, and treats structural changes as changes", async () => {
    const { m, raw: r } = markets[2]!;
    const ticked = { ...(r as Record<string, unknown>), bestBid: 0.5, volume24hr: 123, liquidityNum: 1 };
    const t = (iso: string) => new Date(iso);
    const quiet = await withTransaction(db.pool, (c) => upsertMarket(c, m, ticked, t("2026-11-28T22:04:05Z")));
    expect(quiet.ok && quiet.action).toBe("unchanged"); // price tick within the refresh interval: no write
    const refreshed = await withTransaction(db.pool, (c) => upsertMarket(c, m, ticked, t("2026-11-28T23:05:00Z")));
    expect(refreshed.ok && refreshed.action).toBe("refreshed"); // > 1 h later: volatile columns + snapshot
    expect(await count(db.pool, `SELECT count(*) AS n FROM market_snapshots s JOIN markets k ON k.id = s.market_id WHERE k.source_market_id = '${m.marketId}'`)).toBe(2);
    const closedRaw = { ...(r as Record<string, unknown>), closed: true };
    const changed = await withTransaction(db.pool, (c) => upsertMarket(c, { ...m, status: { ...m.status, closed: true } }, closedRaw, t("2026-11-28T23:06:00Z")));
    expect(changed.ok && changed.action).toBe("changed");
    expect((await db.pool.query(`SELECT closed FROM markets WHERE source_market_id = $1`, [m.marketId])).rows[0].closed).toBe(true);
  });

  it("appends a new immutable rules version when the description changes", async () => {
    const { m, raw: r } = markets[0]!;
    const changed: BinaryMarket = { ...m, description: `${m.description} [clarified]` };
    const changedRaw = { ...(r as Record<string, unknown>), description: changed.description };
    const out = await withTransaction(db.pool, (c) => upsertMarket(c, changed, changedRaw, new Date("2026-11-28T22:10:00Z")));
    expect(out.ok && out.action).toBe("changed");
    expect(out.ok && out.rulesVersion).toBe(2);
    await expect(db.pool.query(`UPDATE resolution_rules SET description = 'x'`)).rejects.toThrow(/append-only/);
  });

  it("reports a condition-id conflict instead of overwriting another market", async () => {
    const { m, raw: r } = markets[1]!;
    const clash: BinaryMarket = { ...m, marketId: "999999", conditionId: markets[0]!.m.conditionId, yes: { ...m.yes, assetId: "1" }, no: { ...m.no, assetId: "2" } };
    const out = await withTransaction(db.pool, (c) => upsertMarket(c, clash, r, new Date()));
    expect(!out.ok && out.issue.code).toBe("MARKET_CONDITION_ID_CONFLICT");
    expect(await count(db.pool, "SELECT count(*) AS n FROM markets WHERE source_market_id = '999999'")).toBe(0);
  });

  it("records rejections once per reason set and refreshes last_seen_at", async () => {
    const iss = [{ code: "MARKET_NOT_YES_NO" as const, message: "x", severity: "error" as const }];
    expect(await recordRejection(db.pool, "abc", iss, { id: "abc" }, new Date("2026-11-28T22:00:00Z"))).toBe("inserted");
    expect(await recordRejection(db.pool, "abc", iss, { id: "abc" }, new Date("2026-11-28T22:05:00Z"))).toBe("unchanged"); // < 1 h
    expect(await recordRejection(db.pool, "abc", iss, { id: "abc" }, new Date("2026-11-28T23:05:00Z"))).toBe("refreshed");
    const r = (await db.pool.query(`SELECT count(*)::int AS n, max(last_seen_at) AS seen, min(observed_at) AS first FROM market_rejections`)).rows[0];
    expect(r.n).toBe(1);
    expect((r.first as Date).toISOString()).toBe("2026-11-28T22:00:00.000Z");
    expect((r.seen as Date).toISOString()).toBe("2026-11-28T23:05:00.000Z");
  });

  it("stores a real book snapshot with capped levels, idempotently", async () => {
    const snap = normalizeClobBook(raw("clob_book_xi_no"), Date.parse("2026-11-28T21:59:05Z"));
    if (!snap.ok) throw new Error("fixture");
    const ids = await outcomeTokenIds(db.pool, [snap.value.book.assetId]);
    const tokenId = ids.get(snap.value.book.assetId)!;
    const a = await withTransaction(db.pool, (c) => insertBookSnapshot(c, tokenId, snap.value, "rest", 20));
    const b = await withTransaction(db.pool, (c) => insertBookSnapshot(c, tokenId, snap.value, "rest", 20));
    expect(a.inserted).toBe(true);
    expect(b).toEqual({ snapshotId: a.snapshotId, inserted: false });
    const row = (await db.pool.query(`SELECT best_bid, best_ask, bid_levels, ask_levels, source_ts, received_at FROM book_snapshots`)).rows[0];
    expect([row.best_bid, row.best_ask, row.bid_levels, row.ask_levels]).toEqual(["0.986", "0.987", 141, 13]);
    expect((row.source_ts as Date).getTime()).toBe(1795903144955);
    expect(await count(db.pool, "SELECT count(*) AS n FROM book_levels WHERE side = 'bid'")).toBe(20);
    expect(await count(db.pool, "SELECT count(*) AS n FROM book_levels WHERE side = 'ask'")).toBe(13);
    const best = (await db.pool.query(`SELECT price FROM book_levels WHERE side = 'ask' AND rank = 0`)).rows[0].price;
    expect(best).toBe("0.987");
  });

  it("job leases: idempotent enqueue, no double claim, expiry reclaim, holder-only completion, dead after max attempts", async () => {
    const e1 = await enqueueJob(db.pool, "discover", "discover:slot-1");
    const e2 = await enqueueJob(db.pool, "discover", "discover:slot-1");
    expect(e2).toEqual({ id: e1.id, created: false });
    await enqueueJob(db.pool, "discover", "discover:slot-2");

    const [a, b] = await Promise.all([claimJob(db.pool, "A", ["discover"], 60_000), claimJob(db.pool, "B", ["discover"], 60_000)]);
    expect(a && b && a.id !== b.id).toBe(true);
    expect(await claimJob(db.pool, "C", ["discover"], 60_000)).toBeNull();

    expect(await completeJob(db.pool, a!.id, "B")).toBe(false); // not the holder
    expect(await completeJob(db.pool, a!.id, "A")).toBe(true);

    // Simulate B dying: expire its lease; C reclaims; B can no longer complete or extend
    await db.pool.query(`UPDATE jobs SET locked_until = now() - interval '1 second' WHERE id = $1`, [b!.id]);
    const c = await claimJob(db.pool, "C", ["discover"], 60_000);
    expect(c?.id).toBe(b!.id);
    expect(c?.attempts).toBe(2);
    expect(await extendLease(db.pool, b!.id, "B", 60_000)).toBe(false);
    expect(await completeJob(db.pool, b!.id, "B")).toBe(false);

    const d = await enqueueJob(db.pool, "flaky", "flaky:1", {}, undefined, 2);
    const j1 = await claimJob(db.pool, "W", ["flaky"], 60_000);
    expect(await failJob(db.pool, j1!.id, "W", "boom", 0)).toBe("requeued");
    const j2 = await claimJob(db.pool, "W", ["flaky"], 60_000);
    expect(j2?.id).toBe(d.id);
    expect(await failJob(db.pool, j2!.id, "W", "boom again", 0)).toBe("dead");
    expect(await claimJob(db.pool, "W", ["flaky"], 60_000)).toBeNull();
  });
});
