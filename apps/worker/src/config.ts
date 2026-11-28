import { hostname } from "node:os";
import { z } from "zod";

/**
 * Worker configuration from environment variables (names match .env.example and docs/DEPLOYMENT.md).
 * Invalid configuration fails at startup instead of producing a half-working worker.
 */
const csv = z.string().transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean));

export const ConfigSchema = z.object({
  DATABASE_URL: z.string().min(1),
  /** demo = labelled fixtures only, never live data; live = public Polymarket APIs. */
  SCANNER_MODE: z.enum(["demo", "live"]).default("demo"),
  GAMMA_BASE_URL: z.string().url().default("https://gamma-api.polymarket.com"),
  DISCOVERY_INTERVAL_S: z.coerce.number().int().min(60).default(300),
  /**
   * Categories (feeTypeCategory values) paged but NOT persisted. Default excludes sports, ~80% of open
   * markets on 2026-11-28, to keep storage within budget; counts still appear in discovery_runs.
   */
  DISCOVERY_EXCLUDE_CATEGORIES: csv.default(["sports"]),
  /** Safety bound on pages per discovery run (Gamma had 1,449 pages of 100 on 2026-11-28). */
  DISCOVERY_MAX_PAGES: z.coerce.number().int().min(1).default(3000),
  BOOKS_INTERVAL_S: z.coerce.number().int().min(60).default(300),
  /** Upper bound on candidate No books fetched per refresh (POST /books takes 500 per request). */
  BOOKS_MAX_CANDIDATES: z.coerce.number().int().min(1).max(20_000).default(3000),
  /** Archive a token's book into book_snapshots at most this often. */
  BOOKS_ARCHIVE_INTERVAL_S: z.coerce.number().int().min(60).default(3600),
  WORKER_ID: z.string().min(1).default(`${hostname()}-${process.pid}`),
  HEALTH_PORT: z.coerce.number().int().min(0).max(65535).default(8081),
  JOB_LEASE_MS: z.coerce.number().int().min(10_000).default(120_000),
  HEARTBEAT_INTERVAL_MS: z.coerce.number().int().min(1_000).default(15_000),
  POLL_INTERVAL_MS: z.coerce.number().int().min(100).default(5_000),
  SHUTDOWN_GRACE_MS: z.coerce.number().int().min(0).default(20_000),
  RUN_MIGRATIONS: z.enum(["true", "false"]).default("true").transform((v) => v === "true"),
});
export type WorkerConfig = z.infer<typeof ConfigSchema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): WorkerConfig {
  const r = ConfigSchema.safeParse(env);
  if (!r.success) {
    // Never echo values (DATABASE_URL contains credentials); report field names only.
    const fields = r.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Invalid worker configuration: ${fields}`);
  }
  return r.data;
}
