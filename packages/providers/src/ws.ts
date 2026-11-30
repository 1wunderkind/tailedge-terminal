export type MarketSocketEvent =
  | { kind: "pong" }
  | { kind: "ping" }
  | { kind: "snapshot"; books: readonly Record<string, unknown>[] }
  | { kind: "book"; book: Record<string, unknown> }
  | { kind: "price_change"; message: Record<string, unknown> }
  | { kind: "last_trade_price"; message: Record<string, unknown> }
  | { kind: "best_bid_ask"; message: Record<string, unknown> }
  | { kind: "other"; eventType: string; message: Record<string, unknown> }
  | { kind: "unparsed"; reason: string };

/** Public market-channel subscription. Trading channels are intentionally absent. */
export function marketSubscription(tokenIds: readonly string[], customFeatureEnabled = false): string {
  return JSON.stringify({
    assets_ids: [...tokenIds],
    type: "market",
    ...(customFeatureEnabled ? { custom_feature_enabled: true } : {}),
  });
}

export function resubscribe(tokenIds: readonly string[]): string {
  return JSON.stringify({ assets_ids: [...tokenIds], operation: "subscribe" });
}

/**
 * Parse one market WebSocket frame. Sequence numbers are reported only when present.
 * The initial snapshot observed live is a JSON array of book objects.
 */
export function parseMarketFrame(data: string): { event: MarketSocketEvent; sequence: number | null } {
  if (data === "PONG") return { event: { kind: "pong" }, sequence: null };
  if (data === "PING") return { event: { kind: "ping" }, sequence: null };
  let parsed: unknown;
  try {
    parsed = JSON.parse(data) as unknown;
  } catch {
    return { event: { kind: "unparsed", reason: "invalid_json" }, sequence: null };
  }
  if (Array.isArray(parsed)) {
    const books = parsed.filter((item): item is Record<string, unknown> => !!item && typeof item === "object");
    if (books.length !== parsed.length) return { event: { kind: "unparsed", reason: "snapshot_shape" }, sequence: null };
    return { event: { kind: "snapshot", books }, sequence: sequenceOf(books[0]) };
  }
  if (!parsed || typeof parsed !== "object") return { event: { kind: "unparsed", reason: "message_shape" }, sequence: null };
  const message = parsed as Record<string, unknown>;
  const eventType = typeof message.event_type === "string" ? message.event_type : "";
  const sequence = sequenceOf(message);
  if (eventType === "book") return { event: { kind: "book", book: message }, sequence };
  if (eventType === "price_change") return { event: { kind: "price_change", message }, sequence };
  if (eventType === "last_trade_price") return { event: { kind: "last_trade_price", message }, sequence };
  if (eventType === "best_bid_ask") return { event: { kind: "best_bid_ask", message }, sequence };
  return { event: { kind: "other", eventType: eventType || "unknown", message }, sequence };
}

function sequenceOf(message: Record<string, unknown> | undefined): number | null {
  if (!message) return null;
  const value = message.sequence ?? message.seq;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
