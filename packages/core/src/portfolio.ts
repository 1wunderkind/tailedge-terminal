export interface PositionLot {
  sharesMicro: bigint;
  costMicro: bigint;
}

export interface LedgerEntry {
  idempotencyKey: string;
  cashDeltaMicro: bigint;
}

export interface LedgerState {
  initialCashMicro: bigint;
  cashMicro: bigint;
  realizedPnlMicro: bigint;
  positions: ReadonlyMap<string, PositionLot>;
  entries: readonly LedgerEntry[];
  appliedKeys: ReadonlySet<string>;
}

export type LedgerRejection = "duplicate" | "invalid_amount" | "insufficient_shares" | "missing_position";

export function createLedger(initialCashMicro: bigint): LedgerState {
  if (initialCashMicro < 0n) throw new Error("initial cash cannot be negative");
  return {
    initialCashMicro,
    cashMicro: initialCashMicro,
    realizedPnlMicro: 0n,
    positions: new Map(),
    entries: [],
    appliedKeys: new Set(),
  };
}

export type LedgerApplication =
  | { ok: true; duplicate: false; state: LedgerState }
  | { ok: true; duplicate: true; state: LedgerState }
  | { ok: false; reason: Exclude<LedgerRejection, "duplicate">; state: LedgerState };

const SCALE = 1_000_000n;

export function applyBuy(
  state: LedgerState,
  fill: { idempotencyKey: string; marketId: string; sharesMicro: bigint; costMicro: bigint; feeMicro: bigint },
): LedgerApplication {
  if (state.appliedKeys.has(fill.idempotencyKey)) return { ok: true, duplicate: true, state };
  if (fill.sharesMicro <= 0n || fill.costMicro <= 0n || fill.feeMicro < 0n) {
    return { ok: false, reason: "invalid_amount", state };
  }
  const spend = fill.costMicro + fill.feeMicro;
  if (spend > state.cashMicro) return { ok: false, reason: "invalid_amount", state };
  const positions = new Map(state.positions);
  const current = positions.get(fill.marketId) ?? { sharesMicro: 0n, costMicro: 0n };
  positions.set(fill.marketId, {
    sharesMicro: current.sharesMicro + fill.sharesMicro,
    costMicro: current.costMicro + spend,
  });
  return { ok: true, duplicate: false, state: commit(state, positions, -spend, 0n, fill.idempotencyKey) };
}

export function settlePosition(
  state: LedgerState,
  settlement: { idempotencyKey: string; marketId: string; payoutPerShareMicro: bigint },
): LedgerApplication {
  if (state.appliedKeys.has(settlement.idempotencyKey)) return { ok: true, duplicate: true, state };
  const position = state.positions.get(settlement.marketId);
  if (!position) return { ok: false, reason: "missing_position", state };
  if (settlement.payoutPerShareMicro < 0n || settlement.payoutPerShareMicro > SCALE) {
    return { ok: false, reason: "invalid_amount", state };
  }
  const payout = (position.sharesMicro * settlement.payoutPerShareMicro) / SCALE;
  const realized = payout - position.costMicro;
  const positions = new Map(state.positions);
  positions.delete(settlement.marketId);
  return {
    ok: true,
    duplicate: false,
    state: commit(state, positions, payout, realized, settlement.idempotencyKey),
  };
}

function commit(
  state: LedgerState,
  positions: Map<string, PositionLot>,
  cashDeltaMicro: bigint,
  realizedDeltaMicro: bigint,
  idempotencyKey: string,
): LedgerState {
  const appliedKeys = new Set(state.appliedKeys);
  appliedKeys.add(idempotencyKey);
  return {
    initialCashMicro: state.initialCashMicro,
    cashMicro: state.cashMicro + cashDeltaMicro,
    realizedPnlMicro: state.realizedPnlMicro + realizedDeltaMicro,
    positions,
    entries: [...state.entries, { idempotencyKey, cashDeltaMicro }],
    appliedKeys,
  };
}

export function reconcileLedger(state: LedgerState): { ok: true; cashMicro: bigint } | { ok: false; reason: "cash_mismatch"; expectedMicro: bigint; actualMicro: bigint } {
  let expected = state.initialCashMicro;
  for (const entry of state.entries) expected += entry.cashDeltaMicro;
  if (expected !== state.cashMicro) {
    return { ok: false, reason: "cash_mismatch", expectedMicro: expected, actualMicro: state.cashMicro };
  }
  return { ok: true, cashMicro: state.cashMicro };
}

export interface ConcentrationViolation {
  code: "position_limit" | "cluster_limit" | "cash_reserve";
  id: string;
  fraction: number;
  limit: number;
}

export function assessConcentration(input: {
  navMicro: bigint | null;
  cashMicro: bigint | null;
  positions: readonly { id: string; clusterId: string; valueMicro: bigint | null }[];
  maxPositionFraction: number;
  maxClusterFraction: number;
  minCashFraction: number;
}): { ok: true; violations: ConcentrationViolation[] } | { ok: false; reason: "missing_nav" | "missing_cash" | "missing_position_value" | "invalid_limit" } {
  if (input.navMicro === null) return { ok: false, reason: "missing_nav" };
  if (input.cashMicro === null) return { ok: false, reason: "missing_cash" };
  if (input.navMicro <= 0n) return { ok: false, reason: "invalid_limit" };
  for (const limit of [input.maxPositionFraction, input.maxClusterFraction, input.minCashFraction]) {
    if (!Number.isFinite(limit) || limit < 0 || limit > 1) return { ok: false, reason: "invalid_limit" };
  }
  const violations: ConcentrationViolation[] = [];
  const clusters = new Map<string, bigint>();
  for (const position of input.positions) {
    if (position.valueMicro === null) return { ok: false, reason: "missing_position_value" };
    const fraction = Number(position.valueMicro) / Number(input.navMicro);
    if (fraction > input.maxPositionFraction) {
      violations.push({ code: "position_limit", id: position.id, fraction, limit: input.maxPositionFraction });
    }
    clusters.set(position.clusterId, (clusters.get(position.clusterId) ?? 0n) + position.valueMicro);
  }
  for (const [clusterId, value] of clusters) {
    const fraction = Number(value) / Number(input.navMicro);
    if (fraction > input.maxClusterFraction) {
      violations.push({ code: "cluster_limit", id: clusterId, fraction, limit: input.maxClusterFraction });
    }
  }
  const cashFraction = Number(input.cashMicro) / Number(input.navMicro);
  if (cashFraction < input.minCashFraction) {
    violations.push({ code: "cash_reserve", id: "cash", fraction: cashFraction, limit: input.minCashFraction });
  }
  return { ok: true, violations };
}

export function checkImplication(
  causeProbability: number | null,
  effectProbability: number | null,
  tolerance = 1e-9,
): { ok: true; holds: boolean } | { ok: false; reason: "missing_probability" } {
  if (causeProbability === null || effectProbability === null) return { ok: false, reason: "missing_probability" };
  if (!Number.isFinite(causeProbability) || !Number.isFinite(effectProbability)) {
    return { ok: false, reason: "missing_probability" };
  }
  return { ok: true, holds: causeProbability <= effectProbability + tolerance };
}

export function checkMutuallyExclusive(
  probabilities: readonly (number | null)[],
  exhaustive: boolean,
  tolerance = 1e-9,
): { ok: true; holds: boolean; sum: number } | { ok: false; reason: "missing_probability" } {
  let sum = 0;
  for (const probability of probabilities) {
    if (probability === null || !Number.isFinite(probability)) return { ok: false, reason: "missing_probability" };
    sum += probability;
  }
  const withinUpper = sum <= 1 + tolerance;
  const exhaustiveOk = !exhaustive || Math.abs(sum - 1) <= tolerance;
  return { ok: true, holds: withinUpper && exhaustiveOk, sum };
}

export interface JobRecord {
  id: string;
  lockedBy: string | null;
  lockedUntilMs: number | null;
}

export function claimJob(
  job: JobRecord,
  workerId: string,
  nowMs: number,
  leaseMs: number,
): { ok: true; job: JobRecord } | { ok: false; reason: "locked" | "invalid_lease" } {
  if (!Number.isFinite(nowMs) || !Number.isFinite(leaseMs) || leaseMs <= 0) return { ok: false, reason: "invalid_lease" };
  if (job.lockedUntilMs !== null && job.lockedBy !== null && job.lockedBy !== workerId && job.lockedUntilMs > nowMs) {
    return { ok: false, reason: "locked" };
  }
  return { ok: true, job: { ...job, lockedBy: workerId, lockedUntilMs: nowMs + leaseMs } };
}

/** Exponential backoff with caller-supplied randomness. The function does not read the clock or Math.random. */
export function backoffDelayMs(attempt: number, baseMs: number, capMs: number, random01: number): number | null {
  if (!Number.isInteger(attempt) || attempt < 1) return null;
  if (!Number.isFinite(baseMs) || baseMs < 0 || !Number.isFinite(capMs) || capMs < baseMs) return null;
  if (!Number.isFinite(random01) || random01 < 0 || random01 > 1) return null;
  const exponential = Math.min(capMs, baseMs * 2 ** (attempt - 1));
  const jittered = exponential * (0.5 + random01 * 0.5);
  return jittered;
}
