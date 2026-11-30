import { describe, expect, it } from "vitest";
import type { NormalizedBook } from "@tailedge/core";
import { attachMarketSocket, type MarketSocket } from "@tailedge/providers";

class FakeSocket implements MarketSocket {
  sent: string[] = [];
  private listeners = new Map<string, Array<(event: { data?: unknown }) => void>>();

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.emit("close", {});
  }

  addEventListener(type: "open" | "message" | "close" | "error", handler: (event: { data?: unknown }) => void): void {
    const current = this.listeners.get(type) ?? [];
    current.push(handler);
    this.listeners.set(type, current);
  }

  emit(type: "open" | "message" | "close" | "error", event: { data?: unknown }): void {
    for (const handler of this.listeners.get(type) ?? []) handler(event);
  }
}

const now = 1_700_000_000_000;

function rawBook(tokenId: string, timestamp: number): string {
  return JSON.stringify({
    event_type: "book",
    asset_id: tokenId,
    timestamp: String(timestamp),
    bids: [{ price: "0.40", size: "10" }],
    asks: [{ price: "0.42", size: "8" }],
  });
}

describe("market book socket", () => {
  it("subscribes on open, stores a fresh book, and repairs a stale frame from REST", async () => {
    const socket = new FakeSocket();
    const stored: string[] = [];
    const restCalls: string[] = [];
    const fresh: NormalizedBook = {
      ok: true,
      tokenId: "token-stale",
      bids: [{ price: 0.4, size: 10 }],
      asks: [{ price: 0.41, size: 5 }],
      sourceTimestampMs: now,
      receivedAtMs: now,
      quality: "ok",
      bestBid: 0.4,
      bestAsk: 0.41,
      midpoint: 0.405,
      spread: 0.01,
      hash: null,
      tickSize: null,
      minOrderSize: null,
    };
    attachMarketSocket({
      tokenIds: ["token-fresh", "token-stale"],
      socket,
      nowMs: () => now + 1_000,
      maxAgeMs: 15_000,
      restBook: async (tokenId) => {
        restCalls.push(tokenId);
        return tokenId === "token-stale" ? fresh : null;
      },
      onBook: async (book) => {
        stored.push(book.tokenId);
      },
    });
    socket.emit("open", {});
    expect(socket.sent[0]).toContain("\"type\":\"market\"");
    expect(socket.sent[0]).toContain("token-fresh");
    socket.emit("message", { data: rawBook("token-fresh", now) });
    socket.emit("message", { data: rawBook("token-stale", now - 120_000) });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(stored).toContain("token-fresh");
    expect(restCalls).toContain("token-stale");
    expect(stored).toContain("token-stale");
    const before = stored.length;
    socket.emit("message", { data: JSON.stringify({ event_type: "book", asset_id: "token-missing", bids: [], asks: [] }) });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(stored.length).toBe(before);
  });

  it("sends PING and uses the same subscription after reconnect", () => {
    const first = new FakeSocket();
    const session = attachMarketSocket({
      tokenIds: ["token-a"],
      socket: first,
      nowMs: () => now,
      maxAgeMs: 15_000,
      restBook: async () => null,
      onBook: async () => undefined,
    });
    first.emit("open", {});
    session.heartbeat();
    expect(first.sent).toContain("PING");
    const second = new FakeSocket();
    attachMarketSocket({
      tokenIds: ["token-a"],
      socket: second,
      nowMs: () => now,
      maxAgeMs: 15_000,
      restBook: async () => null,
      onBook: async () => undefined,
    });
    second.emit("open", {});
    expect(second.sent[0]).toBe(first.sent[0]);
  });
});
