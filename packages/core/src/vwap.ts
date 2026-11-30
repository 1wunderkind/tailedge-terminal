import Decimal from "decimal.js";
import type { BookLevel, OrderBook } from "./book.ts";
import { feeForFill, type MarketFeeConfig } from "./fees.ts";

/**
 * Deterministic execution-aware pricing.
 *
 * A simulated BUY walks the asks (best/lowest first); a simulated SELL walks
 * the bids (best/highest first). Midpoint is never used as an entry price.
 * This assumes an immediate (taker) fill against the displayed book at the
 * snapshot instant; it does NOT model queue position, hidden liquidity,
 * latency or book changes during execution.
 */

export type Side = "BUY" | "SELL";

export type FillTarget =
  /** Spend (BUY) or receive (SELL) up to this USDC notional, excluding fees. */
  | { readonly kind: "notional"; readonly usdc: Decimal.Value }
  /** Buy or sell this many shares. */
  | { readonly kind: "shares"; readonly shares: Decimal.Value };

export interface LevelFill {
  readonly price: string;
  readonly shares: string;
  readonly notional: string;
  readonly fee: string;
}

export interface ExecutionEstimate {
  readonly side: Side;
  readonly target: { kind: FillTarget["kind"]; value: string };
  readonly filledShares: string;
  /** USDC notional at book prices, excluding fees. */
  readonly notional: string;
  /** Volume-weighted average execution price, excluding fees. null if nothing filled. */
  readonly vwap: string | null;
  readonly worstPrice: string | null;
  readonly levelsConsumed: number;
  readonly fees: string | null;
  /**
   * BUY: (notional + fees) / shares. SELL: (notional - fees) / shares.
   * null when fees are unknown or nothing filled.
   */
  readonly allInPricePerShare: string | null;
  /** True when the visible book could not satisfy the target. */
  readonly insufficientLiquidity: boolean;
  /** Unfilled remainder in the target's unit (USDC or shares). */
  readonly unfilled: string;
  /** Total visible depth on the walked side. */
  readonly availableShares: string;
  readonly availableNotional: string;
  readonly fills: readonly LevelFill[];
}

export interface WalkOptions {
  /** When provided, per-level taker fees are computed. When omitted, fees are reported as null (unknown). */
  readonly fees?: MarketFeeConfig;
  /**
   * Share precision used when converting a USDC notional into shares at a level.
   * Shares are rounded DOWN so a notional target is never exceeded. Default 6 dp.
   */
  readonly shareDecimals?: number;
}

function levelsFor(book: OrderBook, side: Side): readonly BookLevel[] {
  return side === "BUY" ? book.asks : book.bids;
}

export function walkBook(book: OrderBook, side: Side, target: FillTarget, opts: WalkOptions = {}): ExecutionEstimate {
  const shareDp = opts.shareDecimals ?? 6;
  const goal = new Decimal(target.kind === "notional" ? target.usdc : target.shares);
  if (!goal.isFinite() || goal.lte(0)) throw new RangeError("target must be > 0");

  const levels = levelsFor(book, side);
  let remaining = goal;
  let shares = new Decimal(0);
  let notional = new Decimal(0);
  let fees: Decimal | null = opts.fees ? new Decimal(0) : null;
  let worst: string | null = null;
  let consumed = 0;
  const fills: LevelFill[] = [];
  let availShares = new Decimal(0);
  let availNotional = new Decimal(0);

  for (const lvl of levels) {
    const price = new Decimal(lvl.price);
    const size = new Decimal(lvl.size);
    if (price.lte(0) || price.gte(1) || size.lte(0)) throw new RangeError(`Invalid level ${lvl.price}@${lvl.size}; run assessBook first`);
    availShares = availShares.plus(size);
    availNotional = availNotional.plus(size.times(price));
    if (remaining.lte(0)) continue;

    let take: Decimal;
    if (target.kind === "shares") {
      take = Decimal.min(size, remaining);
    } else {
      const affordable = remaining.div(price).toDecimalPlaces(shareDp, Decimal.ROUND_DOWN);
      take = Decimal.min(size, affordable);
    }
    // Remaining notional too small to buy one share-unit at this level.
    if (take.lte(0)) continue;
    const n = take.times(price);
    const f = opts.fees ? feeForFill(take, price, opts.fees) : null;
    shares = shares.plus(take);
    notional = notional.plus(n);
    if (fees !== null && f !== null) fees = fees.plus(f);
    remaining = remaining.minus(target.kind === "shares" ? take : n);
    worst = lvl.price;
    consumed += 1;
    fills.push({ price: lvl.price, shares: take.toString(), notional: n.toString(), fee: f === null ? "unknown" : f.toString() });
  }

  // A notional target is treated as satisfied when the residual is below one
  // share-unit at the last price (dust from share rounding), not as illiquidity.
  const dust = target.kind === "notional" && worst !== null ? new Decimal(worst).times(new Decimal(10).pow(-shareDp)) : new Decimal(0);
  const insufficient = remaining.gt(dust);
  const vwap = shares.gt(0) ? notional.div(shares) : null;
  let allIn: Decimal | null = null;
  if (shares.gt(0) && fees !== null) {
    allIn = (side === "BUY" ? notional.plus(fees) : notional.minus(fees)).div(shares);
  }

  return {
    side,
    target: { kind: target.kind, value: goal.toString() },
    filledShares: shares.toString(),
    notional: notional.toString(),
    vwap: vwap === null ? null : vwap.toString(),
    worstPrice: worst,
    levelsConsumed: consumed,
    fees: fees === null ? null : fees.toString(),
    allInPricePerShare: allIn === null ? null : allIn.toString(),
    insufficientLiquidity: insufficient,
    unfilled: Decimal.max(remaining, 0).toString(),
    availableShares: availShares.toString(),
    availableNotional: availNotional.toString(),
    fills,
  };
}

/** Standard research notionals from the mandate (section 14). */
export const RESEARCH_NOTIONALS_USDC = [25, 100, 500, 1000, 5000, 10000] as const;

export function executionLadder(book: OrderBook, side: Side, notionals: readonly number[] = RESEARCH_NOTIONALS_USDC, opts: WalkOptions = {}): ExecutionEstimate[] {
  return notionals.map((usdc) => walkBook(book, side, { kind: "notional", usdc }, opts));
}
