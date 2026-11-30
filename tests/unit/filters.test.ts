import { describe, expect, it } from "vitest";
import { DEFAULT_PROFILE, evaluateFilter, type FilterInput } from "@tailedge/core";

const NOW = Date.parse("2026-11-28T22:00:00Z");
const good: FilterInput = {
  category: "politics", acceptingOrders: true, closed: false, endDateMs: Date.parse("2027-01-01T04:59:00Z"),
  volumeUsdc: 17_570_245, feesEnabled: true, splitClause: false, executableNoPrice: 0.98713, noSpread: 0.001,
  bookUsable: true, hasForecast: false,
};
const codes = (i: Partial<FilterInput>) => evaluateFilter(DEFAULT_PROFILE, { ...good, ...i }, NOW).failures.map((f) => f.code);

describe("deterministic research filter (default@1)", () => {
  it("a passing market without a forecast is only an unverified candidate", () => {
    const r = evaluateFilter(DEFAULT_PROFILE, good, NOW);
    expect(r.status).toBe("candidate_unverified");
    expect(r.failures).toEqual([]);
    expect(r.notes.map((n) => n.code)).toEqual(["FILTER_NO_FORECAST"]);
    expect(r.daysRemaining).toBeCloseTo(33.29, 1);
    expect(evaluateFilter(DEFAULT_PROFILE, { ...good, hasForecast: true }, NOW).status).toBe("candidate");
  });

  it("rejects with one reason code per failed rule", () => {
    expect(codes({ executableNoPrice: 0.995 })).toEqual(["FILTER_NO_PRICE_OUT_OF_RANGE"]);
    expect(codes({ executableNoPrice: 0.7 })).toEqual(["FILTER_NO_PRICE_OUT_OF_RANGE"]);
    expect(codes({ noSpread: 0.021 })).toEqual(["FILTER_SPREAD_TOO_WIDE"]);
    expect(codes({ noSpread: 0.02 })).toEqual([]); // boundary inclusive
    expect(codes({ noSpread: null })).toEqual(["FILTER_SPREAD_TOO_WIDE"]);
    expect(codes({ endDateMs: NOW + 3 * 86_400_000 })).toEqual(["FILTER_DURATION_OUT_OF_RANGE"]);
    expect(codes({ endDateMs: NOW + 400 * 86_400_000 })).toEqual(["FILTER_DURATION_OUT_OF_RANGE"]);
    expect(codes({ endDateMs: null })).toEqual(["FILTER_DURATION_OUT_OF_RANGE"]);
    expect(codes({ volumeUsdc: 9_999 })).toEqual(["FILTER_VOLUME_BELOW_MIN"]);
    expect(codes({ volumeUsdc: null })).toEqual(["FILTER_VOLUME_BELOW_MIN"]);
    expect(codes({ category: "crypto" })).toEqual(["FILTER_CATEGORY_EXCLUDED"]);
    expect(codes({ acceptingOrders: null })).toEqual(["FILTER_NOT_TRADING"]);
    expect(codes({ feesEnabled: null })).toEqual(["FILTER_FEES_UNKNOWN"]);
    expect(codes({ splitClause: true })).toEqual(["FILTER_RULES_REVIEW_REQUIRED"]);
  });

  it("without a usable book, price and spread are not evaluated (no invented prices)", () => {
    expect(codes({ bookUsable: false })).toEqual(["FILTER_NO_BOOK"]);
    expect(codes({ bookUsable: false, executableNoPrice: 0.5 })).toEqual(["FILTER_NO_BOOK"]);
  });

  it("a usable book that cannot fill the notional is insufficient liquidity; unknown fees are reported once", () => {
    expect(codes({ executableNoPrice: null })).toEqual(["INSUFFICIENT_LIQUIDITY"]);
    expect(codes({ executableNoPrice: null, feesEnabled: null })).toEqual(["FILTER_FEES_UNKNOWN"]);
  });

  it("collects all failures at once", () => {
    expect(codes({ volumeUsdc: 1, splitClause: true, executableNoPrice: 0.5 }).sort()).toEqual(
      ["FILTER_NO_PRICE_OUT_OF_RANGE", "FILTER_RULES_REVIEW_REQUIRED", "FILTER_VOLUME_BELOW_MIN"],
    );
  });
});
