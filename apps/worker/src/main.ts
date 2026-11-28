/**
 * TailEdge ingestion worker (research only: public read-only endpoints, no trading capability).
 *   node --experimental-strip-types apps/worker/src/main.ts
 * Configuration: see config.ts (DATABASE_URL required; SCANNER_MODE demo|live, default demo).
 */
import { fileURLToPath } from "node:url";
import { createPool, runMigrations } from "@tailedge/database";
import { ClobClient, GammaClient } from "@tailedge/providers";
import { loadConfig } from "./config.ts";
import { runBookRefresh } from "./books.ts";
import { assertDataMode } from "./data-mode.ts";
import { demoGammaFetch } from "./demo.ts";
import { runDiscovery } from "./discovery.ts";
import { startHealthServer } from "./health.ts";
import { JobRunner } from "./runner.ts";

const VERSION = process.env["RAILWAY_GIT_COMMIT_SHA"]?.slice(0, 12) ?? process.env["GIT_SHA"] ?? null;
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

async function main(): Promise<void> {
  const cfg = loadConfig();
  const log = (event: string, detail: Record<string, unknown> = {}) =>
    console.log(JSON.stringify({ t: new Date().toISOString(), worker: cfg.WORKER_ID, mode: cfg.SCANNER_MODE, event, ...detail }));

  const pool = createPool({ connectionString: cfg.DATABASE_URL, applicationName: `tailedge-worker:${cfg.WORKER_ID}` });
  if (cfg.RUN_MIGRATIONS) {
    const m = await runMigrations(pool, `${repoRoot}db/migrations`);
    log("migrations", { applied: m.applied, alreadyApplied: m.alreadyApplied.length });
  }
  await assertDataMode(pool, cfg.SCANNER_MODE, cfg.WORKER_ID);

  const gamma = new GammaClient(
    cfg.SCANNER_MODE === "demo"
      ? { fetch: demoGammaFetch(`${repoRoot}tests/fixtures/polymarket/raw/gamma_markets_keyset_open.json`) }
      : { baseUrl: cfg.GAMMA_BASE_URL },
  );

  // Books come from the live CLOB only; demo mode has no book source and therefore no book job.
  const clob = cfg.SCANNER_MODE === "live" ? new ClobClient({}) : null;

  const runner = new JobRunner({
    pool,
    workerId: cfg.WORKER_ID,
    version: VERSION,
    leaseMs: cfg.JOB_LEASE_MS,
    pollIntervalMs: cfg.POLL_INTERVAL_MS,
    heartbeatIntervalMs: cfg.HEARTBEAT_INTERVAL_MS,
    periodic: [
      { kind: "discover", intervalMs: cfg.DISCOVERY_INTERVAL_S * 1000 },
      ...(clob ? [{ kind: "books", intervalMs: cfg.BOOKS_INTERVAL_S * 1000 }] : []),
    ],
    handlers: {
      discover: async (job, keepAlive) => {
        const r = await runDiscovery({ pool, gamma, excludeCategories: cfg.DISCOVERY_EXCLUDE_CATEGORIES, maxPages: cfg.DISCOVERY_MAX_PAGES, jobId: job.id, keepAlive });
        log("discovery_finished", { ...r });
        if (!r.complete) throw new Error(`Discovery incomplete after ${r.pages} pages`);
      },
      ...(clob
        ? {
            books: async (_job, keepAlive) => {
              const r = await runBookRefresh({ pool, clob, maxCandidates: cfg.BOOKS_MAX_CANDIDATES, archiveIntervalMs: cfg.BOOKS_ARCHIVE_INTERVAL_S * 1000, keepAlive });
              log("books_finished", { ...r });
            },
          }
        : {}),
    },
    log,
  });

  const server = startHealthServer(cfg.HEALTH_PORT, {
    pool, workerId: cfg.WORKER_ID, mode: cfg.SCANNER_MODE, state: runner.state,
    maxLoopSilenceMs: Math.max(3 * cfg.POLL_INTERVAL_MS, 3 * cfg.HEARTBEAT_INTERVAL_MS),
  });
  runner.start();
  log("started", { version: VERSION, healthPort: cfg.HEALTH_PORT, exclude: cfg.DISCOVERY_EXCLUDE_CATEGORIES });

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log("shutdown_requested", { signal });
    await runner.stop(cfg.SHUTDOWN_GRACE_MS);
    server.close();
    await pool.end();
    log("stopped");
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((e) => {
  console.error(JSON.stringify({ t: new Date().toISOString(), event: "fatal", error: (e as Error).message }));
  process.exit(1);
});
