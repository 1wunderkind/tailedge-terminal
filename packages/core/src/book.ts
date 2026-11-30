import Decimal from "decimal.js";
import { issue, ReasonCode, type Issue } from "@tailedge/shared";

/**
 * Provider-independent order-book representation.
 * Prices and sizes are kept as decimal strings (exact, as received).
 * Invariant after normalisation: bids sorted DESCENDING by price (best first),
 * asks sorted ASCENDING by price (best first).
 */
export interface BookLevel {
  readonly price: string;
  readonly size: string;
}

export interface OrderBook {
  readonly assetId: string;
  readonly bids: readonly BookLevel[];
  readonly asks: readonly BookLevel[];
  /** Tick size reported alongside the book, if any. */
  readonly tickSize: string | null;
}

export interface TopOfBook {
  readonly bestBid: string | null;
  readonly bestAsk: string | null;
  /** Midpoint is for display only; it is never an executable price. */
  readonly midpoint: string | null;
  readonly spread: string | null;
}

/** Sort levels into best-first order regardless of provider ordering. */
export function sortLevels(levels: readonly BookLevel[], side: "bids" | "asks"): BookLevel[] {
  // Non-numeric prices are kept (never dropped) and placed last, where assessBook flags them.
  const copy = [...levels];
  copy.sort((x, y) => {
    const vx = isValidDecimal(x.price);
    const vy = isValidDecimal(y.price);
    if (!vx || !vy) return vx === vy ? 0 : vx ? -1 : 1;
    const c = new Decimal(x.price).comparedTo(new Decimal(y.price));
    return side === "bids" ? -c : c;
  });
  return copy;
}

export function topOfBook(book: OrderBook): TopOfBook {
  const bid = book.bids[0]?.price ?? null;
  const ask = book.asks[0]?.price ?? null;
  if (bid === null || ask === null) return { bestBid: bid, bestAsk: ask, midpoint: null, spread: null };
  const b = new Decimal(bid);
  const a = new Decimal(ask);
  return { bestBid: bid, bestAsk: ask, midpoint: b.plus(a).div(2).toString(), spread: a.minus(b).toString() };
}

function isValidDecimal(s: string): boolean {
  try {
    const d = new Decimal(s);
    return d.isFinite();
  } catch {
    return false;
  }
}

/** Data-quality checks on a normalised (best-first) book. */
export function assessBook(book: OrderBook): Issue[] {
  const issues: Issue[] = [];
  if (book.bids.length === 0 && book.asks.length === 0) {
    issues.push(issue(ReasonCode.BOOK_EMPTY, "Order book has no levels"));
    return issues;
  }
  if (book.bids.length === 0) issues.push(issue(ReasonCode.BOOK_SIDE_EMPTY, "No bids", "warning", { side: "bids" }));
  if (book.asks.length === 0) issues.push(issue(ReasonCode.BOOK_SIDE_EMPTY, "No asks", "warning", { side: "asks" }));

  const tick = book.tickSize !== null && isValidDecimal(book.tickSize) ? new Decimal(book.tickSize) : null;
  for (const side of ["bids", "asks"] as const) {
    const seen = new Set<string>();
    let prev: Decimal | null = null;
    for (const lvl of book[side]) {
      if (!isValidDecimal(lvl.price) || !isValidDecimal(lvl.size)) {
        issues.push(issue(ReasonCode.BOOK_LEVEL_INVALID, "Non-numeric level", "error", { side, ...lvl }));
        continue;
      }
      const p = new Decimal(lvl.price);
      const s = new Decimal(lvl.size);
      if (p.lte(0) || p.gte(1) || s.lte(0)) {
        issues.push(issue(ReasonCode.BOOK_LEVEL_INVALID, "Price outside (0,1) or non-positive size", "error", { side, ...lvl }));
      }
      const key = p.toString();
      if (seen.has(key)) issues.push(issue(ReasonCode.BOOK_DUPLICATE_PRICE_LEVEL, "Duplicate price level", "error", { side, price: key }));
      seen.add(key);
      if (prev !== null && (side === "bids" ? p.gt(prev) : p.lt(prev))) {
        issues.push(issue(ReasonCode.BOOK_LEVEL_INVALID, "Levels not in best-first order", "error", { side }));
      }
      prev = p;
      if (tick !== null && tick.gt(0) && !p.mod(tick).isZero()) {
        issues.push(issue(ReasonCode.BOOK_OFF_TICK, "Price not a multiple of tick size", "warning", { side, price: key, tick: tick.toString() }));
      }
    }
  }
  const bestBid = book.bids[0]?.price ?? null;
  const bestAsk = book.asks[0]?.price ?? null;
  if (bestBid !== null && bestAsk !== null && isValidDecimal(bestBid) && isValidDecimal(bestAsk)) {
    const c = new Decimal(bestBid).comparedTo(new Decimal(bestAsk));
    if (c > 0) issues.push(issue(ReasonCode.BOOK_CROSSED, "Best bid above best ask", "error", { bestBid, bestAsk }));
    else if (c === 0) issues.push(issue(ReasonCode.BOOK_LOCKED, "Best bid equals best ask", "warning", { bestBid, bestAsk }));
  }
  return issues;
}
