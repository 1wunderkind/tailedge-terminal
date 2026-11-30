/**
 * Binary No-contract research mathematics.
 *
 * Notation (docs/QUANTITATIVE_METHODOLOGY.md, mandate section 13):
 *   c = executable No purchase price per share (VWAP, excluding fees)
 *   q = independently estimated probability that the event resolves YES
 *   a = all-in acquisition cost per share (c plus fees and other acquisition costs)
 *   T = expected capital lock-up in days
 *
 * A standard binary No share pays 1 USD if the market resolves NO and 0 if YES.
 * These are deterministic, I/O-free functions shared by replay, live analysis,
 * paper trading and tests. They do NOT account for exit costs, settlement delay
 * beyond T, opportunity cost of capital, or rewards; those are separate inputs.
 *
 * Do not double-count slippage: `c` should already be a VWAP from walkBook(),
 * so `a` must add only costs not already in the VWAP (fees, gas, etc.).
 */

function assertProbability(name: string, x: number): void {
  if (!Number.isFinite(x) || x < 0 || x > 1) throw new RangeError(`${name} must be a probability in [0, 1], got ${x}`);
}
function assertOpenUnit(name: string, x: number): void {
  if (!Number.isFinite(x) || x <= 0 || x >= 1) throw new RangeError(`${name} must be in (0, 1), got ${x}`);
}
function assertPositive(name: string, x: number): void {
  if (!Number.isFinite(x) || x <= 0) throw new RangeError(`${name} must be > 0, got ${x}`);
}

/** Gross return on capital if NO wins, before costs: (1 - c) / c. */
export function grossReturnIfNoWins(c: number): number {
  assertOpenUnit("c", c);
  return (1 - c) / c;
}

/** Return if YES wins: the full stake is lost. */
export const RETURN_IF_YES_WINS = -1;

/** Gross expected return before costs: (1 - q) / c - 1. */
export function grossExpectedReturn(q: number, c: number): number {
  assertProbability("q", q);
  assertOpenUnit("c", c);
  return (1 - q) / c - 1;
}

/** Expected return after acquisition costs: (1 - q) / a - 1. `a` may exceed 1 (a guaranteed loss). */
export function expectedReturn(q: number, a: number): number {
  assertProbability("q", q);
  assertPositive("a", a);
  return (1 - q) / a - 1;
}

/**
 * Expected return when a 50/50 ("unknown") UMA resolution is possible.
 * Each share then redeems for 0.5. qYes + qSplit must not exceed 1.
 */
export function expectedReturnWithSplit(qYes: number, qSplit: number, a: number): number {
  assertProbability("qYes", qYes);
  assertProbability("qSplit", qSplit);
  if (qYes + qSplit > 1 + 1e-12) throw new RangeError("qYes + qSplit must be <= 1");
  assertPositive("a", a);
  const qNo = Math.max(0, 1 - qYes - qSplit);
  return (qNo * 1 + qSplit * 0.5) / a - 1;
}

/** Probability edge before costs: 1 - c - q (market-implied P(YES) = 1 - c). */
export function probabilityEdge(c: number, q: number): number {
  assertOpenUnit("c", c);
  assertProbability("q", q);
  return 1 - c - q;
}

/** Maximum YES probability at which the position breaks even after acquisition costs: 1 - a. */
export function breakEvenYesProbability(a: number): number {
  assertOpenUnit("a", a);
  return 1 - a;
}

/**
 * SIMPLE (non-compounded) annualisation: expectedReturn * 365 / T.
 * This is a scaling convention, not a repeatable annual yield and not
 * an account-level return. Always label it as "simple annualised" in UI.
 */
export function simpleAnnualizedReturn(expectedReturnValue: number, lockupDays: number): number {
  if (!Number.isFinite(expectedReturnValue)) throw new RangeError("expectedReturn must be finite");
  assertPositive("lockupDays", lockupDays);
  return (expectedReturnValue * 365) / lockupDays;
}

/**
 * Full-Kelly fraction of bankroll for buying a No share at all-in cost a,
 * with P(YES) = q:  f* = (1 - q - a) / (1 - a).
 * Derivation: net odds b = (1 - a) / a, win probability p = 1 - q,
 * f* = (b p - (1 - p)) / b.
 * Returns a raw (possibly negative) value; a negative value means "no bet".
 * Research use only: Kelly is highly sensitive to errors in q.
 */
export function fullKellyFractionNo(q: number, a: number): number {
  assertProbability("q", q);
  assertOpenUnit("a", a);
  return (1 - q - a) / (1 - a);
}

/** Fractional Kelly, floored at zero (never a negative allocation). */
export function fractionalKellyNo(q: number, a: number, fraction: number): number {
  if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) throw new RangeError("fraction must be in [0, 1]");
  return Math.max(0, fullKellyFractionNo(q, a)) * fraction;
}

export interface SensitivityPoint {
  readonly q: number;
  readonly expectedReturn: number;
  readonly simpleAnnualizedReturn: number | null;
}

/** Expected-return profile across a grid of plausible YES probabilities (for uncertainty display). */
export function expectedReturnSensitivity(a: number, qs: readonly number[], lockupDays?: number): SensitivityPoint[] {
  return qs.map((q) => {
    const er = expectedReturn(q, a);
    return { q, expectedReturn: er, simpleAnnualizedReturn: lockupDays === undefined ? null : simpleAnnualizedReturn(er, lockupDays) };
  });
}

/** Evenly spaced probability grid, inclusive of both ends. */
export function probabilityGrid(lo: number, hi: number, steps: number): number[] {
  assertProbability("lo", lo);
  assertProbability("hi", hi);
  if (hi < lo) throw new RangeError("hi must be >= lo");
  if (!Number.isInteger(steps) || steps < 1) throw new RangeError("steps must be a positive integer");
  return Array.from({ length: steps + 1 }, (_, i) => lo + ((hi - lo) * i) / steps);
}
