import Decimal from "decimal.js";

/**
 * Polymarket taker-fee model.
 *
 * Source: https://docs.polymarket.com/trading/fees.md (retrieved 2026-11-28):
 *   fee (USDC) = C * feeRate * p * (1 - p)
 * where C = shares traded and p = trade price. Makers pay no fee.
 *
 * Gamma exposes `feesEnabled` and `feeSchedule { rate, exponent, takerOnly, rebateRate }`.
 * The docs describe `exponent` only as "exponent applied to the price component".
 * ASSUMPTION (unverified, recorded in docs/DECISION_LOG): the price component is
 * p * (1 - p), so fee = C * rate * (p * (1 - p)) ^ exponent. All markets observed on
 * 2026-11-28 had exponent = 1, for which this matches the documented formula exactly.
 * Polymarket's own rounding of fee amounts is not documented; no rounding is applied here.
 *
 * Rebates (rebateRate, taker/maker rebate programmes) are NOT netted off: they
 * depend on account tier and are treated as separate, uncertain income.
 */
export interface FeeSchedule {
  readonly rate: number;
  readonly exponent: number;
  readonly takerOnly: boolean;
}

export interface MarketFeeConfig {
  /** null = unknown. Unknown fee configuration must block qualified signals. */
  readonly feesEnabled: boolean | null;
  readonly schedule: FeeSchedule | null;
}

export type FeeRole = "taker" | "maker";

/** Fee per share (USDC) at price p, as a Decimal. Throws if the fee configuration is unknown. */
export function feePerShare(price: Decimal.Value, config: MarketFeeConfig, role: FeeRole = "taker"): Decimal {
  const p = new Decimal(price);
  if (p.lte(0) || p.gte(1)) throw new RangeError(`price must be in (0, 1), got ${p.toString()}`);
  if (config.feesEnabled === null) throw new Error("Fee configuration unknown (feesEnabled = null)");
  if (!config.feesEnabled) return new Decimal(0);
  const s = config.schedule;
  if (!s) throw new Error("feesEnabled = true but no feeSchedule");
  if (!(s.rate >= 0) || !(s.exponent > 0)) throw new RangeError("Invalid fee schedule");
  if (role === "maker" && s.takerOnly) return new Decimal(0);
  if (role === "maker" && !s.takerOnly) {
    throw new Error("Maker fee model for takerOnly=false schedules is undocumented");
  }
  return new Decimal(s.rate).times(p.times(new Decimal(1).minus(p)).pow(s.exponent));
}

/** Total fee for `shares` at price p. */
export function feeForFill(shares: Decimal.Value, price: Decimal.Value, config: MarketFeeConfig, role: FeeRole = "taker"): Decimal {
  const c = new Decimal(shares);
  if (c.lt(0)) throw new RangeError("shares must be >= 0");
  return c.times(feePerShare(price, config, role));
}
