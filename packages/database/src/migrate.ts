import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Pool } from "./pool.ts";

/**
 * Migration runner.
 * - Files: `NNNN_name.sql` in lexical order. Each file manages its own BEGIN/COMMIT and inserts its
 *   own version into schema_migrations (the files remain runnable by psql, as in scripts/test-db.sh).
 * - Concurrency: a session-level advisory lock, so two workers starting together cannot both migrate.
 * - Safety: refuses to run if an applied file's checksum changed, or if an unapplied file sorts before
 *   the newest applied one (out-of-order). Never edits or deletes applied migrations.
 */
export const MIGRATION_LOCK_KEY = 7_274_101; // arbitrary constant, stable across releases

export interface MigrationFile {
  readonly version: string;
  readonly path: string;
  readonly sql: string;
  readonly checksum: string;
}

export interface MigrationResult {
  readonly applied: string[];
  readonly alreadyApplied: string[];
  readonly checksumsBackfilled: string[];
}

export class MigrationError extends Error {}

export function loadMigrations(dir: string): MigrationFile[] {
  return readdirSync(dir)
    .filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f))
    .sort()
    .map((f) => {
      const sql = readFileSync(join(dir, f), "utf8");
      return { version: f.replace(/\.sql$/, ""), path: join(dir, f), sql, checksum: createHash("sha256").update(sql).digest("hex") };
    });
}

export async function runMigrations(pool: Pool, dir: string): Promise<MigrationResult> {
  const files = loadMigrations(dir);
  const c = await pool.connect();
  try {
    await c.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_KEY]);
    const exists = (await c.query(`SELECT to_regclass('public.schema_migrations') IS NOT NULL AS e`)).rows[0].e as boolean;
    let applied = new Map<string, string | null>();
    if (exists) {
      const hasChecksum = (await c.query(
        `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'schema_migrations' AND column_name = 'checksum') AS e`,
      )).rows[0].e as boolean;
      const rows = (await c.query(`SELECT version, ${hasChecksum ? "checksum" : "NULL::text AS checksum"} FROM schema_migrations`)).rows as { version: string; checksum: string | null }[];
      applied = new Map(rows.map((r) => [r.version, r.checksum]));
    }

    const known = new Set(files.map((f) => f.version));
    for (const v of applied.keys()) {
      if (!known.has(v)) throw new MigrationError(`Applied migration ${v} has no file in ${dir}`);
    }
    const newestApplied = [...applied.keys()].sort().at(-1) ?? null;
    for (const f of files) {
      const stored = applied.get(f.version);
      if (stored !== undefined && stored !== null && stored !== f.checksum) {
        throw new MigrationError(`Migration ${f.version} was edited after being applied (checksum mismatch)`);
      }
      if (stored === undefined && newestApplied !== null && f.version < newestApplied) {
        throw new MigrationError(`Migration ${f.version} is unapplied but sorts before applied ${newestApplied} (out of order)`);
      }
    }

    const result: MigrationResult = { applied: [], alreadyApplied: [], checksumsBackfilled: [] };
    for (const f of files) {
      if (applied.has(f.version)) {
        result.alreadyApplied.push(f.version);
        continue;
      }
      await c.query(f.sql); // the file contains its own transaction
      const recorded = (await c.query("SELECT 1 FROM schema_migrations WHERE version = $1", [f.version])).rowCount;
      if (recorded !== 1) throw new MigrationError(`Migration ${f.version} did not record itself in schema_migrations`);
      result.applied.push(f.version);
      applied.set(f.version, null);
    }

    // Record checksums once the checksum column exists (0003+). Backfills rows applied before it existed.
    const hasChecksumNow = (await c.query(
      `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'schema_migrations' AND column_name = 'checksum') AS e`,
    )).rows[0].e as boolean;
    if (hasChecksumNow) {
      for (const f of files) {
        const r = await c.query("UPDATE schema_migrations SET checksum = $2 WHERE version = $1 AND checksum IS NULL", [f.version, f.checksum]);
        if ((r.rowCount ?? 0) > 0 && !result.applied.includes(f.version)) result.checksumsBackfilled.push(f.version);
      }
    }
    return result;
  } finally {
    await c.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_KEY]).catch(() => undefined);
    c.release();
  }
}
