import type { NormalizedBook } from "@tailedge/core";
import { heartbeatFrame, onMarketFrame, subscriptionFrame } from "./session.js";

export interface MarketSocket {
  send(data: string): void;
  close(): void;
  addEventListener(type: "open" | "message" | "close" | "error", handler: (event: { data?: unknown }) => void): void;
}

export interface BookSocketOptions {
  tokenIds: readonly string[];
  socket: MarketSocket;
  nowMs: () => number;
  maxAgeMs: number;
  restBook: (tokenId: string) => Promise<NormalizedBook | null>;
  onBook: (book: NormalizedBook) => Promise<void>;
}

/** Subscribe on open, persist fresh books, and repair a rejected frame from REST. */
export function attachMarketSocket(options: BookSocketOptions): { heartbeat: () => void } {
  options.socket.addEventListener("open", () => {
    options.socket.send(subscriptionFrame(options.tokenIds));
  });
  options.socket.addEventListener("message", (event) => {
    const data = frameText(event.data);
    if (!data) return;
    void handleMarketData(data, options);
  });
  options.socket.addEventListener("error", () => undefined);
  return {
    heartbeat: () => {
      try {
        options.socket.send(heartbeatFrame());
      } catch {
        // The socket may already be closing.
      }
    },
  };
}

function frameText(data: unknown): string {
  if (typeof data === "string") return data;
  if (data instanceof Uint8Array) return new TextDecoder().decode(data);
  return "";
}

async function handleMarketData(data: string, options: BookSocketOptions): Promise<void> {
  const frame = onMarketFrame(data, options.nowMs(), options.maxAgeMs);
  for (const book of frame.signals) await options.onBook(book);
  for (const rejected of frame.rejected) {
    if (!rejected.tokenId) continue;
    const repaired = await options.restBook(rejected.tokenId);
    if (repaired) await options.onBook(repaired);
  }
}
