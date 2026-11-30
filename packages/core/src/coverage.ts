export interface HistoryPoint {
  t: number;
  p: number;
}

export type CoverageRow =
  | {
      ok: true;
      year: string;
      marketId: string;
      tokenId: string;
      historyCount: number;
      firstTimestamp: number | null;
      empty: boolean;
    }
  | { ok: false; reason: "history_unavailable" | "missing_token" };

/** An empty array stays empty. A failed request is not recorded as zero points. */
export function coverageFromHistory(input: {
  year: string;
  marketId: string;
  tokenId: string | null;
  points: readonly HistoryPoint[] | null;
}): CoverageRow {
  if (!input.tokenId) return { ok: false, reason: "missing_token" };
  if (input.points === null) return { ok: false, reason: "history_unavailable" };
  const first = input.points[0]?.t ?? null;
  return {
    ok: true,
    year: input.year,
    marketId: input.marketId,
    tokenId: input.tokenId,
    historyCount: input.points.length,
    firstTimestamp: first,
    empty: input.points.length === 0,
  };
}
