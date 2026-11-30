export type MathResult<T> = { ok: true; value: T } | { ok: false; reason: string };

function unitPrice(value: number, name: string): MathResult<number> {
  if (!Number.isFinite(value) || value <= 0 || value >= 1) return { ok: false, reason: `invalid_${name}` };
  return { ok: true, value };
}

function probability(value: number): MathResult<number> {
  if (!Number.isFinite(value) || value < 0 || value > 1) return { ok: false, reason: "invalid_probability" };
  return { ok: true, value };
}

/** Gross return if No wins: (1 - c) / c. */
export function grossReturnIfNoWins(entryPrice: number): MathResult<number> {
  const price = unitPrice(entryPrice, "entry_price");
  if (!price.ok) return price;
  return { ok: true, value: (1 - price.value) / price.value };
}

/** A Yes resolution loses the premium. The return on premium is -1, not a substituted zero. */
export function returnIfYesWins(): -1 {
  return -1;
}

/** Gross expected return: (1 - q) / c - 1. */
export function grossExpectedReturn(entryPrice: number, yesProbability: number): MathResult<number> {
  const price = unitPrice(entryPrice, "entry_price");
  if (!price.ok) return price;
  const q = probability(yesProbability);
  if (!q.ok) return q;
  return { ok: true, value: (1 - q.value) / price.value - 1 };
}

/** Expected return after all-in acquisition cost a: (1 - q) / a - 1. */
export function expectedReturnAfterCost(allInCost: number, yesProbability: number): MathResult<number> {
  const cost = unitPrice(allInCost, "all_in_cost");
  if (!cost.ok) return cost;
  const q = probability(yesProbability);
  if (!q.ok) return q;
  return { ok: true, value: (1 - q.value) / cost.value - 1 };
}

/** Probability edge before costs: 1 - c - q. */
export function probabilityEdge(entryPrice: number, yesProbability: number): MathResult<number> {
  const price = unitPrice(entryPrice, "entry_price");
  if (!price.ok) return price;
  const q = probability(yesProbability);
  if (!q.ok) return q;
  return { ok: true, value: 1 - price.value - q.value };
}

/** Break-even Yes probability after acquisition cost: 1 - a. */
export function breakEvenYesProbability(allInCost: number): MathResult<number> {
  const cost = unitPrice(allInCost, "all_in_cost");
  if (!cost.ok) return cost;
  return { ok: true, value: 1 - cost.value };
}

/**
 * Simple annualization: expected_return * 365 / T.
 * This is not an account-level annual return.
 */
export function simpleAnnualizedExpectedReturn(expectedReturn: number, lockupDays: number): MathResult<number> {
  if (!Number.isFinite(expectedReturn)) return { ok: false, reason: "invalid_expected_return" };
  if (!Number.isFinite(lockupDays) || lockupDays <= 0) return { ok: false, reason: "invalid_lockup" };
  return { ok: true, value: (expectedReturn * 365) / lockupDays };
}

/**
 * Full Kelly fraction for a binary No contract: (1 - q - a) / (1 - a).
 * Negative edge is clamped to zero. Invalid inputs are rejected rather than sized.
 */
export function fullKellyFraction(yesProbability: number, allInCost: number): MathResult<number> {
  const q = probability(yesProbability);
  if (!q.ok) return q;
  const cost = unitPrice(allInCost, "all_in_cost");
  if (!cost.ok) return cost;
  const fraction = (1 - q.value - cost.value) / (1 - cost.value);
  if (!Number.isFinite(fraction)) return { ok: false, reason: "invalid_kelly" };
  return { ok: true, value: Math.min(1, Math.max(0, fraction)) };
}

export function fractionalKelly(yesProbability: number, allInCost: number, fractionOfKelly: number): MathResult<number> {
  if (!Number.isFinite(fractionOfKelly) || fractionOfKelly < 0 || fractionOfKelly > 1) {
    return { ok: false, reason: "invalid_kelly_fraction" };
  }
  const full = fullKellyFraction(yesProbability, allInCost);
  if (!full.ok) return full;
  return { ok: true, value: full.value * fractionOfKelly };
}

export interface SensitivityRow {
  yesProbability: number;
  grossExpectedReturn: number;
  edge: number;
  kelly: number;
}

/** Expected return and edge across Yes probabilities. Invalid inputs produce no rows. */
export function probabilitySensitivity(entryPrice: number, step = 0.05): MathResult<SensitivityRow[]> {
  const price = unitPrice(entryPrice, "entry_price");
  if (!price.ok) return price;
  if (!Number.isFinite(step) || step <= 0 || step > 1) return { ok: false, reason: "invalid_step" };
  const rows: SensitivityRow[] = [];
  for (let q = 0; q <= 1 + 1e-9; q += step) {
    const yes = Math.min(1, Number(q.toFixed(10)));
    const expected = grossExpectedReturn(price.value, yes);
    const edge = probabilityEdge(price.value, yes);
    const kelly = fullKellyFraction(yes, price.value);
    if (!expected.ok || !edge.ok || !kelly.ok) return { ok: false, reason: "sensitivity_failed" };
    rows.push({ yesProbability: yes, grossExpectedReturn: expected.value, edge: edge.value, kelly: kelly.value });
  }
  return { ok: true, value: rows };
}

/**
 * Documented taker fee: C × feeRate × p × (1 - p), rounded to 5 decimal places.
 * Amounts that round below 0.00001 are zero. A missing rate is not a zero rate.
 */
export function takerFeeUsdc(shares: number, price: number, feeRate: number | null): MathResult<number> {
  if (feeRate === null) return { ok: false, reason: "missing_fee_rate" };
  if (!Number.isFinite(shares) || shares < 0) return { ok: false, reason: "invalid_shares" };
  if (!Number.isFinite(price) || price <= 0 || price >= 1) return { ok: false, reason: "invalid_price" };
  if (!Number.isFinite(feeRate) || feeRate < 0) return { ok: false, reason: "invalid_fee_rate" };
  const raw = shares * feeRate * price * (1 - price);
  const rounded = Math.round(raw * 100_000) / 100_000;
  return { ok: true, value: rounded };
}

export function makerFeeUsdc(): 0 {
  return 0;
}

/**
 * Gamma publishes a decimal feeSchedule.rate. CLOB publishes base_fee as basis points.
 * When both are present and disagree, the research fee stays unknown.
 */
export function resolveResearchFeeRate(input: {
  gammaRate: number | null;
  clobBaseFeeBps: number | null;
}): { status: "known"; feeRate: number; source: "gamma" | "clob_bps" } | { status: "missing" | "uncertain"; feeRate: null; reason: string } {
  const gamma = input.gammaRate;
  const bps = input.clobBaseFeeBps;
  const gammaOk = gamma !== null && Number.isFinite(gamma) && gamma >= 0 && gamma < 1;
  const bpsOk = bps !== null && Number.isFinite(bps) && bps >= 0;
  if (gamma !== null && !gammaOk) return { status: "uncertain", feeRate: null, reason: "invalid_gamma_fee_rate" };
  if (bps !== null && !bpsOk) return { status: "uncertain", feeRate: null, reason: "invalid_clob_base_fee" };
  if (gammaOk && gamma !== null && bpsOk && bps !== null) {
    const fromBps = bps / 10_000;
    if (Math.abs(fromBps - gamma) > 1e-8) {
      return { status: "uncertain", feeRate: null, reason: "gamma_rate_disagrees_with_clob_base_fee" };
    }
    return { status: "known", feeRate: gamma, source: "gamma" };
  }
  if (gammaOk && gamma !== null) return { status: "known", feeRate: gamma, source: "gamma" };
  if (bpsOk && bps !== null) return { status: "known", feeRate: bps / 10_000, source: "clob_bps" };
  return { status: "missing", feeRate: null, reason: "missing_fee_rate" };
}

export type SettlementOutcome = "no" | "yes" | "split_50";

export function binarySettlement(input: {
  shares: number;
  allInCostPerShare: number;
  outcome: SettlementOutcome | "invalid";
}): MathResult<{ payoutPerShare: number; pnlPerShare: number; pnl: number }> {
  if (!Number.isFinite(input.shares) || input.shares < 0) return { ok: false, reason: "invalid_shares" };
  if (!Number.isFinite(input.allInCostPerShare) || input.allInCostPerShare <= 0) {
    return { ok: false, reason: "invalid_all_in_cost" };
  }
  if (input.outcome === "invalid") return { ok: false, reason: "invalid_outcome" };
  const payoutPerShare = input.outcome === "no" ? 1 : input.outcome === "yes" ? 0 : 0.5;
  const pnlPerShare = payoutPerShare - input.allInCostPerShare;
  return { ok: true, value: { payoutPerShare, pnlPerShare, pnl: pnlPerShare * input.shares } };
}
