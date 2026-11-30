import type { Sql } from "./sql.js";

export interface TokenWrite {
  tokenId: string;
  label: string;
  normalizedLabel: string;
  sourceIndex: number;
}

export interface MarketWrite {
  eventExternalId: string | null;
  eventTitle: string | null;
  slug: string | null;
  marketExternalId: string;
  conditionId: string;
  title: string;
  description: string | null;
  resolutionSource: string | null;
  category: string;
  tags: readonly string[];
  active: boolean | null;
  closed: boolean | null;
  acceptingOrders: boolean | null;
  createdAt: string | null;
  deadlineAt: string | null;
  closedAt: string | null;
  volume: number | null;
  liquidity: number | null;
  feeRate: number | null;
  feeRateStatus: string;
  feeType: string | null;
  clobBaseFee: number | null;
  yes: TokenWrite;
  no: TokenWrite;
}

export async function upsertMarket(sql: Sql, market: MarketWrite): Promise<{ marketId: string; inserted: boolean }> {
  return inTransaction(sql, async () => {
    let eventId: string | null = null;
    if (market.eventExternalId) {
      const event = await sql.query<{ id: string }>(
        `INSERT INTO events (source, external_id, slug, title, category, created_at_source, deadline_source, tags)
         VALUES ('gamma', $1, $2, $3, $4, $5, $6, $7::jsonb)
         ON CONFLICT (source, external_id) DO UPDATE SET
           slug = EXCLUDED.slug,
           title = EXCLUDED.title,
           category = EXCLUDED.category,
           created_at_source = EXCLUDED.created_at_source,
           deadline_source = EXCLUDED.deadline_source,
           tags = EXCLUDED.tags
         RETURNING id::text`,
        [
          market.eventExternalId,
          market.slug,
          market.eventTitle ?? market.title,
          market.category,
          market.createdAt,
          market.deadlineAt,
          JSON.stringify(market.tags),
        ],
      );
      eventId = event.rows[0]?.id ?? null;
    }
    const existing = await sql.query<{ id: string }>(
      "SELECT id::text FROM markets WHERE source = 'gamma' AND external_id = $1",
      [market.marketExternalId],
    );
    const saved = await sql.query<{ id: string }>(
      `INSERT INTO markets (
         event_id, source, external_id, condition_id, slug, title, description, resolution_source, category,
         active, closed, accepting_orders, created_at_source, deadline_source, closed_at_source,
         volume, liquidity, fee_rate, fee_rate_status, fee_type, clob_base_fee
       ) VALUES (
         $1, 'gamma', $2, $3, $4, $5, $6, $7, $8,
         $9, $10, $11, $12, $13, $14,
         $15, $16, $17, $18, $19, $20
       )
       ON CONFLICT (source, external_id) DO UPDATE SET
         event_id = EXCLUDED.event_id,
         condition_id = EXCLUDED.condition_id,
         slug = EXCLUDED.slug,
         title = EXCLUDED.title,
         description = EXCLUDED.description,
         resolution_source = EXCLUDED.resolution_source,
         category = EXCLUDED.category,
         active = EXCLUDED.active,
         closed = EXCLUDED.closed,
         accepting_orders = EXCLUDED.accepting_orders,
         created_at_source = EXCLUDED.created_at_source,
         deadline_source = EXCLUDED.deadline_source,
         closed_at_source = EXCLUDED.closed_at_source,
         volume = EXCLUDED.volume,
         liquidity = EXCLUDED.liquidity,
         fee_rate = EXCLUDED.fee_rate,
         fee_rate_status = EXCLUDED.fee_rate_status,
         fee_type = EXCLUDED.fee_type,
         clob_base_fee = EXCLUDED.clob_base_fee
       RETURNING id::text`,
      [
        eventId,
        market.marketExternalId,
        market.conditionId,
        market.slug,
        market.title,
        market.description,
        market.resolutionSource,
        market.category,
        market.active,
        market.closed,
        market.acceptingOrders,
        market.createdAt,
        market.deadlineAt,
        market.closedAt,
        market.volume,
        market.liquidity,
        market.feeRate,
        market.feeRateStatus,
        market.feeType,
        market.clobBaseFee,
      ],
    );
    const marketId = saved.rows[0]?.id;
    if (!marketId) throw new Error("market upsert did not return an id");
    await sql.query("DELETE FROM outcome_tokens WHERE market_id = $1", [marketId]);
    for (const token of [market.yes, market.no]) {
      await sql.query(
        `INSERT INTO outcome_tokens (market_id, token_id, label, label_normalized, source_index)
         VALUES ($1, $2, $3, $4, $5)`,
        [marketId, token.tokenId, token.label, token.normalizedLabel, token.sourceIndex],
      );
    }
    return { marketId, inserted: existing.rows.length === 0 };
  });
}

export async function insertRejection(
  sql: Sql,
  rejection: { source: string; externalId: string | null; reason: string; detail: string | null; idempotencyKey: string; observedAt: string },
): Promise<{ inserted: boolean }> {
  const result = await sql.query<{ id: string }>(
    `INSERT INTO ingestion_rejections (source, external_id, reason, detail, idempotency_key, observed_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id::text`,
    [rejection.source, rejection.externalId, rejection.reason, rejection.detail, rejection.idempotencyKey, rejection.observedAt],
  );
  return { inserted: result.rows.length > 0 };
}

export interface BookWrite {
  tokenId: string;
  conditionId: string | null;
  sourceTimestamp: string | null;
  receivedAt: string;
  hash: string | null;
  tickSize: number | null;
  minOrderSize: number | null;
  quality: string;
  bids: readonly { price: number; size: number }[];
  asks: readonly { price: number; size: number }[];
}

/**
 * A book without a source timestamp is rejected and is not stored as a snapshot.
 * The receipt time is not written into source_timestamp.
 */
export async function insertBook(sql: Sql, book: BookWrite): Promise<{ stored: true; duplicate: boolean } | { stored: false; reason: "missing_source_timestamp" }> {
  if (!book.sourceTimestamp) {
    await insertRejection(sql, {
      source: "clob",
      externalId: book.tokenId,
      reason: "missing_source_timestamp",
      detail: null,
      idempotencyKey: `book-missing-ts:${book.tokenId}`,
      observedAt: book.receivedAt,
    });
    return { stored: false, reason: "missing_source_timestamp" };
  }
  const idempotencyKey = `book:${book.tokenId}:${book.sourceTimestamp}:${book.hash ?? "nohash"}`;
  return inTransaction(sql, async () => {
    const inserted = await sql.query<{ id: string }>(
      `INSERT INTO book_snapshots (
         token_id, market_condition_id, source_timestamp, received_at, book_hash, tick_size, min_order_size, quality, idempotency_key
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING id::text`,
      [book.tokenId, book.conditionId, book.sourceTimestamp, book.receivedAt, book.hash, book.tickSize, book.minOrderSize, book.quality, idempotencyKey],
    );
    const snapshotId = inserted.rows[0]?.id;
    if (!snapshotId) return { stored: true as const, duplicate: true };
    let index = 0;
    for (const level of book.bids) {
      await sql.query(
        "INSERT INTO book_levels (snapshot_id, side, level_index, price, size) VALUES ($1, 'bid', $2, $3, $4)",
        [snapshotId, index, level.price, level.size],
      );
      index += 1;
    }
    index = 0;
    for (const level of book.asks) {
      await sql.query(
        "INSERT INTO book_levels (snapshot_id, side, level_index, price, size) VALUES ($1, 'ask', $2, $3, $4)",
        [snapshotId, index, level.price, level.size],
      );
      index += 1;
    }
    return { stored: true as const, duplicate: false };
  });
}

export async function countRows(sql: Sql, table: "markets" | "book_snapshots" | "ingestion_rejections" | "outcome_tokens"): Promise<number> {
  const result = await sql.query<{ count: string | number }>(`SELECT count(*)::text AS count FROM ${table}`);
  return Number(result.rows[0]?.count ?? 0);
}

async function inTransaction<T>(sql: Sql, run: () => Promise<T>): Promise<T> {
  await sql.query("BEGIN");
  try {
    const value = await run();
    await sql.query("COMMIT");
    return value;
  } catch (error) {
    await sql.query("ROLLBACK");
    throw error;
  }
}
