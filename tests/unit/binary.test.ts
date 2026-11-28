import { describe, expect, it } from "vitest";
import {
  breakEvenYesProbability,
  expectedReturn,
  expectedReturnSensitivity,
  expectedReturnWithSplit,
  fractionalKellyNo,
  fullKellyFractionNo,
  grossExpectedReturn,
  grossReturnIfNoWins,
  probabilityEdge,
  probabilityGrid,
  simpleAnnualizedReturn,
} from "@tailedge/core";

// Worked example (hand-computed, independent of the implementation):
// c = 0.90, q = 0.05, a = 0.90 (fee-free geopolitics market), T = 180 days.
//   gross if No wins  = 0.10 / 0.90           = 0.111111...
//   expected return   = 0.95 / 0.90 - 1       = 0.055555...
//   edge              = 1 - 0.90 - 0.05       = 0.05
//   break-even P(YES) = 1 - 0.90              = 0.10
//   simple annualised = 0.055555 * 365 / 180  = 0.112654...
//   full Kelly        = (1 - 0.05 - 0.90)/0.1 = 0.5
describe("binary No-contract mathematics", () => {
  it("matches the hand-computed worked example", () => {
    expect(grossReturnIfNoWins(0.9)).toBeCloseTo(0.1111111111, 10);
    expect(grossExpectedReturn(0.05, 0.9)).toBeCloseTo(0.0555555556, 10);
    expect(expectedReturn(0.05, 0.9)).toBeCloseTo(0.0555555556, 10);
    expect(probabilityEdge(0.9, 0.05)).toBeCloseTo(0.05, 12);
    expect(breakEvenYesProbability(0.9)).toBeCloseTo(0.1, 12);
    expect(simpleAnnualizedReturn(expectedReturn(0.05, 0.9), 180)).toBeCloseTo(0.1126543210, 9);
    expect(fullKellyFractionNo(0.05, 0.9)).toBeCloseTo(0.5, 12);
    expect(fractionalKellyNo(0.05, 0.9, 0.25)).toBeCloseTo(0.125, 12);
  });

  it("expected return is exactly zero at the break-even probability", () => {
    for (const a of [0.75, 0.9, 0.95, 0.99]) {
      expect(expectedReturn(breakEvenYesProbability(a), a)).toBeCloseTo(0, 12);
      expect(fullKellyFractionNo(1 - a, a)).toBeCloseTo(0, 12);
    }
  });

  it("costs reduce expected return relative to gross", () => {
    const c = 0.92;
    const a = c + 0.92 * 0.08 * 0.05; // taker fee at rate 0.05
    expect(expectedReturn(0.03, a)).toBeLessThan(grossExpectedReturn(0.03, c));
  });

  it("negative edge produces a negative Kelly fraction that fractional Kelly floors at zero", () => {
    expect(fullKellyFractionNo(0.2, 0.9)).toBeLessThan(0);
    expect(fractionalKellyNo(0.2, 0.9, 0.5)).toBe(0);
  });

  it("a 50/50 resolution redeems at 0.5 per share", () => {
    // qYes = 0, qSplit = 1, a = 0.9 -> 0.5/0.9 - 1
    expect(expectedReturnWithSplit(0, 1, 0.9)).toBeCloseTo(0.5 / 0.9 - 1, 12);
    // With qSplit = 0 it reduces to the standard formula
    expect(expectedReturnWithSplit(0.05, 0, 0.9)).toBeCloseTo(expectedReturn(0.05, 0.9), 12);
    expect(() => expectedReturnWithSplit(0.6, 0.6, 0.9)).toThrow(RangeError);
  });

  it("sensitivity profile is monotonically decreasing in q", () => {
    const pts = expectedReturnSensitivity(0.9, probabilityGrid(0, 0.2, 20), 90);
    for (let i = 1; i < pts.length; i++) expect(pts[i]!.expectedReturn).toBeLessThan(pts[i - 1]!.expectedReturn);
    expect(pts[0]!.simpleAnnualizedReturn).toBeCloseTo((1 / 0.9 - 1) * 365 / 90, 10);
    expect(pts).toHaveLength(21);
  });

  it("rejects invalid inputs instead of silently computing", () => {
    expect(() => grossReturnIfNoWins(0)).toThrow(RangeError);
    expect(() => grossReturnIfNoWins(1)).toThrow(RangeError);
    expect(() => expectedReturn(-0.1, 0.9)).toThrow(RangeError);
    expect(() => expectedReturn(0.1, 0)).toThrow(RangeError);
    expect(() => expectedReturn(Number.NaN, 0.9)).toThrow(RangeError);
    expect(() => simpleAnnualizedReturn(0.05, 0)).toThrow(RangeError);
    expect(() => fullKellyFractionNo(0.05, 1)).toThrow(RangeError);
  });

  it("allows a > 1 in expected return (a guaranteed loss) but not in break-even", () => {
    expect(expectedReturn(0, 1.01)).toBeLessThan(0);
    expect(() => breakEvenYesProbability(1.01)).toThrow(RangeError);
  });
});
