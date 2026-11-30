import { describe, expect, it } from "vitest";
import {
  assessFreshness,
  binarySettlement,
  breakEvenYesProbability,
  expectedReturnAfterCost,
  fractionalKelly,
  fullKellyFraction,
  grossExpectedReturn,
  grossReturnIfNoWins,
  makerFeeUsdc,
  parseSourceTimestamp,
  probabilityEdge,
  probabilitySensitivity,
  resolveResearchFeeRate,
  returnIfYesWins,
  simpleAnnualizedExpectedReturn,
  takerFeeUsdc,
} from "@tailedge/core";

describe("binary contract mathematics", () => {
  it("computes the section 14 identities", () => {
    const win = grossReturnIfNoWins(0.8);
    expect(win.ok).toBe(true);
    if (win.ok) expect(win.value).toBeCloseTo(0.25, 10);
    expect(returnIfYesWins()).toBe(-1);
    const expected = grossExpectedReturn(0.8, 0.1);
    expect(expected.ok).toBe(true);
    if (expected.ok) expect(expected.value).toBeCloseTo(0.125, 10);
    expect(expectedReturnAfterCost(0.81, 0.1).ok).toBe(true);
    const edge = probabilityEdge(0.8, 0.1);
    expect(edge.ok).toBe(true);
    if (edge.ok) expect(edge.value).toBeCloseTo(0.1, 10);
    const breakeven = breakEvenYesProbability(0.81);
    expect(breakeven.ok).toBe(true);
    if (breakeven.ok) expect(breakeven.value).toBeCloseTo(0.19, 10);
    const annual = simpleAnnualizedExpectedReturn(0.125, 100);
    expect(annual.ok).toBe(true);
    if (annual.ok) expect(annual.value).toBeCloseTo(0.45625, 10);
  });

  it("rejects missing or non-tradable inputs instead of returning zero", () => {
    expect(grossExpectedReturn(0, 0.1).ok).toBe(false);
    expect(grossExpectedReturn(1, 0.1).ok).toBe(false);
    expect(grossExpectedReturn(0.8, Number.NaN).ok).toBe(false);
    expect(simpleAnnualizedExpectedReturn(0.1, 0).ok).toBe(false);
    expect(simpleAnnualizedExpectedReturn(0.1, -5).ok).toBe(false);
  });

  it("varies expected return with the Yes probability", () => {
    const rows = probabilitySensitivity(0.8, 0.5);
    expect(rows.ok).toBe(true);
    if (!rows.ok) return;
    const low = rows.value.find((row) => row.yesProbability === 0);
    const high = rows.value.find((row) => row.yesProbability === 1);
    expect(low && high && low.grossExpectedReturn > high.grossExpectedReturn).toBe(true);
  });
});

describe("Kelly", () => {
  it("matches (1 - q - a) / (1 - a) and clamps a negative edge", () => {
    expect(fullKellyFraction(0.1, 0.8)).toEqual({ ok: true, value: 0.5 });
    expect(fullKellyFraction(0.9, 0.8)).toEqual({ ok: true, value: 0 });
    expect(fractionalKelly(0.1, 0.8, 0.25)).toEqual({ ok: true, value: 0.125 });
  });

  it("rejects costs outside the open unit interval", () => {
    expect(fullKellyFraction(0.1, 1).ok).toBe(false);
    expect(fullKellyFraction(0.1, 0).ok).toBe(false);
    expect(fullKellyFraction(1.2, 0.8).ok).toBe(false);
    expect(fractionalKelly(0.1, 0.8, 1.5).ok).toBe(false);
  });
});

describe("fees and settlement", () => {
  it("uses the documented taker curve and does not invent a missing rate", () => {
    expect(takerFeeUsdc(100, 0.5, 0.05)).toEqual({ ok: true, value: 1.25 });
    expect(takerFeeUsdc(100, 0.99, 0.05)).toEqual({ ok: true, value: 0.0495 });
    expect(takerFeeUsdc(0.001, 0.99, 0.01).ok && takerFeeUsdc(0.001, 0.99, 0.01)).toMatchObject({ ok: true, value: 0 });
    expect(takerFeeUsdc(100, 0.5, null)).toEqual({ ok: false, reason: "missing_fee_rate" });
    expect(makerFeeUsdc()).toBe(0);
  });

  it("keeps the fee unknown when Gamma and CLOB disagree", () => {
    expect(resolveResearchFeeRate({ gammaRate: 0.01, clobBaseFeeBps: 1000 }).status).toBe("uncertain");
    expect(resolveResearchFeeRate({ gammaRate: 0.01, clobBaseFeeBps: null })).toEqual({
      status: "known",
      feeRate: 0.01,
      source: "gamma",
    });
    expect(resolveResearchFeeRate({ gammaRate: null, clobBaseFeeBps: null }).status).toBe("missing");
  });

  it("settles standard and split outcomes and refuses an invalid outcome", () => {
    expect(binarySettlement({ shares: 2, allInCostPerShare: 0.8, outcome: "no" }).ok).toBe(true);
    const won = binarySettlement({ shares: 2, allInCostPerShare: 0.8, outcome: "no" });
    if (won.ok) expect(won.value.pnl).toBeCloseTo(0.4, 10);
    const lost = binarySettlement({ shares: 2, allInCostPerShare: 0.8, outcome: "yes" });
    if (lost.ok) expect(lost.value.pnl).toBeCloseTo(-1.6, 10);
    const split = binarySettlement({ shares: 2, allInCostPerShare: 0.8, outcome: "split_50" });
    if (split.ok) expect(split.value.payoutPerShare).toBe(0.5);
    expect(binarySettlement({ shares: 2, allInCostPerShare: 0.8, outcome: "invalid" })).toEqual({
      ok: false,
      reason: "invalid_outcome",
    });
  });
});

describe("source timestamps", () => {
  it("parses instants and preserves date-only precision", () => {
    expect(parseSourceTimestamp("1796042185132")).toEqual({ ok: true, epochMs: 1796042185132, precision: "instant" });
    expect(parseSourceTimestamp(1796042191)).toEqual({ ok: true, epochMs: 1796042191000, precision: "instant" });
    const gamma = parseSourceTimestamp("2020-11-02 16:31:01+00");
    expect(gamma.ok).toBe(true);
    if (gamma.ok) expect(gamma.epochMs).toBe(Date.parse("2020-11-02T16:31:01Z"));
    expect(parseSourceTimestamp("2027-01-01")).toMatchObject({ ok: true, precision: "date" });
  });

  it("does not replace a missing timestamp with the receipt clock or with zero", () => {
    const receivedAtMs = 1_796_042_191_000;
    for (const missing of [null, undefined, "", "  "]) {
      const parsed = parseSourceTimestamp(missing);
      expect(parsed).toEqual({ ok: false, reason: "missing_source_timestamp" });
      const freshness = assessFreshness(parsed, receivedAtMs, 15_000);
      expect(freshness.fresh).toBe(false);
      if (!freshness.fresh) {
        expect(freshness.ageMs).toBeNull();
        expect(freshness.reason).toBe("missing_source_timestamp");
      }
    }
    expect(parseSourceTimestamp(0)).toEqual({ ok: false, reason: "invalid_source_timestamp" });
    const stale = assessFreshness({ ok: true, epochMs: 1_000, precision: "instant" }, 20_000, 5_000);
    expect(stale).toMatchObject({ fresh: false, reason: "stale", ageMs: 19_000 });
    const future = assessFreshness({ ok: true, epochMs: 50_000, precision: "instant" }, 1_000, 5_000, 1_000);
    expect(future).toMatchObject({ fresh: false, reason: "source_in_future" });
  });
});
