import pg from "pg";

/**
 * PostgreSQL access. NUMERIC values are returned as strings (node-postgres default), which keeps
 * prices, sizes and money exact; convert with decimal.js where arithmetic is needed.
 * timestamptz values are returned as Date (UTC instants).
 */
export type Pool = pg.Pool;
export type Client = pg.PoolClient;
export type Queryable = Pick<pg.Pool, "query"> | Pick<pg.PoolClient, "query">;

export interface PoolOptions {
  readonly connectionString: string;
  readonly max?: number;
  readonly applicationName?: string;
  /** Statement timeout in ms applied to every connection. Default 30 s. */
  readonly statementTimeoutMs?: number;
}

export function createPool(opts: PoolOptions): Pool {
  const pool = new pg.Pool({
    connectionString: opts.connectionString,
    max: opts.max ?? 5,
    application_name: opts.applicationName ?? "tailedge",
    statement_timeout: opts.statementTimeoutMs ?? 30_000,
  });
  // An idle-client error (e.g. the server restarted) must not crash the process; the next query reconnects.
  pool.on("error", () => undefined);
  return pool;
}

/** Run `fn` inside a transaction; rolls back on any thrown error. */
export async function withTransaction<T>(pool: Pool, fn: (c: Client) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}
