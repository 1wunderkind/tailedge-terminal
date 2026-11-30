import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { applyMigrations, countRows, insertBook, type Sql } from "@tailedge/database";
import { parseGammaMarket } from "@tailedge/providers";
import { persistDiscovery } from "../../apps/worker/src/persist.js";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/polymarket");

function load(name: string): { body: { markets?: unknown[] } } {
  return JSON.parse(readFileSync(join(fixtures, name), "utf8")) as { body: { markets?: unknown[] } };
}

async function database(): Promise<Sql> {
  const db = new PGlite();
  return {
    query: async <T>(text: string, params?: readonly unknown[]) => {
      const result = await db.query<T>(text, params ? [...params] : []);
      return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
    },
    exec: async (text: string) => {
      await db.exec(text);
    },
  };
}

const sampleBook = {
  tokenId: "token-1",
  conditionId: "0xabc",
  receivedAt: "2026-11-30T13:00:00.000Z",
  hash: "abc",
  tickSize: 0.01,
  minOrderSize: 5,
  quality: "ok",
  bids: [{ price: 0.4, size: 10 }],
  asks: [{ price: 0.42, size: 8 }],
};

describe("phase 1 and 2 migrations on PostgreSQL", () => {
  it("applies both files, rejects a second copy, and does not invent a book timestamp", async () => {
    const sql = await database();
    const first = await applyMigrations(sql, "2026-11-30T13:00:00.000Z");
    expect(first).toEqual(["0001_phase1_core.sql", "0002_ingestion.sql"]);
    const second = await applyMigrations(sql, "2026-11-30T13:05:00.000Z");
    expect(second).toEqual([]);

    const page = load("gamma-markets-keyset-page1.json");
    const parsed = parseGammaMarket(page.body.markets?.[0]);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const observedAt = "2026-11-30T13:10:00.000Z";
    const saved = await persistDiscovery(sql, { markets: [parsed.market], rejected: [{ marketId: "bad", reason: "not_binary" }], pages: 1, duplicateIds: ["bad"], stopReason: "end" }, observedAt);
    expect(saved.inserted).toBe(1);
    const again = await persistDiscovery(sql, { markets: [parsed.market], rejected: [{ marketId: "bad", reason: "not_binary" }], pages: 1, duplicateIds: [], stopReason: "end" }, observedAt);
    expect(again.inserted).toBe(0);
    expect(await countRows(sql, "markets")).toBe(1);
    expect(await countRows(sql, "outcome_tokens")).toBe(2);
    expect(await countRows(sql, "ingestion_rejections")).toBe(1);

    const noToken = await sql.query<{ token_id: string; label_normalized: string }>(
      "SELECT token_id, label_normalized FROM outcome_tokens ORDER BY source_index",
    );
    const no = noToken.rows.find((row) => row.label_normalized === "no");
    expect(no?.token_id).toBe(parsed.market.no.tokenId);

    const missing = await insertBook(sql, { ...sampleBook, sourceTimestamp: null });
    expect(missing).toEqual({ stored: false, reason: "missing_source_timestamp" });
    expect(await countRows(sql, "book_snapshots")).toBe(0);
    const stamps = await sql.query<{ source_timestamp: string | null }>("SELECT source_timestamp FROM book_snapshots");
    expect(stamps.rows).toEqual([]);

    const stored = await insertBook(sql, { ...sampleBook, sourceTimestamp: "2026-11-30T12:59:00.000Z" });
    expect(stored).toEqual({ stored: true, duplicate: false });
    const duplicate = await insertBook(sql, { ...sampleBook, sourceTimestamp: "2026-11-30T12:59:00.000Z" });
    expect(duplicate).toEqual({ stored: true, duplicate: true });
    expect(await countRows(sql, "book_snapshots")).toBe(1);
  });
});
