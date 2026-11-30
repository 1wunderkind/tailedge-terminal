import { backoffDelayMs, type NormalizedBook } from "@tailedge/core";
import { insertBook, type Sql } from "@tailedge/database";
import { attachMarketSocket, ClobClient, type MarketSocket } from "@tailedge/providers";
import { Client } from "pg";
import { assertResearchOnly } from "./health.js";

const WS_URL = "wss://ws-subscriptions-clob.polymarket.com/ws/market";

/** Keep fresh No-token books in Postgres. A missing source timestamp is not stored. */
export async function runBookIngestion(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  assertResearchOnly(env.EXECUTION_MODE);
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required; book ingestion was not started");
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  const sql: Sql = {
    query: async <T>(text: string, params?: readonly unknown[]) => {
      const result = await client.query(text, params ? [...params] : []);
      return { rows: result.rows as T[], rowCount: result.rowCount ?? 0 };
    },
    exec: async (text: string) => {
      await client.query(text);
    },
  };
  const limit = positiveInt(env.BOOK_TOKEN_LIMIT, 200);
  const maxAgeMs = positiveInt(env.STALE_BOOK_MS, 15_000);
  const tokens = await sql.query<{ token_id: string }>(
    `select token_id from outcome_tokens where label_normalized = 'no' order by token_id limit $1`,
    [limit],
  );
  const tokenIds = tokens.rows.map((row) => row.token_id);
  console.log(JSON.stringify({ event: "book-socket-start", tokens: tokenIds.length }));
  const clob = new ClobClient({ maxBookAgeMs: maxAgeMs });
  let attempt = 1;
  while (tokenIds.length > 0) {
    const socket = new WebSocket(WS_URL) as unknown as MarketSocket;
    const session = attachMarketSocket({
      tokenIds,
      socket,
      nowMs: () => Date.now(),
      maxAgeMs,
      restBook: async (tokenId) => {
        try {
          const book = await clob.getBook(tokenId, Date.now());
          return book.ok ? book : null;
        } catch {
          return null;
        }
      },
      onBook: (book) => persistBook(sql, book),
    });
    const timer = setInterval(() => session.heartbeat(), 10_000);
    await waitForClose(socket);
    clearInterval(timer);
    const delay = backoffDelayMs(attempt, 1_000, 30_000, Math.random()) ?? 1_000;
    attempt = Math.min(attempt + 1, 6);
    console.log(JSON.stringify({ event: "book-socket-reconnect", delayMs: Math.round(delay) }));
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
}

async function persistBook(sql: Sql, book: NormalizedBook): Promise<void> {
  await insertBook(sql, {
    tokenId: book.tokenId,
    conditionId: null,
    sourceTimestamp: new Date(book.sourceTimestampMs).toISOString(),
    receivedAt: new Date(book.receivedAtMs).toISOString(),
    hash: book.hash,
    tickSize: book.tickSize,
    minOrderSize: book.minOrderSize,
    quality: book.quality,
    bids: book.bids.slice(0, 20),
    asks: book.asks.slice(0, 20),
  });
}

function waitForClose(socket: MarketSocket): Promise<void> {
  return new Promise((resolve) => {
    socket.addEventListener("close", () => resolve());
    socket.addEventListener("error", () => socket.close());
  });
}

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
