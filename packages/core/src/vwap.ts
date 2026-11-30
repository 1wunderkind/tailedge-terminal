import type { BookLevel } from "@tailedge/shared";
import { RESEARCH_NOTIONALS_USD } from "@tailedge/shared";

export interface VwapResult {
  side: "buy" | "sell";
  targetNotional: number;
  vwap: number | null;
  filledShares: number;
  filledNotional: number;
  availableShares: number;
  availableNotional: number;
  worstPrice: number | null;
  levelsConsumed: number;
  liquiditySufficient: boolean;
}

export type VwapOutcome =
  | { ok: true; result: VwapResult }
  | { ok: false; reason: "non_positive_notional" | "invalid_level" };

/**
 * Walk asks for a buy and bids for an exit until the dollar notional is filled.
 * Partial fills stay partial. An empty book does not become a zero price.
 */
export function vwapForNotional(
  levels: readonly BookLevel[],
  side: "buy" | "sell",
  targetNotional: number,
): VwapOutcome {
  if (!Number.isFinite(targetNotional) || targetNotional <= 0) return { ok: false, reason: "non_positive_notional" };
  const sorted = sortSide(levels, side);
  if (!sorted.ok) return sorted;
  let availableShares = 0;
  let availableNotional = 0;
  for (const level of sorted.levels) {
    availableShares += level.size;
    availableNotional += level.size * level.price;
  }
  let remaining = targetNotional;
  let shares = 0;
  let notional = 0;
  let worst: number | null = null;
  let consumed = 0;
  for (const level of sorted.levels) {
    if (remaining <= 1e-12) break;
    const levelNotional = level.size * level.price;
    const takeNotional = Math.min(remaining, levelNotional);
    shares += takeNotional / level.price;
    notional += takeNotional;
    remaining -= takeNotional;
    worst = level.price;
    consumed += 1;
  }
  return {
    ok: true,
    result: {
      side,
      targetNotional,
      vwap: shares > 0 ? notional / shares : null,
      filledShares: shares,
      filledNotional: notional,
      availableShares,
      availableNotional,
      worstPrice: worst,
      levelsConsumed: consumed,
      liquiditySufficient: remaining <= 1e-9,
    },
  };
}

export function vwapAtResearchNotionals(
  levels: readonly BookLevel[],
  side: "buy" | "sell",
  notionals: readonly number[] = RESEARCH_NOTIONALS_USD,
): VwapOutcome[] {
  return notionals.map((notional) => vwapForNotional(levels, side, notional));
}

function sortSide(
  levels: readonly BookLevel[],
  side: "buy" | "sell",
): { ok: true; levels: BookLevel[] } | { ok: false; reason: "invalid_level" } {
  const copy: BookLevel[] = [];
  for (const level of levels) {
    if (!Number.isFinite(level.price) || !Number.isFinite(level.size) || level.price <= 0 || level.price >= 1 || level.size <= 0) {
      return { ok: false, reason: "invalid_level" };
    }
    copy.push({ price: level.price, size: level.size });
  }
  copy.sort((a, b) => (side === "buy" ? a.price - b.price : b.price - a.price));
  return { ok: true, levels: copy };
}
