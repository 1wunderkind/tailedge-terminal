export interface ActivityAmount {
  type: string | null;
  usdcSize: number | null;
}

export interface ActivityTypeTotal {
  count: number;
  /** Null when any row of this type omitted usdc_size. Missing is not added as zero. */
  usdc: number | null;
  missingUsdc: number;
}

export function summarizeActivity(rows: readonly ActivityAmount[]): {
  rows: number;
  byType: Record<string, ActivityTypeTotal>;
} {
  const byType: Record<string, ActivityTypeTotal> = {};
  for (const row of rows) {
    const type = row.type ?? "MISSING_TYPE";
    const current = byType[type] ?? { count: 0, usdc: 0, missingUsdc: 0 };
    current.count += 1;
    if (typeof row.usdcSize === "number" && Number.isFinite(row.usdcSize)) {
      if (current.usdc !== null) current.usdc += row.usdcSize;
    } else {
      current.missingUsdc += 1;
      current.usdc = null;
    }
    byType[type] = current;
  }
  return { rows: rows.length, byType };
}

/**
 * The published extra-rewards figure matches only an exact activity total.
 * A near miss stays unverified.
 */
export function matchReportedRewards(
  byType: Readonly<Record<string, ActivityTypeTotal>>,
  reportedUsdc: number,
): { matched: true; field: string } | { matched: false; yieldUsdc: number | null; rewardUsdc: number | null; combinedUsdc: number | null } {
  const yieldUsdc = byType.YIELD?.usdc ?? null;
  const rewardUsdc = byType.REWARD?.usdc ?? null;
  const combined = yieldUsdc !== null && rewardUsdc !== null ? yieldUsdc + rewardUsdc : null;
  const near = (value: number | null) => value !== null && Math.abs(value - reportedUsdc) < 0.01;
  if (near(yieldUsdc)) return { matched: true, field: "YIELD" };
  if (near(rewardUsdc)) return { matched: true, field: "REWARD" };
  if (near(combined)) return { matched: true, field: "YIELD+REWARD" };
  return { matched: false, yieldUsdc, rewardUsdc, combinedUsdc: combined };
}
