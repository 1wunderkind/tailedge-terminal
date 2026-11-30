import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Sql } from "./sql.js";

const HERE = dirname(fileURLToPath(import.meta.url));

export function migrationsDirectory(): string {
  return join(HERE, "../../../db/migrations");
}

export function listMigrationFiles(directory = migrationsDirectory()): string[] {
  return readdirSync(directory)
    .filter((name) => name.endsWith(".sql"))
    .sort();
}

const BOOTSTRAP = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  filename text PRIMARY KEY,
  applied_at timestamptz NOT NULL
)`;

/** Apply pending SQL files. `appliedAt` is the runner clock supplied by the caller. */
export async function applyMigrations(sql: Sql, appliedAt: string, directory = migrationsDirectory()): Promise<string[]> {
  await sql.exec(BOOTSTRAP);
  const applied = await sql.query<{ filename: string }>("SELECT filename FROM schema_migrations");
  const seen = new Set(applied.rows.map((row) => row.filename));
  const ran: string[] = [];
  for (const filename of listMigrationFiles(directory)) {
    if (seen.has(filename)) continue;
    const script = readFileSync(join(directory, filename), "utf8");
    await sql.exec(script);
    await sql.query("INSERT INTO schema_migrations (filename, applied_at) VALUES ($1, $2)", [filename, appliedAt]);
    ran.push(filename);
  }
  return ran;
}
