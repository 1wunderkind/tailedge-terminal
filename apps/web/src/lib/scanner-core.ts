import Decimal from "decimal.js";
import {
  assessBook, breakEvenYesProbability, DEFAULT_PROFILE, evaluateFilter, sortLevels, topOfBook, walkBook,
  type BookLevel, type FilterProfile, type FilterResult, type MarketFeeConfig, type OrderBook,
} from "@tailedge/core";
import { assessBookFreshness, type BookFreshness } from "@tailedge/providers";
import { hasBlockingIssue, type Issue } from "@tailedge/shared";

/**
 * Pure scanner logic: one stored market + its current No book -> one scanner row.
 * Every displayed price is derived from the stored book; nothing is invented. Missing inputs stay null.
 */
export interface StoredMarketRow {
  readonly id: string;
  readonly sourceMarketId: string;
  readonly question: string | null;
  readonly slug: string | null;
  readonly category: string | null;
  readonly endDate: Date | null;
  readonly closed: boolean | null;
  readonly acceptingOrders: boolean | null;
  readonly volumeUsdc: string | null;
  readonly liquidityUsdc: string | null;
  readonly feesEnabled: boolean | null;
  readonly feeRate: string | null;
  readonly feeExponent: string | null;
  readonly feeTakerOnly: boolean | null;
  readonly splitClause: boolean | null;
  readonly negRisk: boolean | null;
  /** Current No book, if one was stored. */
  readonly book: null | {
    readonly bids: readonly BookLevel[];
    readonly asks: readonly BookLevel[];
    readonly tickSize: string | null;
    readonly sourceTs: Date;
    readonly receivedAt: Date;
    readonly blocking: boolean;
  };
}

export interface ScannerRow {
  readonly id: string;
  readonly sourceMarketId: string;
  readonly question: string | null;
  readonly slug: string | null;
  readonly category: string | null;
  readonly endDate: Date | null;
  readonly daysRemaining: number | null;
  readonly volumeUsdc: number | null;
  readonly liquidityUsdc: number | null;
  readonly bestBid: string | null;
  readonly bestAsk: string | null;
  readonly spread: string | null;
  /** Executable VWAP (excl. fees) for the profile notional; null if not fillable or no book. */
  readonly vwap: string | null;
  /** All-in executable No price (VWAP + taker fees); null if fees unknown, not fillable or no book. */
  readonly allInNoPrice: string | null;
  /** Maximum P(YES) at which buying No at the all-in price breaks even: 1 - a. Deterministic, no forecast needed. */
  readonly breakEvenYes: number | null;
  readonly freshness: BookFreshness | null;
  readonly filter: FilterResult;
  readonly warnings: readonly Issue[];
}

export function feeConfig(m: Pick<StoredMarketRow, "feesEnabled" | "feeRate" | "feeExponent" | "feeTakerOnly">): MarketFeeConfig {
  if (m.feesEnabled === null) return { feesEnabled: null, schedule: null };
  if (!m.feesEnabled) return { feesEnabled: false, schedule: null };
  if (m.feeRate === null || m.feeExponent === null || m.feeTakerOnly === null) return { feesEnabled: null, schedule: null };
  return { feesEnabled: true, schedule: { rate: Number(m.feeRate), exponent: Number(m.feeExponent), takerOnly: m.feeTakerOnly } };
}

export function toOrderBook(assetId: string, b: NonNullable<StoredMarketRow["book"]>): OrderBook {
  return { assetId, bids: sortLevels(b.bids, "bids"), asks: sortLevels(b.asks, "asks"), tickSize: b.tickSize };
}

export interface ScannerOptions {
  readonly profile?: FilterProfile;
  readonly nowMs: number;
  /** Max time since a book was last confirmed (REST refresh runs every 5 min). Default 15 min. */
  readonly maxBookAgeMs?: number;
}

export function buildScannerRow(m: StoredMarketRow, o: ScannerOptions): ScannerRow {
  const p = o.profile ?? DEFAULT_PROFILE;
  const fees = feeConfig(m);
  const num = (s: string | null) => (s === null ? null : Number(s));
  const warnings: Issue[] = [];
  let bestBid: string | null = null, bestAsk: string | null = null, spread: string | null = null;
  let vwap: string | null = null, allIn: string | null = null, freshness: BookFreshness | null = null;
  let bookUsable = false;

  if (m.book) {
    const book = toOrderBook(m.sourceMarketId, m.book);
    const quality = assessBook(book);
    warnings.push(...quality.filter((i) => i.severity === "warning"));
    const top = topOfBook(book);
    bestBid = top.bestBid;
    bestAsk = top.bestAsk;
    spread = top.spread;
    freshness = assessBookFreshness(
      { sourceTimestamp: { epochMs: m.book.sourceTs.getTime(), precision: "millisecond", raw: m.book.sourceTs.toISOString() }, receivedAtMs: m.book.receivedAt.getTime() },
      o.nowMs,
      { maxUnconfirmedMs: o.maxBookAgeMs ?? 15 * 60_000, maxFutureSkewMs: 5_000 },
    );
    bookUsable = !m.book.blocking && !hasBlockingIssue(quality) && freshness.status === "CONFIRMED";
    if (book.asks.length) {
      const e = walkBook(book, "BUY", { kind: "notional", usdc: p.executionNotionalUsdc }, fees.feesEnabled === null ? {} : { fees });
      if (!e.insufficientLiquidity) {
        vwap = e.vwap;
        allIn = e.allInPricePerShare;
      }
    }
  }

  const allInNum = allIn === null ? null : Number(allIn);
  const filter = evaluateFilter(p, {
    category: m.category,
    acceptingOrders: m.acceptingOrders,
    closed: m.closed,
    endDateMs: m.endDate?.getTime() ?? null,
    volumeUsdc: num(m.volumeUsdc),
    feesEnabled: fees.feesEnabled,
    splitClause: m.splitClause,
    executableNoPrice: allInNum,
    noSpread: spread === null ? null : Number(spread),
    bookUsable,
    hasForecast: false, // forecasting (Phase 3) is not built; never pretend otherwise
  }, o.nowMs);

  return {
    id: m.id, sourceMarketId: m.sourceMarketId, question: m.question, slug: m.slug, category: m.category, endDate: m.endDate,
    daysRemaining: filter.daysRemaining, volumeUsdc: num(m.volumeUsdc), liquidityUsdc: num(m.liquidityUsdc),
    bestBid, bestAsk, spread, vwap, allInNoPrice: allIn,
    breakEvenYes: allInNum !== null && allInNum > 0 && allInNum < 1 ? breakEvenYesProbability(allInNum) : null,
    freshness, filter, warnings,
  };
}

export interface SensitivityPoint {
  readonly q: number;
  readonly label: "break-even" | "market-implied" | "event occurs" | null;
}

/**
 * Hypothetical P(YES) grid centred on the break-even probability, so losses are shown as prominently as
 * gains (a grid of only small probabilities makes every No contract look attractive). Includes the
 * market-implied probability (1 - No midpoint, display only) and the certain-loss case.
 */
export function sensitivityGrid(allInNoPrice: number, noMidpoint: number | null): SensitivityPoint[] {
  const be = 1 - allInNoPrice;
  const pts = new Map<string, SensitivityPoint>();
  const add = (q: number, label: SensitivityPoint["label"]) => {
    const c = Math.min(1, Math.max(0, q));
    const k = c.toFixed(6);
    const prev = pts.get(k);
    if (!prev || (prev.label === null && label !== null)) pts.set(k, { q: c, label });
  };
  for (const f of [0.25, 0.5, 0.75]) add(be * f, null);
  add(be, "break-even");
  for (const f of [1.25, 1.5, 2]) add(be * f, null);
  if (noMidpoint !== null) add(1 - noMidpoint, "market-implied");
  add(1, "event occurs");
  return [...pts.values()].sort((x, y) => x.q - y.q);
}

/** Format helpers that never turn a missing value into a number. */
export const fmt = {
  price: (s: string | null, dp = 4) => (s === null ? "—" : new Decimal(s).toFixed(dp)),
  pct: (x: number | null, dp = 2) => (x === null ? "—" : `${(x * 100).toFixed(dp)}%`),
  usd: (x: number | null) => (x === null ? "—" : `$${Math.round(x).toLocaleString("en-US")}`),
  days: (x: number | null) => (x === null ? "—" : x.toFixed(0)),
  ago: (ms: number | null) => (ms === null ? "—" : ms < 60_000 ? `${Math.round(ms / 1000)} s` : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`),
};
