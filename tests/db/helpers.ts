import { randomBytes } from "node:crypto";
import pg from "pg";
import { createPool, type Pool } from "@tailedge/database";

/** PG_TEST_URL must point at a server where the user may CREATE DATABASE (a throwaway or CI server, never a shared one). */
export const PG_TEST_URL = process.env["PG_TEST_URL"];
export const MIGRATIONS_DIR = new URL("../../db/migrations", import.meta.url).pathname;

function withDb(url: string, db: string): string {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
}

/** Create an empty, uniquely named database; returns a pool on it and a disposer that drops it. */
export async function freshDatabase(): Promise<{ pool: Pool; url: string; dispose: () => Promise<void> }> {
  if (!PG_TEST_URL) throw new Error("PG_TEST_URL not set");
  const name = `tailedge_test_${randomBytes(5).toString("hex")}`;
  const admin = new pg.Client({ connectionString: PG_TEST_URL });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const url = withDb(PG_TEST_URL, name);
  const pool = createPool({ connectionString: url, max: 6 });
  return {
    pool,
    url,
    dispose: async () => {
      await pool.end();
      const a = new pg.Client({ connectionString: PG_TEST_URL });
      await a.connect();
      await a.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await a.end();
    },
  };
}
