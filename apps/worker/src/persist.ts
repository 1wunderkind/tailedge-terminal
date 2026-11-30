import { countRows, insertBook, insertRejection, upsertMarket, type MarketWrite, type Sql } from "@tailedge/database";
import type { DiscoveryResult } from "@tailedge/providers";
import type { BinaryMarket } from "@tailedge/shared";

export function marketWrite(market: BinaryMarket): MarketWrite {
  const createdAt = iso(market.createdAtMs);
  const deadlineAt = iso(market.deadlineMs);
  return {
    eventExternalId: market.eventId,
    eventTitle: market.title,
    slug: market.slug,
    marketExternalId: market.marketId,
    conditionId: market.conditionId,
    title: market.title,
    description: market.description,
    resolutionSource: market.resolutionSource,
    category: market.category,
    tags: market.tags,
    active: market.active,
    closed: market.closed,
    acceptingOrders: market.acceptingOrders,
    createdAt,
    deadlineAt,
    closedAt: iso(market.closedAtMs),
    volume: market.volume,
    liquidity: market.liquidity,
    feeRate: market.feeRate,
    feeRateStatus: market.feeRateStatus,
    feeType: market.feeType,
    clobBaseFee: market.clobBaseFee,
    yes: market.yes,
    no: market.no,
  };
}

export async function persistDiscovery(sql: Sql, result: DiscoveryResult, observedAt: string): Promise<{
  stored: number;
  inserted: number;
  rejected: number;
  duplicateIds: string[];
}> {
  let inserted = 0;
  for (const market of result.markets) {
    const saved = await upsertMarket(sql, marketWrite(market));
    if (saved.inserted) inserted += 1;
  }
  for (const rejection of result.rejected) {
    await insertRejection(sql, {
      source: "gamma",
      externalId: rejection.marketId,
      reason: rejection.reason,
      detail: null,
      idempotencyKey: `gamma:${rejection.marketId ?? "unknown"}:${rejection.reason}`,
      observedAt,
    });
  }
  return {
    stored: await countRows(sql, "markets"),
    inserted,
    rejected: result.rejected.length,
    duplicateIds: result.duplicateIds,
  };
}

export { insertBook };

function iso(epochMs: number | null): string | null {
  if (epochMs === null) return null;
  return new Date(epochMs).toISOString();
}
