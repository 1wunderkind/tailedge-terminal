import { getPool } from "../../../lib/db.ts";

export const dynamic = "force-dynamic";

/** Public liveness probe: database reachability and schema version only (no market data). */
export async function GET() {
  const pool = getPool();
  if (!pool) return Response.json({ status: "unhealthy", db: "not_configured" }, { status: 503 });
  try {
    const r = await pool.query(`SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1`);
    return Response.json({ status: "ok", db: "ok", schema: r.rows[0]?.version ?? null });
  } catch {
    return Response.json({ status: "unhealthy", db: "down" }, { status: 503 });
  }
}
