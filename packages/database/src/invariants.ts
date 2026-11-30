import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

export const PHASE1_TABLES = [
  "events",
  "markets",
  "outcome_tokens",
  "market_snapshots",
  "book_snapshots",
  "book_levels",
  "price_history",
  "resolution_rules",
  "jobs",
  "system_health",
  "audit_log",
  "settings",
  "alerts",
] as const;

export function migrationPath(): string {
  return join(HERE, "../../../db/migrations/0001_phase1_core.sql");
}

export function readPhase1Migration(sqlPath = migrationPath()): string {
  return readFileSync(sqlPath, "utf8");
}

/** Static checks. They do not connect to PostgreSQL. */
export function migrationProblems(sql: string): string[] {
  const problems: string[] = [];
  const lowered = sql.toLowerCase();
  for (const table of PHASE1_TABLES) {
    if (!lowered.includes(`create table ${table}`)) problems.push(`missing table ${table}`);
  }
  const moneyColumns = ["volume", "liquidity", "best_bid", "best_ask", "price", "size", "fee_rate"];
  for (const column of moneyColumns) {
    const pattern = new RegExp(`\\b${column}\\b[^,\\n]*default\\s+0\\b`, "i");
    if (pattern.test(sql)) problems.push(`${column} defaults to 0`);
  }
  if (!/numeric\s*\(/i.test(sql)) problems.push("monetary columns are not numeric");
  if (!/timestamptz/i.test(sql)) problems.push("timestamps are not timestamptz");
  if (!/idempotency_key/i.test(sql)) problems.push("missing idempotency key");
  if (!/source_timestamp/i.test(sql)) problems.push("missing source timestamp column");
  return problems;
}
