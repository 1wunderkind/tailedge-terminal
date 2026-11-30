import { z } from "zod";
import { assessBook, sortLevels, type OrderBook } from "@tailedge/core";
import { issue, parseSourceTimestamp, ReasonCode, type Issue, type SourceTimestamp } from "@tailedge/shared";
import { err, ok, type Result } from "@tailedge/shared";
import { HttpClient, POLYMARKET_HOSTS, type HttpClientOptions } from "../http.ts";

/**
 * CLOB REST adapter (public market data only; no order placement, no auth).
 *
 * Observed contract (2026-11-28): GET /book?token_id=... returns bids sorted
 * ASCENDING and asks sorted DESCENDING (best levels last); `timestamp` is an
 * epoch-milliseconds string; `hash` identifies book state; 404 with
 * {"error":"No orderbook exists for the requested token id"} for unknown or closed books.
 * We re-sort defensively rather than relying on provider ordering.
 */

const LevelSchema = z.object({ price: z.string(), size: z.string() });
export const ClobBookSchema = z.looseObject({
  market: z.string(),
  asset_id: z.string(),
  timestamp: z.string(),
  hash: z.string().nullish(),
  bids: z.array(LevelSchema),
  asks: z.array(LevelSchema),
  min_order_size: z.string().nullish(),
  tick_size: z.string().nullish(),
  neg_risk: z.boolean().nullish(),
  last_trade_price: z.string().nullish(),
});
export type ClobBook = z.infer<typeof ClobBookSchema>;

export interface BookSnapshot {
  readonly book: OrderBook;
  readonly conditionId: string;
  /**
   * Provider book `timestamp` = time of the LAST BOOK CHANGE, not the observation time.
   * Verified 2026-11-28 (docs/research/BOOK_TIMESTAMP_SEMANTICS.md): over 1,897 observed hash changes the
   * timestamp changed exactly with the hash, and on unchanged books it stayed frozen for hours.
   * Use assessBookFreshness(), which judges staleness on confirmation (receipt) time instead.
   */
  readonly sourceTimestamp: SourceTimestamp;
  /** Local receipt time: when this book state was last CONFIRMED current. */
  readonly receivedAtMs: number;
  readonly hash: string | null;
  readonly minOrderSize: string | null;
  readonly lastTradePrice: string | null;
  readonly negRisk: boolean | null;
  /** Data-quality findings (errors and warnings). Callers must gate on hasBlockingIssue. */
  readonly issues: readonly Issue[];
}

export function normalizeClobBook(raw: unknown, receivedAtMs: number, expectedAssetId?: string): Result<BookSnapshot, Issue[]> {
  const p = ClobBookSchema.safeParse(raw);
  if (!p.success) return err([issue(ReasonCode.BOOK_LEVEL_INVALID, "Book payload failed schema validation", "error", { error: p.error.message })]);
  const b = p.data;
  const t = parseSourceTimestamp(b.timestamp, { unit: "ms" });
  if (!t.ok) return err([t.error]);
  const book: OrderBook = {
    assetId: b.asset_id,
    bids: sortLevels(b.bids, "bids"),
    asks: sortLevels(b.asks, "asks"),
    tickSize: b.tick_size ?? null,
  };
  const issues = assessBook(book);
  if (expectedAssetId !== undefined && expectedAssetId !== b.asset_id) {
    issues.push(issue(ReasonCode.BOOK_ASSET_MISMATCH, "Returned asset_id differs from requested", "error", { expectedAssetId, got: b.asset_id }));
  }
  return ok({
    book,
    conditionId: b.market,
    sourceTimestamp: t.value,
    receivedAtMs,
    hash: b.hash ?? null,
    minOrderSize: b.min_order_size ?? null,
    lastTradePrice: b.last_trade_price ?? null,
    negRisk: b.neg_risk ?? null,
    issues,
  });
}

/** Documented maximum items per POST /books request. */
export const CLOB_BOOKS_BATCH_MAX = 500;

/**
 * Maximum asset ids in the INITIAL market-channel subscription message, MEASURED 2026-11-28 (undocumented):
 * 750 ids -> every initial `book` snapshot delivered; 751+ -> snapshots silently NOT delivered
 * while `price_change` deltas still flow. Reproduced on two disjoint token sets, so it is a count
 * limit rather than a payload-size effect.
 * The cap does NOT apply to later dynamic `{"operation":"subscribe"}` messages: one dynamic subscribe of
 * 751 ids delivered all 751 snapshots, and one connection carried 1,250 assets (500 + 3 x 250). Larger
 * per-connection totals were not tested. A client must: keep the initial message <= 750, add further
 * assets in dynamic batches, verify a snapshot arrives for every asset, and never apply deltas to an
 * asset without one. See docs/research/WEBSOCKET_SOAK.md.
 */
export const MARKET_WS_MAX_ASSETS_PER_SUBSCRIPTION = 750;

export interface BookFreshnessPolicy {
  /** Maximum time since the book state was last confirmed (REST receipt, or WS liveness for that asset). */
  readonly maxUnconfirmedMs: number;
  /** Tolerated clock skew when the provider's last-change time appears to be after local receipt. */
  readonly maxFutureSkewMs: number;
}

export interface BookFreshness {
  readonly status: "CONFIRMED" | "UNCONFIRMED" | "FUTURE";
  /** now - receivedAt: how long ago this state was confirmed. Drives the status. */
  readonly sinceConfirmedMs: number;
  /** now - provider last-change time. Informational (book activity); NOT a staleness measure. */
  readonly sinceLastChangeMs: number;
  readonly issue?: Issue;
}

/**
 * Freshness for an order book. An old provider timestamp on a quiet book does NOT make it stale:
 * the book may be unchanged and current. What matters is how long ago we last confirmed its state.
 */
export function assessBookFreshness(s: Pick<BookSnapshot, "sourceTimestamp" | "receivedAtMs">, nowMs: number, policy: BookFreshnessPolicy): BookFreshness {
  const sinceConfirmedMs = nowMs - s.receivedAtMs;
  const sinceLastChangeMs = nowMs - s.sourceTimestamp.epochMs;
  if (s.sourceTimestamp.epochMs - s.receivedAtMs > policy.maxFutureSkewMs) {
    return { status: "FUTURE", sinceConfirmedMs, sinceLastChangeMs, issue: issue(ReasonCode.TIMESTAMP_IN_FUTURE, "Book last-change time is after local receipt beyond tolerance", "error") };
  }
  if (sinceConfirmedMs > policy.maxUnconfirmedMs) {
    return { status: "UNCONFIRMED", sinceConfirmedMs, sinceLastChangeMs, issue: issue(ReasonCode.BOOK_UNCONFIRMED, "Book state not confirmed within policy", "error", { sinceConfirmedMs, maxUnconfirmedMs: policy.maxUnconfirmedMs }) };
  }
  return { status: "CONFIRMED", sinceConfirmedMs, sinceLastChangeMs };
}

export class ClobClient {
  readonly http: HttpClient;
  constructor(opts: Partial<HttpClientOptions> = {}) {
    this.http = new HttpClient({ baseUrl: POLYMARKET_HOSTS.clob, ...opts });
  }

  async getBook(tokenId: string): Promise<Result<BookSnapshot, Issue[]>> {
    const r = await this.http.get("/book", { token_id: tokenId });
    if (!r.ok) return err([r.error]);
    if (r.value.status === 404) return err([issue(ReasonCode.BOOK_NOT_FOUND, "No order book for token", "error", { tokenId })]);
    if (r.value.status !== 200) return err([issue(ReasonCode.HTTP_ERROR, `CLOB /book returned ${r.value.status}`, "error", { tokenId })]);
    return normalizeClobBook(r.value.body, r.value.receivedAtMs, tokenId);
  }

  /** Batch books. Results are keyed by requested token id; tokens missing from the response are reported, not dropped. */
  async getBooks(tokenIds: readonly string[]): Promise<Map<string, Result<BookSnapshot, Issue[]>>> {
    const out = new Map<string, Result<BookSnapshot, Issue[]>>();
    for (let i = 0; i < tokenIds.length; i += CLOB_BOOKS_BATCH_MAX) {
      const chunk = tokenIds.slice(i, i + CLOB_BOOKS_BATCH_MAX);
      const r = await this.http.post("/books", chunk.map((token_id) => ({ token_id })));
      if (!r.ok || r.value.status !== 200 || !Array.isArray(r.value.body)) {
        const e = !r.ok ? r.error : issue(ReasonCode.HTTP_ERROR, `CLOB /books returned ${r.value.status}`);
        for (const id of chunk) out.set(id, err([e]));
        continue;
      }
      const received = r.value.receivedAtMs;
      for (const raw of r.value.body as unknown[]) {
        const n = normalizeClobBook(raw, received);
        const id = n.ok ? n.value.book.assetId : (raw as { asset_id?: string })?.asset_id;
        if (id) out.set(id, n);
      }
      for (const id of chunk) if (!out.has(id)) out.set(id, err([issue(ReasonCode.BOOK_NOT_FOUND, "Token absent from batch response", "error", { tokenId: id })]));
    }
    return out;
  }
}
