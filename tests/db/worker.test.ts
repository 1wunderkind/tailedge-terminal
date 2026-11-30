import { readFileSync } from "node:fs";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { claimJob, enqueueJob, runMigrations, type Pool } from "@tailedge/database";
import { GammaClient } from "@tailedge/providers";
import { loadConfig } from "../../apps/worker/src/config.ts";
import { assertDataMode, DataModeMismatchError } from "../../apps/worker/src/data-mode.ts";
import { demoGammaFetch } from "../../apps/worker/src/demo.ts";
import { LeaseLostError, runDiscovery } from "../../apps/worker/src/discovery.ts";
import { healthReport } from "../../apps/worker/src/health.ts";
import { JobRunner, retryDelayMs, slotKey, type JobHandler } from "../../apps/worker/src/runner.ts";
import { freshDatabase, MIGRATIONS_DIR, PG_TEST_URL } from "./helpers.ts";

const FIXTURE = new URL("../fixtures/polymarket/raw/gamma_markets_keyset_open.json", import.meta.url).pathname;
const page = JSON.parse(readFileSync(FIXTURE, "utf8")) as { markets: Record<string, unknown>[] };
const count = async (pool: Pool, sql: string) => Number((await pool.query(sql)).rows[0].n);
const quietLog = () => undefined;

/** Gamma stub serving the given pages in order via keyset cursors. */
function pagedGamma(pages: Record<string, unknown>[][]): GammaClient {
  const f = (async (input: string | URL) => {
    const u = new URL(String(input));
    const idx = Number(u.searchParams.get("after_cursor") ?? "0");
    const next = idx + 1 < pages.length ? String(idx + 1) : null;
    return new Response(JSON.stringify({ markets: pages[idx], next_cursor: next }), { status: 200 });
  }) as unknown as typeof fetch;
  return new GammaClient({ fetch: f, maxRetries: 0 });
}

describe("worker configuration", () => {
  it("applies defaults and reports invalid fields by name only", () => {
    const c = loadConfig({ DATABASE_URL: "postgresql://u:secret@h/db" });
    expect(c.SCANNER_MODE).toBe("demo");
    expect(c.DISCOVERY_EXCLUDE_CATEGORIES).toEqual(["sports"]);
    expect(c.DISCOVERY_INTERVAL_S).toBe(300);
    expect(loadConfig({ DATABASE_URL: "x", DISCOVERY_EXCLUDE_CATEGORIES: "sports, crypto" }).DISCOVERY_EXCLUDE_CATEGORIES).toEqual(["sports", "crypto"]);
    let msg = "";
    try { loadConfig({ DATABASE_URL: "postgresql://u:secret@h/db", SCANNER_MODE: "prod" }); } catch (e) { msg = (e as Error).message; }
    expect(msg).toContain("SCANNER_MODE");
    expect(msg).not.toContain("secret");
  });

  it("slot keys and retry backoff are deterministic", () => {
    expect(slotKey("discover", 300_000, Date.parse("2026-11-28T22:07:31Z"))).toBe("discover:2026-11-28T22:05:00.000Z");
    expect([1, 2, 3, 10].map(retryDelayMs)).toEqual([30_000, 60_000, 120_000, 900_000]);
  });
});

describe.skipIf(!PG_TEST_URL)("worker against PostgreSQL", () => {
  let db: Awaited<ReturnType<typeof freshDatabase>>;
  beforeEach(async () => {
    if (db) await db.dispose();
    db = await freshDatabase();
    await runMigrations(db.pool, MIGRATIONS_DIR);
  });
  afterAll(async () => db?.dispose());

  it("discovery (demo fixture) persists 5 markets; a second run writes nothing", async () => {
    const gamma = new GammaClient({ fetch: demoGammaFetch(FIXTURE) });
    const opts = { pool: db.pool, gamma, excludeCategories: ["sports"], maxPages: 10, jobId: null, keepAlive: async () => true };
    const a = await runDiscovery(opts);
    expect(a).toMatchObject({ complete: true, pages: 1, seen: 5, inserted: 5, changed: 0, rejected: 0, outOfScope: 0 });
    const b = await runDiscovery(opts);
    expect(b).toMatchObject({ complete: true, inserted: 0, changed: 0, unchanged: 5 });
    expect(await count(db.pool, "SELECT count(*) AS n FROM markets")).toBe(5);
    expect(await count(db.pool, "SELECT count(*) AS n FROM discovery_runs WHERE complete AND finished_at IS NOT NULL")).toBe(2);
  });

  it("counts excluded categories without storing them and records structural rejections", async () => {
    const [m0, m1, ...rest] = page.markets;
    const sports = { ...m0, id: "s1", conditionId: "0xs1", feeType: "sports_fees_v3" };
    const overUnder = { ...m1, id: "ou1", conditionId: "0xou1", outcomes: '["Over", "Under"]', feeType: "politics_fees" };
    const r = await runDiscovery({ pool: db.pool, gamma: pagedGamma([[sports, overUnder, ...rest]]), excludeCategories: ["sports"], maxPages: 10, jobId: null, keepAlive: async () => true });
    expect(r).toMatchObject({ seen: 5, outOfScope: 1, rejected: 1, inserted: 3 });
    expect(r.byCategory["sports"]).toBe(1);
    expect(r.rejectCodes["MARKET_NOT_YES_NO"]).toBe(1);
    expect(await count(db.pool, "SELECT count(*) AS n FROM markets WHERE source_market_id = 's1'")).toBe(0);
    expect(await count(db.pool, "SELECT count(*) AS n FROM market_rejections WHERE source_market_id = 'ou1'")).toBe(1);
  });

  it("aborts on lease loss after committing the pages already processed", async () => {
    const ms = page.markets;
    let calls = 0;
    const p = runDiscovery({
      pool: db.pool, gamma: pagedGamma([[ms[0]!, ms[1]!], [ms[2]!, ms[3]!], [ms[4]!]]), excludeCategories: [], maxPages: 10, jobId: null,
      keepAlive: async () => ++calls < 2, // lease lost after page 2
    });
    await expect(p).rejects.toBeInstanceOf(LeaseLostError);
    expect(await count(db.pool, "SELECT count(*) AS n FROM markets")).toBe(4);
    const run = (await db.pool.query("SELECT complete, pages, finished_at FROM discovery_runs")).rows[0];
    expect(run.complete).toBe(false);
    expect(run.pages).toBe(2);
    expect(run.finished_at).not.toBeNull();
  });

  const makeRunner = (workerId: string, handler: JobHandler) =>
    new JobRunner({
      pool: db.pool, workerId, version: "test", leaseMs: 60_000, pollIntervalMs: 50, heartbeatIntervalMs: 1_000,
      periodic: [{ kind: "discover", intervalMs: 300_000 }], handlers: { discover: handler }, log: quietLog,
    });

  it("two workers ticking together run the slot's discovery exactly once", async () => {
    const gamma = new GammaClient({ fetch: demoGammaFetch(FIXTURE) });
    const handler: JobHandler = async (job, keepAlive) => {
      await runDiscovery({ pool: db.pool, gamma, excludeCategories: [], maxPages: 10, jobId: job.id, keepAlive });
    };
    const a = makeRunner("A", handler);
    const b = makeRunner("B", handler);
    const results = await Promise.all([a.tick(), b.tick()]);
    expect(results.filter((r) => r === "ran")).toHaveLength(1);
    expect(await count(db.pool, "SELECT count(*) AS n FROM jobs")).toBe(1);
    expect(await count(db.pool, "SELECT count(*) AS n FROM jobs WHERE status = 'succeeded'")).toBe(1);
    expect(await count(db.pool, "SELECT count(*) AS n FROM discovery_runs")).toBe(1);
    expect(await count(db.pool, "SELECT count(*) AS n FROM worker_heartbeats")).toBe(2);
    // Nothing more to do in this slot: the next tick enqueues the next slot only after this one is done
    expect(await count(db.pool, "SELECT count(*) AS n FROM markets")).toBe(5);
  });

  it("a crashed worker's job is reclaimed after lease expiry and finished once, without duplicate rows", async () => {
    const gamma = new GammaClient({ fetch: demoGammaFetch(FIXTURE) });
    await enqueueJob(db.pool, "discover", "discover:crash-test");
    const crashed = await claimJob(db.pool, "dead-worker", ["discover"], 60_000);
    expect(crashed).not.toBeNull();
    await db.pool.query(`UPDATE jobs SET locked_until = now() - interval '1 second'`);
    const b = makeRunner("B", async (job, keepAlive) => {
      await runDiscovery({ pool: db.pool, gamma, excludeCategories: [], maxPages: 10, jobId: job.id, keepAlive });
    });
    expect(await b.tick()).toBe("ran");
    const j = (await db.pool.query(`SELECT status, attempts, locked_by FROM jobs WHERE idempotency_key = 'discover:crash-test'`)).rows[0];
    expect(j).toEqual({ status: "succeeded", attempts: 2, locked_by: null });
    expect(await count(db.pool, "SELECT count(*) AS n FROM markets")).toBe(5);
  });

  it("graceful shutdown hands the running job back without consuming an attempt", async () => {
    let entered: () => void = () => undefined;
    const inHandler = new Promise<void>((r) => { entered = r; });
    const runner = makeRunner("G", async (_job, keepAlive) => {
      entered();
      while (await keepAlive()) await new Promise((r) => setTimeout(r, 20));
      throw new Error("stopping");
    });
    runner.start();
    await inHandler;
    await runner.stop(5_000);
    const j = (await db.pool.query(`SELECT status, attempts, locked_by FROM jobs`)).rows[0];
    expect(j).toEqual({ status: "queued", attempts: 0, locked_by: null });
    expect(runner.state.failed).toBe(0);
  });

  it("refuses to mix demo and live data in one database", async () => {
    expect(await assertDataMode(db.pool, "demo", "w1")).toBe("recorded");
    expect(await assertDataMode(db.pool, "demo", "w2")).toBe("matched");
    await expect(assertDataMode(db.pool, "live", "w3")).rejects.toBeInstanceOf(DataModeMismatchError);
  });

  it("health is 200 after a tick, 503 when the loop is stale or the database is down", async () => {
    const runner = makeRunner("H", async () => undefined);
    runner.state.running = true;
    await runner.tick();
    const deps = { pool: db.pool, workerId: "H", mode: "demo" as const, state: runner.state, maxLoopSilenceMs: 60_000 };
    const ok = await healthReport(deps);
    expect(ok.status).toBe(200);
    expect(ok.body["db"]).toBe("ok");
    const stale = await healthReport({ ...deps, now: () => Date.now() + 120_000 });
    expect(stale.status).toBe(503);
    const brokenPool = { query: async () => { throw new Error("connection refused"); } } as unknown as Pool;
    const down = await healthReport({ ...deps, pool: brokenPool });
    expect(down.status).toBe(503);
    expect(down.body["db"]).toBe("down");
  });
});
