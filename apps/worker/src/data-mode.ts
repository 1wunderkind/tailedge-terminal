import type { Queryable } from "@tailedge/database";

/**
 * Demo fixtures and live data must never mix in one database (ARCHITECTURE.md: "Separate demo fixtures
 * from live data"). The first worker to start records its mode in `settings`; any later worker with a
 * different mode refuses to start. Changing mode needs a fresh database (or an explicit, audited reset).
 */
export class DataModeMismatchError extends Error {}

export async function assertDataMode(q: Queryable, mode: "demo" | "live", actor: string): Promise<"recorded" | "matched"> {
  await q.query(
    `INSERT INTO settings (key, version, value, created_by) VALUES ('data_mode', 1, $1, $2) ON CONFLICT (key, version) DO NOTHING`,
    [JSON.stringify(mode), actor],
  );
  const r = await q.query(`SELECT value, created_by FROM settings WHERE key = 'data_mode' ORDER BY version DESC LIMIT 1`);
  const stored = r.rows[0].value as string;
  if (stored !== mode) {
    throw new DataModeMismatchError(`Database holds ${stored} data; refusing to run in ${mode} mode`);
  }
  return r.rows[0].created_by === actor ? "recorded" : "matched";
}
