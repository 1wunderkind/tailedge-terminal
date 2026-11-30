import { createPool, type Pool } from "@tailedge/database";

/**
 * One pool per server process. The web app only READS; all writes belong to the worker.
 * DATABASE_URL is required; without it pages render an explicit "database not configured" state.
 */
let pool: Pool | null = null;

export function getPool(): Pool | null {
  const url = process.env["DATABASE_URL"];
  if (!url) return null;
  if (!pool) pool = createPool({ connectionString: url, max: 4, applicationName: "tailedge-web", statementTimeoutMs: 15_000 });
  return pool;
}
