import { issue, ReasonCode, type Issue } from "@tailedge/shared";

/**
 * Deterministic research filter (mandate section 12). Pure and I/O-free: the same function is used by
 * the candidate book job, the scanner and backtests.
 *
 * Separation of concerns (mandate): price/structure filtering here; probability-based qualification
 * (edge, expected return) needs an independent forecast and is reported separately. Without a forecast a
 * market can at most be a "candidate", never a verified positive-EV opportunity.
 *
 * The thresholds are UNVALIDATED research assumptions, versioned by name@version.
 */
export interface FilterProfile {
  readonly name: string;
  readonly version: number;
  readonly minNoPrice: number;
  readonly maxNoPrice: number;
  readonly minDaysRemaining: number;
  readonly maxDaysRemaining: number;
  readonly minVolumeUsdc: number;
  /** Maximum No-book spread, in probability points (0.02 = 2 pp). */
  readonly maxSpread: number;
  readonly excludedCategories: readonly string[];
  /** Notional used for the executable No price. */
  readonly executionNotionalUsdc: number;
}

export const DEFAULT_PROFILE: FilterProfile = {
  name: "default",
  version: 1,
  minNoPrice: 0.75,
  maxNoPrice: 0.99,
  minDaysRemaining: 7,
  maxDaysRemaining: 365,
  minVolumeUsdc: 10_000,
  maxSpread: 0.02,
  excludedCategories: ["sports", "crypto", "weather"],
  executionNotionalUsdc: 100,
};

export interface FilterInput {
  readonly category: string | null;
  readonly acceptingOrders: boolean | null;
  readonly closed: boolean | null;
  readonly endDateMs: number | null;
  readonly volumeUsdc: number | null;
  readonly feesEnabled: boolean | null;
  readonly splitClause: boolean | null;
  /** Executable all-in No price for the profile's notional, from the order book; null when unavailable. */
  readonly executableNoPrice: number | null;
  /** No-book spread (best ask - best bid); null when either side is empty or no book exists. */
  readonly noSpread: number | null;
  /** True when a book exists and passed blocking quality checks and freshness. */
  readonly bookUsable: boolean;
  readonly hasForecast: boolean;
}

export type CandidateStatus = "rejected" | "candidate_unverified" | "candidate";

export interface FilterResult {
  readonly status: CandidateStatus;
  readonly daysRemaining: number | null;
  /** Hard failures; any of these makes the market fail the profile. */
  readonly failures: readonly Issue[];
  /** Non-fatal flags shown alongside (e.g. no forecast yet). */
  readonly notes: readonly Issue[];
}

export function evaluateFilter(p: FilterProfile, m: FilterInput, nowMs: number): FilterResult {
  const failures: Issue[] = [];
  const notes: Issue[] = [];
  const days = m.endDateMs === null ? null : (m.endDateMs - nowMs) / 86_400_000;

  if (m.category !== null && p.excludedCategories.includes(m.category)) failures.push(issue(ReasonCode.FILTER_CATEGORY_EXCLUDED, `Category ${m.category} excluded by profile`));
  if (m.closed === true || m.acceptingOrders !== true) failures.push(issue(ReasonCode.FILTER_NOT_TRADING, "Market closed or not accepting orders"));
  if (days === null || days < p.minDaysRemaining || days > p.maxDaysRemaining) {
    failures.push(issue(ReasonCode.FILTER_DURATION_OUT_OF_RANGE, days === null ? "End date unknown" : `${days.toFixed(1)} days remaining`, "error", { days }));
  }
  if (m.volumeUsdc === null || m.volumeUsdc < p.minVolumeUsdc) failures.push(issue(ReasonCode.FILTER_VOLUME_BELOW_MIN, "Volume below profile minimum or unknown", "error", { volume: m.volumeUsdc }));
  if (m.feesEnabled === null) failures.push(issue(ReasonCode.FILTER_FEES_UNKNOWN, "Fee configuration unknown"));
  if (!m.bookUsable) {
    failures.push(issue(ReasonCode.FILTER_NO_BOOK, "No usable, confirmed order book for the No token"));
  } else if (m.executableNoPrice === null) {
    // A usable book without an all-in price: either fees are unknown (already reported above) or the
    // visible depth cannot fill the profile's notional.
    if (m.feesEnabled !== null) failures.push(issue(ReasonCode.INSUFFICIENT_LIQUIDITY, "Visible depth cannot fill the profile notional"));
  } else {
    if (m.executableNoPrice < p.minNoPrice || m.executableNoPrice > p.maxNoPrice) {
      failures.push(issue(ReasonCode.FILTER_NO_PRICE_OUT_OF_RANGE, `Executable No price ${m.executableNoPrice.toFixed(4)} outside range`, "error", { price: m.executableNoPrice }));
    }
    if (m.noSpread === null || m.noSpread > p.maxSpread + 1e-12) failures.push(issue(ReasonCode.FILTER_SPREAD_TOO_WIDE, "No-book spread too wide or undefined", "error", { spread: m.noSpread }));
  }
  if (m.splitClause === true) failures.push(issue(ReasonCode.FILTER_RULES_REVIEW_REQUIRED, "Rules contain a 50/50 clause; review required"));
  if (!m.hasForecast) notes.push(issue(ReasonCode.FILTER_NO_FORECAST, "No independent forecast; not a verified opportunity", "warning"));

  const status: CandidateStatus = failures.length ? "rejected" : m.hasForecast ? "candidate" : "candidate_unverified";
  return { status, daysRemaining: days, failures, notes };
}
