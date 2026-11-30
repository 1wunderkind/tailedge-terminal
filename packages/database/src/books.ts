import { topOfBook } from "@tailedge/core";
import { hasBlockingIssue } from "@tailedge/shared";
import type { BookSnapshot } from "@tailedge/providers";
import type { Client, Queryable } from "./pool.ts";
import { insertBookSnapshot } from "./repositories.ts";

export interface BookCandidate {
  readonly tokenId: string;
  readonly assetId: string;
  readonly marketId: string;
}

export interface CandidateQuery {
  /** Indicative No-price window with a margin around the profile's bounds (Gamma quotes are hourly and indicative). */
  readonly minNoPrice: number;
  readonly maxNoPrice: number;
  readonly minDaysRemaining: number;
  readonly maxDaysRemaining: number;
  readonly minVolumeUsdc: number;
  readonly excludedCategories: readonly string[];
  readonly limit: number;
}

/**
 * Preselect No tokens whose books are worth fetching. Uses the latest indicative Yes quotes: the implied
 * No ask is 1 - Yes best bid. Only a pre-filter; the profile is evaluated later on the real book.
 * Markets without an indicative quote are included (never dropped for missing data).
 */
export async function selectBookCandidates(q: Queryable, c: CandidateQuery, now: Date): Promise<BookCandidate[]> {
  const r = await q.query(
    `SELECT t.id AS token_id, t.asset_id, m.id AS market_id
     FROM markets m
     JOIN outcome_tokens t ON t.market_id = m.id AND t.outcome_side = 'NO'
     LEFT JOIN LATERAL (
       SELECT yes_best_bid FROM market_snapshots s WHERE s.market_id = m.id ORDER BY received_at DESC LIMIT 1
     ) snap ON true
     WHERE m.closed IS NOT TRUE AND m.accepting_orders IS TRUE AND m.enable_order_book IS TRUE
       AND m.end_date BETWEEN $1::timestamptz + ($2 || ' days')::interval AND $1::timestamptz + ($3 || ' days')::interval
       AND COALESCE(m.volume_usdc, 0) >= $4
       AND NOT (COALESCE(m.category, '') = ANY($5))
       AND (snap.yes_best_bid IS NULL OR (1 - snap.yes_best_bid) BETWEEN $6 AND $7)
     ORDER BY m.volume_usdc DESC NULLS LAST
     LIMIT $8`,
    [now, String(c.minDaysRemaining), String(c.maxDaysRemaining), c.minVolumeUsdc, c.excludedCategories, c.minNoPrice, c.maxNoPrice, c.limit],
  );
  return r.rows.map((x: { token_id: string; asset_id: string; market_id: string }) => ({ tokenId: String(x.token_id), assetId: x.asset_id, marketId: String(x.market_id) }));
}

/**
 * Overwrite the current book for a token and archive it into book_snapshots at most once per
 * `archiveIntervalMs`. Returns whether the book state (hash) changed and whether it was archived.
 */
export async function upsertCurrentBook(
  c: Client, tokenId: string, s: BookSnapshot, transport: "rest" | "ws", opts: { maxLevels?: number; archiveIntervalMs?: number; archiveLevels?: number } = {},
): Promise<{ changed: boolean; archived: boolean }> {
  const maxLevels = opts.maxLevels ?? 50;
  const archiveMs = opts.archiveIntervalMs ?? 3_600_000;
  const top = topOfBook(s.book);
  const prev = await c.query(`SELECT book_hash, archived_at FROM current_books WHERE token_id = $1 FOR UPDATE`, [tokenId]);
  const changed = !prev.rowCount || prev.rows[0].book_hash !== s.hash || s.hash === null;
  await c.query(
    `INSERT INTO current_books (token_id, source_ts, received_at, transport, book_hash, best_bid, best_ask, bid_levels, ask_levels, bids, asks, tick_size, min_order_size, issue_codes, blocking)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
     ON CONFLICT (token_id) DO UPDATE SET source_ts = EXCLUDED.source_ts, received_at = EXCLUDED.received_at, transport = EXCLUDED.transport,
       book_hash = EXCLUDED.book_hash, best_bid = EXCLUDED.best_bid, best_ask = EXCLUDED.best_ask, bid_levels = EXCLUDED.bid_levels,
       ask_levels = EXCLUDED.ask_levels, bids = EXCLUDED.bids, asks = EXCLUDED.asks, tick_size = EXCLUDED.tick_size,
       min_order_size = EXCLUDED.min_order_size, issue_codes = EXCLUDED.issue_codes, blocking = EXCLUDED.blocking
     WHERE current_books.received_at < EXCLUDED.received_at`,
    [
      tokenId, new Date(s.sourceTimestamp.epochMs), new Date(s.receivedAtMs), transport, s.hash, top.bestBid, top.bestAsk,
      s.book.bids.length, s.book.asks.length, JSON.stringify(s.book.bids.slice(0, maxLevels)), JSON.stringify(s.book.asks.slice(0, maxLevels)),
      s.book.tickSize, s.minOrderSize, s.issues.map((i) => i.code), hasBlockingIssue(s.issues),
    ],
  );
  const lastArchived = prev.rowCount ? (prev.rows[0].archived_at as Date | null) : null;
  let archived = false;
  if (lastArchived === null || s.receivedAtMs - lastArchived.getTime() >= archiveMs) {
    await insertBookSnapshot(c, tokenId, s, transport, opts.archiveLevels ?? 20);
    await c.query(`UPDATE current_books SET archived_at = $2 WHERE token_id = $1`, [tokenId, new Date(s.receivedAtMs)]);
    archived = true;
  }
  return { changed, archived };
}
