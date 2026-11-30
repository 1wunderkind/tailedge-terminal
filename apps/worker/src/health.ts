import { createServer, type Server } from "node:http";
import type { Pool } from "@tailedge/database";
import type { RunnerState } from "./runner.ts";

/**
 * GET /health: 200 when the database answers and the job loop has ticked recently; 503 otherwise.
 * The body reports measured state only (no secrets, no configuration values).
 */
export interface HealthDeps {
  readonly pool: Pool;
  readonly workerId: string;
  readonly mode: "demo" | "live";
  readonly state: RunnerState;
  /** Loop considered stalled when it has not ticked for this long (it ticks at least every poll interval, or after each job page). */
  readonly maxLoopSilenceMs: number;
  readonly now?: () => number;
}

export async function healthReport(d: HealthDeps): Promise<{ status: 200 | 503; body: Record<string, unknown> }> {
  const now = d.now ?? Date.now;
  let db: "ok" | "down" = "ok";
  let lastDiscovery: unknown = null;
  try {
    const r = await d.pool.query(
      `SELECT started_at, finished_at, complete, seen, persisted_new, persisted_changed, rejected, out_of_scope
       FROM discovery_runs ORDER BY id DESC LIMIT 1`,
    );
    lastDiscovery = r.rows[0] ?? null;
  } catch {
    db = "down";
  }
  // The loop is busy (not stalled) while a job runs; heartbeats prove progress then.
  const lastActivity = Math.max(d.state.lastLoopAt?.getTime() ?? 0, d.state.lastBeatAt?.getTime() ?? 0);
  const loopOk = d.state.running && now() - lastActivity <= d.maxLoopSilenceMs;
  const healthy = db === "ok" && loopOk;
  return {
    status: healthy ? 200 : 503,
    body: {
      status: healthy ? "ok" : "unhealthy",
      workerId: d.workerId,
      mode: d.mode,
      db,
      loop: { running: d.state.running, ok: loopOk, lastLoopAt: d.state.lastLoopAt, lastBeatAt: d.state.lastBeatAt },
      currentJob: d.state.currentJob,
      jobs: { completed: d.state.completed, failed: d.state.failed, lastError: d.state.lastError },
      lastDiscovery,
    },
  };
}

export function startHealthServer(port: number, deps: HealthDeps): Server {
  const server = createServer((req, res) => {
    if (req.method !== "GET" || (req.url !== "/health" && req.url !== "/healthz")) {
      res.writeHead(404).end();
      return;
    }
    healthReport(deps).then(
      ({ status, body }) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body)),
      () => res.writeHead(503).end(),
    );
  });
  server.listen(port);
  return server;
}
