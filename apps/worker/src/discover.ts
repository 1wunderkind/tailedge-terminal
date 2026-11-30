import { applyMigrations } from "@tailedge/database";
import { GammaClient } from "@tailedge/providers";
import { Client } from "pg";
import { assertResearchOnly } from "./health.js";
import { persistDiscovery } from "./persist.js";

/** Read-only discovery into DATABASE_URL. Refuses to run without a database. */
export async function discoverFromEnv(env: NodeJS.ProcessEnv = process.env): Promise<{ stored: number; rejected: number }> {
  assertResearchOnly(env.EXECUTION_MODE);
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required; discovery was not run");
  }
  const maxPages = Number(env.DISCOVERY_MAX_PAGES ?? 2);
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  const sql = {
    query: async <T>(text: string, params?: readonly unknown[]) => {
      const result = await client.query(text, params ? [...params] : []);
      return { rows: result.rows as T[], rowCount: result.rowCount ?? 0 };
    },
    exec: async (text: string) => {
      await client.query(text);
    },
  };
  try {
    await applyMigrations(sql, new Date().toISOString());
    const discovery = await new GammaClient().discoverBinaryMarkets({
      closed: "false",
      pageSize: 100,
      maxPages: Number.isFinite(maxPages) && maxPages > 0 ? maxPages : 2,
    });
    const saved = await persistDiscovery(sql, discovery, new Date().toISOString());
    return { stored: saved.stored, rejected: saved.rejected };
  } finally {
    await client.end();
  }
}
