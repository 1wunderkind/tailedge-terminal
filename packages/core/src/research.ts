import type { BinaryMarket, IndependentForecast, ResearchFilterProfile } from "@tailedge/shared";
import { expectedReturnAfterCost, probabilityEdge, simpleAnnualizedExpectedReturn } from "./math.js";

export interface ScreenInput {
  market: Pick<BinaryMarket, "marketId" | "category" | "weatherOrCryptoTagged" | "volume" | "deadlineMs" | "resolutionRules" | "feeRate" | "feeRateStatus">;
  /** Executable No purchase price. Null when the book cannot support one. */
  executableNoPrice: number | null;
  spread: number | null;
  liquiditySufficient: boolean;
  bookFresh: boolean;
  asOfMs: number;
  forecast: IndependentForecast | null;
  profile: ResearchFilterProfile;
}

export interface ScreenResult {
  marketId: string;
  priceCandidate: boolean;
  verifiedOpportunity: boolean;
  reasons: string[];
}

/**
 * Price filters can mark a candidate. A verified opportunity also needs an
 * independent forecast, fresh executable prices, known costs, and positive conservative edge.
 */
export function screenMarket(input: ScreenInput): ScreenResult {
  const reasons: string[] = [];
  const { market, profile } = input;
  if (market.weatherOrCryptoTagged || market.category === "weather" || market.category === "crypto") {
    reasons.push("excluded_category");
  }
  if (input.executableNoPrice === null) reasons.push("missing_executable_price");
  else if (input.executableNoPrice < profile.minNoPrice || input.executableNoPrice > profile.maxNoPrice) {
    reasons.push("price_outside_profile");
  }
  if (input.spread === null) reasons.push("missing_spread");
  else if (input.spread > profile.maxSpread) reasons.push("spread_above_profile");
  if (market.volume === null) reasons.push("missing_volume");
  else if (market.volume < profile.minVolumeUsd) reasons.push("volume_below_profile");
  if (market.deadlineMs === null) reasons.push("missing_deadline");
  else {
    const days = (market.deadlineMs - input.asOfMs) / 86_400_000;
    if (!Number.isFinite(days)) reasons.push("missing_deadline");
    else if (days < profile.minDurationDays || days > profile.maxDurationDays) reasons.push("duration_outside_profile");
  }
  if (!input.bookFresh) reasons.push("stale_or_invalid_book");
  if (!input.liquiditySufficient) reasons.push("insufficient_liquidity");
  if (!market.resolutionRules) reasons.push("missing_resolution_rules");

  const priceBlocked = reasons.some((reason) =>
    [
      "excluded_category",
      "missing_executable_price",
      "price_outside_profile",
      "missing_spread",
      "spread_above_profile",
      "missing_volume",
      "volume_below_profile",
      "missing_deadline",
      "duration_outside_profile",
      "stale_or_invalid_book",
      "insufficient_liquidity",
    ].includes(reason),
  );

  if (!input.forecast) {
    reasons.push("missing_independent_forecast");
    return { marketId: market.marketId, priceCandidate: !priceBlocked, verifiedOpportunity: false, reasons };
  }
  if (input.forecast.evidenceIds.length === 0) reasons.push("missing_forecast_evidence");
  if (!Number.isFinite(input.forecast.forecastTimestampMs)) reasons.push("missing_forecast_timestamp");
  if (market.feeRateStatus !== "known" || market.feeRate === null) reasons.push("uncertain_fee");

  if (input.executableNoPrice !== null && market.feeRateStatus === "known" && market.feeRate !== null && market.deadlineMs !== null) {
    const allIn = allInCost(input.executableNoPrice, market.feeRate);
    const edge = probabilityEdge(input.executableNoPrice, input.forecast.upper);
    const expected = allIn === null ? { ok: false as const, reason: "invalid_all_in_cost" } : expectedReturnAfterCost(allIn, input.forecast.upper);
    const days = (market.deadlineMs - input.asOfMs) / 86_400_000;
    const annual = expected.ok ? simpleAnnualizedExpectedReturn(expected.value, days) : expected;
    if (!edge.ok || edge.value < profile.minProbabilityEdge) reasons.push("edge_below_profile");
    if (!expected.ok || expected.value <= 0) reasons.push("non_positive_conservative_ev");
    if (!annual.ok || annual.value < profile.minAnnualizedExpectedReturn) reasons.push("annualized_return_below_profile");
  }

  const verifiedOpportunity = reasons.length === 0;
  return { marketId: market.marketId, priceCandidate: !priceBlocked, verifiedOpportunity, reasons };
}

/**
 * All-in cost adds the taker fee curve at the executable price for one share.
 * Slippage already inside the executable price is not added again.
 */
export function allInCost(executablePrice: number, feeRate: number): number | null {
  if (!Number.isFinite(executablePrice) || executablePrice <= 0 || executablePrice >= 1) return null;
  if (!Number.isFinite(feeRate) || feeRate < 0) return null;
  const feePerShare = feeRate * executablePrice * (1 - executablePrice);
  const cost = executablePrice + feePerShare;
  if (cost <= 0 || cost >= 1) return null;
  return cost;
}

export interface QualifiedSignalInput {
  bookValid: boolean;
  bookFresh: boolean;
  resolutionRulesKnown: boolean;
  forecastEvidencePresent: boolean;
  conservativeExpectedReturn: number | null;
  liquiditySufficient: boolean;
  concentrationOk: boolean;
  feeKnown: boolean;
}

/** Hard gates override any numerical score. Missing values fail closed. */
export function qualifiedSignal(input: QualifiedSignalInput): { qualified: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!input.bookValid) reasons.push("invalid_book");
  if (!input.bookFresh) reasons.push("stale_book");
  if (!input.resolutionRulesKnown) reasons.push("unknown_resolution");
  if (!input.forecastEvidencePresent) reasons.push("missing_forecast_evidence");
  if (!input.feeKnown) reasons.push("uncertain_fee");
  if (input.conservativeExpectedReturn === null) reasons.push("missing_expected_return");
  else if (input.conservativeExpectedReturn <= 0) reasons.push("negative_conservative_ev");
  if (!input.liquiditySufficient) reasons.push("insufficient_liquidity");
  if (!input.concentrationOk) reasons.push("concentration_violation");
  return { qualified: reasons.length === 0, reasons };
}
