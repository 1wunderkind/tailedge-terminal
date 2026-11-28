import { createHash } from "node:crypto";
import { topOfBook } from "@tailedge/core";
import { hasBlockingIssue, issue, ReasonCode, type Issue, type SourceTimestamp } from "@tailedge/shared";
import { feeTypeCategory, type BinaryMarket, type BookSnapshot } from "@tailedge/providers";
import type { Client, Queryable } from "./pool.ts";

/**
 * Idempotent persistence for market data. Every function is safe to re-run with the same input:
 * natural keys are UNIQUE and writes use ON CONFLICT. Missing values are stored as NULL, never 0.
 */

const tsOrNull = (t: SourceTimestamp | null) => (t === null ? null : new Date(t.epochMs));

interface RawEvent { id: string; slug?: string | null; title?: string | null }

export type UpsertMarketResult =
  | { readonly ok: true; readonly marketId: string; readonly inserted: boolean; readonly rulesVersion: number | null }
  | { readonly ok: false; readonly issue: Issue };

/**
 * Upsert a normalised market, its events, outcome tokens, an indicative snapshot and (if changed) a new
 * immutable resolution-rules version. Must run inside a transaction (pass a Client from withTransaction).
 * Uses a savepoint: never run two upsertMarket calls concurrently on the same client.
 */
export async function upsertMarket(c: Client, m: BinaryMarket, raw: unknown, observedAt: Date): Promise<UpsertMarketResult> {
  await c.query("SAVEPOINT upsert_market");
  try {
    const r = await c.query(
      `INSERT INTO markets (source_market_id, condition_id, question_id, slug, question, protocol_version, asset_id_kind,
         neg_risk, fee_type, fees_enabled, fee_rate, fee_exponent, fee_taker_only, tick_size, min_order_size_usdc, category,
         active, closed, archived, accepting_orders, enable_order_book, source_created_at, start_date, end_date, closed_time,
         volume_usdc, liquidity_usdc, rules_split_clause, first_seen_at, last_seen_at, raw)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$29,$30)
       ON CONFLICT (source, source_market_id) DO UPDATE SET
         question_id = EXCLUDED.question_id, slug = EXCLUDED.slug, question = EXCLUDED.question,
         neg_risk = EXCLUDED.neg_risk, fee_type = EXCLUDED.fee_type, fees_enabled = EXCLUDED.fees_enabled,
         fee_rate = EXCLUDED.fee_rate, fee_exponent = EXCLUDED.fee_exponent, fee_taker_only = EXCLUDED.fee_taker_only,
         tick_size = EXCLUDED.tick_size, min_order_size_usdc = EXCLUDED.min_order_size_usdc, category = EXCLUDED.category,
         active = EXCLUDED.active, closed = EXCLUDED.closed, archived = EXCLUDED.archived,
         accepting_orders = EXCLUDED.accepting_orders, enable_order_book = EXCLUDED.enable_order_book,
         start_date = EXCLUDED.start_date, end_date = EXCLUDED.end_date, closed_time = EXCLUDED.closed_time,
         volume_usdc = EXCLUDED.volume_usdc, liquidity_usdc = EXCLUDED.liquidity_usdc,
         rules_split_clause = EXCLUDED.rules_split_clause,
         last_seen_at = GREATEST(markets.last_seen_at, EXCLUDED.last_seen_at), raw = EXCLUDED.raw
       RETURNING id, (xmax = 0) AS inserted`,
      [
        m.marketId, m.conditionId, m.questionId, m.slug, m.question, m.protocolVersion, m.assetIdKind,
        m.negRisk, m.feeType, m.fees.feesEnabled, m.fees.schedule?.rate ?? null, m.fees.schedule?.exponent ?? null,
        m.fees.schedule?.takerOnly ?? null, m.tickSize, m.minOrderSizeUsdc, feeTypeCategory(m.feeType),
        m.status.active, m.status.closed, m.status.archived, m.status.acceptingOrders, m.status.enableOrderBook,
        tsOrNull(m.timing.createdAt), tsOrNull(m.timing.startDate), tsOrNull(m.timing.endDate), tsOrNull(m.timing.closedTime),
        m.volumeUsdc, m.liquidityUsdc, m.rulesFlags.splitClause, observedAt, JSON.stringify(raw),
      ],
    );
    const marketId = String(r.rows[0].id);
    const inserted = r.rows[0].inserted as boolean;

    for (const side of ["yes", "no"] as const) {
      const o = m[side];
      await c.query(
        `INSERT INTO outcome_tokens (market_id, outcome_label, outcome_side, outcome_index, asset_id)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (market_id, outcome_side) DO UPDATE SET outcome_label = EXCLUDED.outcome_label,
           outcome_index = EXCLUDED.outcome_index, asset_id = EXCLUDED.asset_id`,
        [marketId, o.label, side.toUpperCase(), o.index, o.assetId],
      );
    }

    const events = ((raw as { events?: RawEvent[] } | null)?.events ?? []).filter((e) => typeof e?.id === "string");
    for (const e of events) {
      const ev = await c.query(
        `INSERT INTO events (source_event_id, slug, title, first_seen_at, last_seen_at) VALUES ($1,$2,$3,$4,$4)
         ON CONFLICT (source, source_event_id) DO UPDATE SET slug = EXCLUDED.slug, title = EXCLUDED.title,
           last_seen_at = GREATEST(events.last_seen_at, EXCLUDED.last_seen_at)
         RETURNING id`,
        [e.id, e.slug ?? null, e.title ?? null, observedAt],
      );
      await c.query(`INSERT INTO market_events (market_id, event_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [marketId, ev.rows[0].id]);
    }

    await c.query(
      `INSERT INTO market_snapshots (market_id, received_at, yes_best_bid, yes_best_ask, yes_last_trade, volume_usdc, liquidity_usdc, accepting_orders)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (market_id, received_at) DO NOTHING`,
      [marketId, observedAt, m.indicativeYes.bestBid, m.indicativeYes.bestAsk, m.indicativeYes.lastTrade, m.volumeUsdc, m.liquidityUsdc, m.status.acceptingOrders],
    );

    const rulesVersion = await recordResolutionRules(c, marketId, m.description, m.resolutionSource, observedAt);
    await c.query("RELEASE SAVEPOINT upsert_market");
    return { ok: true, marketId, inserted, rulesVersion };
  } catch (e) {
    await c.query("ROLLBACK TO SAVEPOINT upsert_market");
    const pgErr = e as { code?: string; constraint?: string };
    if (pgErr.code === "23505" && pgErr.constraint === "markets_source_condition_id_key") {
      return { ok: false, issue: issue(ReasonCode.MARKET_CONDITION_ID_CONFLICT, "conditionId already stored for another market", "error", { marketId: m.marketId, conditionId: m.conditionId }) };
    }
    throw e;
  }
}

/**
 * Append a new immutable resolution-rules version when the text changed. Returns the new version
 * number, or null when the current text is already stored.
 */
export async function recordResolutionRules(c: Queryable, marketId: string, description: string | null, resolutionSource: string | null, observedAt: Date): Promise<number | null> {
  const sha = createHash("sha256").update(JSON.stringify([description, resolutionSource])).digest("hex");
  const r = await c.query(
    `INSERT INTO resolution_rules (market_id, version, description, resolution_source, content_sha256, observed_at)
     SELECT $1, COALESCE(MAX(version), 0) + 1, $2, $3, $4, $5 FROM resolution_rules WHERE market_id = $1
     ON CONFLICT (market_id, content_sha256) DO NOTHING
     RETURNING version`,
    [marketId, description, resolutionSource, sha, observedAt],
  );
  return r.rowCount ? Number(r.rows[0].version) : null;
}

/** Record (or refresh) a rejected market with its reasons. One row per distinct reason set. */
export async function recordRejection(c: Queryable, sourceMarketId: string, issues: readonly Issue[], raw: unknown, observedAt: Date): Promise<void> {
  const codes = [...new Set(issues.map((i) => i.code))].sort();
  if (codes.length === 0) throw new Error("recordRejection requires at least one issue");
  await c.query(
    `INSERT INTO market_rejections (source_market_id, reason_codes, issues, raw, observed_at, last_seen_at)
     VALUES ($1,$2,$3,$4,$5,$5)
     ON CONFLICT (source, source_market_id, reason_codes) DO UPDATE SET
       last_seen_at = GREATEST(market_rejections.last_seen_at, EXCLUDED.last_seen_at), raw = EXCLUDED.raw, issues = EXCLUDED.issues`,
    [sourceMarketId, codes, JSON.stringify(issues), JSON.stringify(raw), observedAt],
  );
}

/**
 * Persist a REST or WS book snapshot with its levels (rank 0 = best). Idempotent on (token, received_at, transport).
 * `source_ts` is the provider's LAST-CHANGE time; `received_at` is the confirmation time.
 * `maxLevelsPerSide` bounds storage (see DEPLOYMENT.md cost notes); the level counts stored on the
 * snapshot row are the full counts, so truncation is visible.
 */
export async function insertBookSnapshot(
  c: Client, outcomeTokenId: string, s: BookSnapshot, transport: "rest" | "ws", maxLevelsPerSide = 20,
): Promise<{ snapshotId: string; inserted: boolean }> {
  const top = topOfBook(s.book);
  const r = await c.query(
    `INSERT INTO book_snapshots (token_id, source_ts, received_at, book_hash, transport, best_bid, best_ask, bid_levels, ask_levels, tick_size, issue_codes, blocking)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     ON CONFLICT (token_id, received_at, transport) DO NOTHING
     RETURNING id`,
    [
      outcomeTokenId, new Date(s.sourceTimestamp.epochMs), new Date(s.receivedAtMs), s.hash, transport,
      top.bestBid, top.bestAsk, s.book.bids.length, s.book.asks.length, s.book.tickSize,
      s.issues.map((i) => i.code), hasBlockingIssue(s.issues),
    ],
  );
  if (!r.rowCount) {
    const existing = await c.query(`SELECT id FROM book_snapshots WHERE token_id = $1 AND received_at = $2 AND transport = $3`, [outcomeTokenId, new Date(s.receivedAtMs), transport]);
    return { snapshotId: String(existing.rows[0].id), inserted: false };
  }
  const snapshotId = String(r.rows[0].id);
  const rows: unknown[] = [];
  const add = (side: "bid" | "ask", levels: readonly { price: string; size: string }[]) =>
    levels.slice(0, maxLevelsPerSide).forEach((l, rank) => rows.push(snapshotId, side, rank, l.price, l.size));
  // Only valid levels can be stored (table CHECKs); invalid books are kept as a snapshot row with issue codes.
  if (!hasBlockingIssue(s.issues)) {
    add("bid", s.book.bids);
    add("ask", s.book.asks);
  }
  for (let i = 0; i < rows.length; i += 5 * 500) {
    const chunk = rows.slice(i, i + 5 * 500);
    const values = Array.from({ length: chunk.length / 5 }, (_, k) => `($${k * 5 + 1},$${k * 5 + 2},$${k * 5 + 3},$${k * 5 + 4},$${k * 5 + 5})`).join(",");
    await c.query(`INSERT INTO book_levels (snapshot_id, side, rank, price, size) VALUES ${values}`, chunk);
  }
  return { snapshotId, inserted: true };
}

/** Resolve outcome-token row ids for asset ids. Unknown asset ids are absent from the map. */
export async function outcomeTokenIds(c: Queryable, assetIds: readonly string[]): Promise<Map<string, string>> {
  if (assetIds.length === 0) return new Map();
  const r = await c.query(`SELECT id, asset_id FROM outcome_tokens WHERE asset_id = ANY($1)`, [assetIds]);
  return new Map(r.rows.map((x: { id: string; asset_id: string }) => [x.asset_id, String(x.id)]));
}
