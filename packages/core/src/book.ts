import type { BookLevel } from "@tailedge/shared";
import { assessFreshness, parseSourceTimestamp } from "./timestamps.js";

export interface RawBookLevel {
  price: unknown;
  size: unknown;
}

export interface NormalizedBook {
  ok: true;
  tokenId: string;
  bids: BookLevel[];
  asks: BookLevel[];
  sourceTimestampMs: number;
  receivedAtMs: number;
  quality: "ok" | "empty";
  bestBid: number | null;
  bestAsk: number | null;
  midpoint: number | null;
  spread: number | null;
  hash: string | null;
  tickSize: number | null;
  minOrderSize: number | null;
}

export interface RejectedBook {
  ok: false;
  tokenId: string;
  reason:
    | "missing_token_id"
    | "missing_source_timestamp"
    | "invalid_source_timestamp"
    | "date_precision"
    | "invalid_level"
    | "duplicate_price"
    | "crossed_book"
    | "stale"
    | "source_in_future";
}

export type BookNormalization = NormalizedBook | RejectedBook;

const DECIMAL = /^(?:0|[1-9]\d*)(?:\.\d+)?$/;

/**
 * Normalize a CLOB book. Bids are sorted high to low and asks low to high,
 * regardless of wire order. Missing timestamps are rejected.
 */
export function normalizeBook(
  input: {
    tokenId: unknown;
    bids: readonly RawBookLevel[] | null | undefined;
    asks: readonly RawBookLevel[] | null | undefined;
    sourceTimestamp: unknown;
    receivedAtMs: number;
    hash?: unknown;
    tickSize?: unknown;
    minOrderSize?: unknown;
    maxAgeMs?: number;
  },
): BookNormalization {
  if (typeof input.tokenId !== "string" || input.tokenId.trim() === "") {
    return { ok: false, tokenId: "", reason: "missing_token_id" };
  }
  const tokenId = input.tokenId.trim();
  const parsedTime = parseSourceTimestamp(input.sourceTimestamp);
  if (!parsedTime.ok) {
    return {
      ok: false,
      tokenId,
      reason: parsedTime.reason === "missing_source_timestamp" ? "missing_source_timestamp" : "invalid_source_timestamp",
    };
  }
  if (parsedTime.precision !== "instant") return { ok: false, tokenId, reason: "date_precision" };
  const freshness = assessFreshness(parsedTime, input.receivedAtMs, input.maxAgeMs ?? Number.POSITIVE_INFINITY);
  if (!freshness.fresh && freshness.reason === "source_in_future") {
    return { ok: false, tokenId, reason: "source_in_future" };
  }
  if (!freshness.fresh && freshness.reason === "stale") return { ok: false, tokenId, reason: "stale" };

  const bids = normalizeSide(input.bids);
  if (!bids.ok) return { ok: false, tokenId, reason: bids.reason };
  const asks = normalizeSide(input.asks);
  if (!asks.ok) return { ok: false, tokenId, reason: asks.reason };
  const sortedBids = [...bids.levels].sort((a, b) => b.price - a.price);
  const sortedAsks = [...asks.levels].sort((a, b) => a.price - b.price);
  const bestBid = sortedBids[0]?.price ?? null;
  const bestAsk = sortedAsks[0]?.price ?? null;
  if (bestBid !== null && bestAsk !== null && bestBid >= bestAsk) {
    return { ok: false, tokenId, reason: "crossed_book" };
  }
  const midpoint = bestBid !== null && bestAsk !== null ? (bestBid + bestAsk) / 2 : null;
  const spread = bestBid !== null && bestAsk !== null ? bestAsk - bestBid : null;
  const tickSize = parseOptionalUnit(input.tickSize);
  const minOrderSize = parseOptionalUnit(input.minOrderSize);
  return {
    ok: true,
    tokenId,
    bids: sortedBids,
    asks: sortedAsks,
    sourceTimestampMs: parsedTime.epochMs,
    receivedAtMs: input.receivedAtMs,
    quality: sortedBids.length === 0 && sortedAsks.length === 0 ? "empty" : "ok",
    bestBid,
    bestAsk,
    midpoint,
    spread,
    hash: typeof input.hash === "string" && input.hash.trim() !== "" ? input.hash : null,
    tickSize,
    minOrderSize,
  };
}

function normalizeSide(
  levels: readonly RawBookLevel[] | null | undefined,
): { ok: true; levels: BookLevel[] } | { ok: false; reason: "invalid_level" | "duplicate_price" } {
  if (levels === null || levels === undefined) return { ok: true, levels: [] };
  const seen = new Set<string>();
  const parsed: BookLevel[] = [];
  for (const level of levels) {
    const price = parseUnit(level.price);
    const size = parseUnit(level.size);
    if (price === null || size === null || price <= 0 || price >= 1 || size <= 0) {
      return { ok: false, reason: "invalid_level" };
    }
    const key = price.toString();
    if (seen.has(key)) return { ok: false, reason: "duplicate_price" };
    seen.add(key);
    parsed.push({ price, size });
  }
  return { ok: true, levels: parsed };
}

function parseUnit(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string" && DECIMAL.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseOptionalUnit(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  return parseUnit(value);
}

/** Prefer a valid book. A rejected socket book does not outrank a valid REST book. */
export function chooseExecutableBook(
  websocketBook: BookNormalization | null,
  restBook: BookNormalization | null,
): NormalizedBook | null {
  const valid = [websocketBook, restBook].filter((book): book is NormalizedBook => book !== null && book.ok);
  valid.sort((left, right) => right.sourceTimestampMs - left.sourceTimestampMs);
  return valid[0] ?? null;
}
