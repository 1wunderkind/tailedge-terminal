import type { NormalizedBook, RejectedBook } from "@tailedge/core";
import { normalizeClobBook } from "./clob.js";
import { marketSubscription, parseMarketFrame } from "./ws.js";

/** Opening and reconnect frames use the same market subscription. */
export function subscriptionFrame(tokenIds: readonly string[]): string {
  return marketSubscription(tokenIds, true);
}

export function heartbeatFrame(): "PING" {
  return "PING";
}

export function reconnectFrame(tokenIds: readonly string[]): string {
  return subscriptionFrame(tokenIds);
}

export interface FrameResult {
  signals: NormalizedBook[];
  rejected: RejectedBook[];
  reconcile: boolean;
}

/**
 * Turn one socket frame into zero or more books.
 * Rejected books set `reconcile` so the caller fetches the REST snapshot.
 */
export function onMarketFrame(data: string, receivedAtMs: number, maxAgeMs: number): FrameResult {
  const parsed = parseMarketFrame(data);
  const rawBooks =
    parsed.event.kind === "snapshot"
      ? parsed.event.books
      : parsed.event.kind === "book"
        ? [parsed.event.book]
        : [];
  const signals: NormalizedBook[] = [];
  const rejected: RejectedBook[] = [];
  for (const raw of rawBooks) {
    const book = normalizeClobBook(raw, receivedAtMs, maxAgeMs);
    if (book.ok) signals.push(book);
    else rejected.push(book);
  }
  return { signals, rejected, reconcile: rejected.length > 0 };
}
