import { DEFAULT_PROFILE, type BookLevel, type FilterProfile } from "@tailedge/core";
import type { Pool } from "@tailedge/database";
import type { StoredMarketRow } from "./scanner-core.ts";

/** Read-only queries for the terminal. Values come back exactly as stored (NUMERIC as strings). */

interface Row { [k: string]: unknown }
const s = (v: unknown) => (v === null || v === undefined ? null : String(v));
const b = (v: unknown) => (v === null || v === undefined ? null : Boolean(v));
const d = (v: unknown) => (v instanceof Date ? v : v === null || v === undefined ? null : new Date(String(v)));

function toStored(r: Row): StoredMarketRow {
  return {
    id: String(r["id"]), sourceMarketId: String(r["source_market_id"]), question: s(r["question"]), slug: s(r["slug"]),
    category: s(r["category"]), endDate: d(r["end_date"]), closed: b(r["closed"]), acceptingOrders: b(r["accepting_orders"]),
    volumeUsdc: s(r["volume_usdc"]), liquidityUsdc: s(r["liquidity_usdc"]), feesEnabled: b(r["fees_enabled"]),
    feeRate: s(r["fee_rate"]), feeExponent: s(r["fee_exponent"]), feeTakerOnly: b(r["fee_taker_only"]),
    splitClause: b(r["rules_split_clause"]), negRisk: b(r["neg_risk"]),
    book: r["cb_received_at"] === null || r["cb_received_at"] === undefined ? null : {
      bids: r["cb_bids"] as BookLevel[], asks: r["cb_asks"] as BookLevel[], tickSize: s(r["cb_tick_size"]),
      sourceTs: d(r["cb_source_ts"])!, receivedAt: d(r["cb_received_at"])!, blocking: Boolean(r["cb_blocking"]),
    },
  };
}

const MARKET_SELECT = `
  m.id, m.source_market_id, m.question, m.slug, m.category, m.end_date, m.closed, m.accepting_orders,
  m.volume_usdc, m.liquidity_usdc, m.fees_enabled, m.fee_rate, m.fee_exponent, m.fee_taker_only, m.rules_split_clause, m.neg_risk,
  cb.bids AS cb_bids, cb.asks AS cb_asks, cb.tick_size AS cb_tick_size, cb.source_ts AS cb_source_ts,
  cb.received_at AS cb_received_at, cb.blocking AS cb_blocking`;

/**
 * Markets inside the profile's structural window (trading, duration, volume, category), with their
 * current No book if one is stored. The price conditions are evaluated in buildScannerRow on the book.
 */
export async function scannerMarkets(pool: Pool, now: Date, p: FilterProfile = DEFAULT_PROFILE, limit = 5000): Promise<StoredMarketRow[]> {
  const r = await pool.query(
    `SELECT ${MARKET_SELECT}
     FROM markets m
     JOIN outcome_tokens t ON t.market_id = m.id AND t.outcome_side = 'NO'
     LEFT JOIN current_books cb ON cb.token_id = t.id
     WHERE m.closed IS NOT TRUE
       AND m.end_date BETWEEN $1::timestamptz + ($2 || ' days')::interval AND $1::timestamptz + ($3 || ' days')::interval
       AND COALESCE(m.volume_usdc, 0) >= $4
       AND NOT (COALESCE(m.category, '') = ANY($5))
     ORDER BY (cb.token_id IS NULL), m.volume_usdc DESC NULLS LAST
     LIMIT $6`,
    [now, String(p.minDaysRemaining), String(p.maxDaysRemaining), p.minVolumeUsdc, p.excludedCategories, limit],
  );
  return r.rows.map(toStored);
}

export async function marketById(pool: Pool, id: string): Promise<null | {
  stored: StoredMarketRow; description: string | null; resolutionSource: string | null;
  rules: { version: number; observedAt: Date; description: string | null }[];
  tokens: { side: string; label: string; assetId: string }[];
  snapshots: { receivedAt: Date; yesBid: string | null; yesAsk: string | null; volume: string | null }[];
  events: { title: string | null; slug: string | null }[];
  conditionId: string; protocolVersion: string; firstSeenAt: Date; lastChangedAt: Date | null; bookSourceTs: Date | null; bookReceivedAt: Date | null;
  bidLevels: number | null; askLevels: number | null;
}> {
  if (!/^\d+$/.test(id)) return null;
  const r = await pool.query(
    `SELECT ${MARKET_SELECT}, m.condition_id, m.protocol_version, m.first_seen_at, m.last_changed_at,
            cb.bid_levels AS cb_bid_levels, cb.ask_levels AS cb_ask_levels,
            (SELECT description FROM resolution_rules rr WHERE rr.market_id = m.id ORDER BY version DESC LIMIT 1) AS description,
            (SELECT resolution_source FROM resolution_rules rr WHERE rr.market_id = m.id ORDER BY version DESC LIMIT 1) AS resolution_source
     FROM markets m
     JOIN outcome_tokens t ON t.market_id = m.id AND t.outcome_side = 'NO'
     LEFT JOIN current_books cb ON cb.token_id = t.id
     WHERE m.id = $1`,
    [id],
  );
  if (!r.rowCount) return null;
  const row = r.rows[0] as Row;
  const [rules, tokens, snaps, events] = await Promise.all([
    pool.query(`SELECT version, observed_at, description FROM resolution_rules WHERE market_id = $1 ORDER BY version DESC`, [id]),
    pool.query(`SELECT outcome_side, outcome_label, asset_id FROM outcome_tokens WHERE market_id = $1 ORDER BY outcome_index`, [id]),
    pool.query(`SELECT received_at, yes_best_bid, yes_best_ask, volume_usdc FROM market_snapshots WHERE market_id = $1 ORDER BY received_at DESC LIMIT 48`, [id]),
    pool.query(`SELECT e.title, e.slug FROM market_events me JOIN events e ON e.id = me.event_id WHERE me.market_id = $1`, [id]),
  ]);
  return {
    stored: toStored(row), description: s(row["description"]), resolutionSource: s(row["resolution_source"]),
    rules: rules.rows.map((x: Row) => ({ version: Number(x["version"]), observedAt: d(x["observed_at"])!, description: s(x["description"]) })),
    tokens: tokens.rows.map((x: Row) => ({ side: String(x["outcome_side"]), label: String(x["outcome_label"]), assetId: String(x["asset_id"]) })),
    snapshots: snaps.rows.map((x: Row) => ({ receivedAt: d(x["received_at"])!, yesBid: s(x["yes_best_bid"]), yesAsk: s(x["yes_best_ask"]), volume: s(x["volume_usdc"]) })),
    events: events.rows.map((x: Row) => ({ title: s(x["title"]), slug: s(x["slug"]) })),
    conditionId: String(row["condition_id"]), protocolVersion: String(row["protocol_version"]),
    firstSeenAt: d(row["first_seen_at"])!, lastChangedAt: d(row["last_changed_at"]),
    bookSourceTs: d(row["cb_source_ts"]), bookReceivedAt: d(row["cb_received_at"]),
    bidLevels: row["cb_bid_levels"] === null || row["cb_bid_levels"] === undefined ? null : Number(row["cb_bid_levels"]),
    askLevels: row["cb_ask_levels"] === null || row["cb_ask_levels"] === undefined ? null : Number(row["cb_ask_levels"]),
  };
}

export interface CommandCenter {
  dataMode: string | null;
  schemaVersion: string | null;
  markets: number;
  openMarkets: number;
  splitClauseMarkets: number;
  rejections: number;
  currentBooks: number;
  freshBooks: number;
  archivedBookSnapshots: number;
  lastRun: null | { startedAt: Date; finishedAt: Date | null; complete: boolean | null; seen: number; persistedNew: number; changed: number; unchanged: number; rejected: number; outOfScope: number; byCategory: Record<string, number> };
  workers: { workerId: string; lastBeatAt: Date; startedAt: Date; version: string | null; detail: Record<string, unknown> }[];
  recentFailures: { component: string; status: string; observedAt: Date; detail: Record<string, unknown> }[];
}

export async function commandCenter(pool: Pool, now: Date, maxBookAgeMs: number): Promise<CommandCenter> {
  const one = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows[0] as Row | undefined;
  const [mode, schema, counts, books, run, workers, failures] = await Promise.all([
    one(`SELECT value FROM settings WHERE key = 'data_mode' ORDER BY version DESC LIMIT 1`),
    one(`SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1`),
    one(`SELECT (SELECT count(*) FROM markets) AS markets,
                (SELECT count(*) FROM markets WHERE closed IS NOT TRUE) AS open_markets,
                (SELECT count(*) FROM markets WHERE rules_split_clause) AS split,
                (SELECT count(*) FROM market_rejections) AS rejections,
                (SELECT count(*) FROM book_snapshots) AS archived`),
    one(`SELECT count(*) AS total, count(*) FILTER (WHERE received_at >= $1::timestamptz - ($2 || ' milliseconds')::interval AND NOT blocking) AS fresh FROM current_books`, [now, String(maxBookAgeMs)]),
    one(`SELECT * FROM discovery_runs WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1`),
    pool.query(`SELECT worker_id, last_beat_at, started_at, version, detail FROM worker_heartbeats ORDER BY last_beat_at DESC LIMIT 10`),
    pool.query(`SELECT component, status, observed_at, detail FROM system_health WHERE status <> 'ok' ORDER BY observed_at DESC LIMIT 10`),
  ]);
  return {
    dataMode: mode ? String(mode["value"]) : null,
    schemaVersion: schema ? String(schema["version"]) : null,
    markets: Number(counts?.["markets"] ?? 0), openMarkets: Number(counts?.["open_markets"] ?? 0), splitClauseMarkets: Number(counts?.["split"] ?? 0),
    rejections: Number(counts?.["rejections"] ?? 0), archivedBookSnapshots: Number(counts?.["archived"] ?? 0),
    currentBooks: Number(books?.["total"] ?? 0), freshBooks: Number(books?.["fresh"] ?? 0),
    lastRun: run ? {
      startedAt: d(run["started_at"])!, finishedAt: d(run["finished_at"]), complete: b(run["complete"]), seen: Number(run["seen"]),
      persistedNew: Number(run["persisted_new"]), changed: Number(run["persisted_changed"]), unchanged: Number(run["unchanged"]),
      rejected: Number(run["rejected"]), outOfScope: Number(run["out_of_scope"]), byCategory: run["by_category"] as Record<string, number>,
    } : null,
    workers: workers.rows.map((x: Row) => ({ workerId: String(x["worker_id"]), lastBeatAt: d(x["last_beat_at"])!, startedAt: d(x["started_at"])!, version: s(x["version"]), detail: x["detail"] as Record<string, unknown> })),
    recentFailures: failures.rows.map((x: Row) => ({ component: String(x["component"]), status: String(x["status"]), observedAt: d(x["observed_at"])!, detail: x["detail"] as Record<string, unknown> })),
  };
}

export async function dataQuality(pool: Pool): Promise<{
  rejectionCodes: { code: string; markets: number }[];
  bookIssueCodes: { code: string; books: number }[];
  runs: { id: string; startedAt: Date; finishedAt: Date | null; complete: boolean | null; pages: number; seen: number; persistedNew: number; changed: number; unchanged: number; rejected: number; outOfScope: number }[];
  recentRejections: { sourceMarketId: string; codes: string[]; question: string | null; lastSeenAt: Date | null }[];
}> {
  const [codes, bookCodes, runs, recent] = await Promise.all([
    pool.query(`SELECT code, count(*) AS n FROM market_rejections, unnest(reason_codes) AS code GROUP BY code ORDER BY n DESC`),
    pool.query(`SELECT code, count(*) AS n FROM current_books, unnest(issue_codes) AS code GROUP BY code ORDER BY n DESC`),
    pool.query(`SELECT * FROM discovery_runs ORDER BY id DESC LIMIT 20`),
    pool.query(`SELECT source_market_id, reason_codes, raw->>'question' AS question, last_seen_at FROM market_rejections ORDER BY last_seen_at DESC NULLS LAST LIMIT 50`),
  ]);
  return {
    rejectionCodes: codes.rows.map((x: Row) => ({ code: String(x["code"]), markets: Number(x["n"]) })),
    bookIssueCodes: bookCodes.rows.map((x: Row) => ({ code: String(x["code"]), books: Number(x["n"]) })),
    runs: runs.rows.map((x: Row) => ({
      id: String(x["id"]), startedAt: d(x["started_at"])!, finishedAt: d(x["finished_at"]), complete: b(x["complete"]), pages: Number(x["pages"]), seen: Number(x["seen"]),
      persistedNew: Number(x["persisted_new"]), changed: Number(x["persisted_changed"]), unchanged: Number(x["unchanged"]), rejected: Number(x["rejected"]), outOfScope: Number(x["out_of_scope"]),
    })),
    recentRejections: recent.rows.map((x: Row) => ({ sourceMarketId: String(x["source_market_id"]), codes: x["reason_codes"] as string[], question: s(x["question"]), lastSeenAt: d(x["last_seen_at"]) })),
  };
}
