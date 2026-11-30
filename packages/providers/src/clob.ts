import { normalizeBook, type BookNormalization, type RawBookLevel } from "@tailedge/core";
import { z } from "zod";
import { ProviderHttpError, readJson } from "./http.js";

const LevelSchema = z.object({ price: z.union([z.string(), z.number()]), size: z.union([z.string(), z.number()]) });
const BookSchema = z.object({
  market: z.string().optional(),
  asset_id: z.string(),
  timestamp: z.union([z.string(), z.number()]),
  hash: z.string().nullable().optional(),
  bids: z.array(LevelSchema).nullable().optional(),
  asks: z.array(LevelSchema).nullable().optional(),
  tick_size: z.union([z.string(), z.number()]).nullable().optional(),
  min_order_size: z.union([z.string(), z.number()]).nullable().optional(),
});

export interface ClobClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  maxBookAgeMs?: number;
}

export class ClobClient {
  readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  readonly maxBookAgeMs: number;

  constructor(options: ClobClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? "https://clob.polymarket.com").replace(/\/$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.maxBookAgeMs = options.maxBookAgeMs ?? 15_000;
  }

  async getBook(tokenId: string, receivedAtMs: number): Promise<BookNormalization> {
    const url = `${this.baseUrl}/book?token_id=${encodeURIComponent(tokenId)}`;
    const response = await readJson(this.fetchImpl, url);
    if (response.status !== 200) throw new ProviderHttpError(response.status, url, JSON.stringify(response.body).slice(0, 300));
    return normalizeClobBook(response.body, receivedAtMs, this.maxBookAgeMs);
  }

  async getBooks(tokenIds: readonly string[], receivedAtMs: number): Promise<BookNormalization[]> {
    const url = `${this.baseUrl}/books`;
    const response = await readJson(this.fetchImpl, url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(tokenIds.map((token_id) => ({ token_id }))),
    });
    if (response.status !== 200) throw new ProviderHttpError(response.status, url, JSON.stringify(response.body).slice(0, 300));
    if (!Array.isArray(response.body)) throw new ProviderHttpError(response.status, url, "books response was not an array");
    return response.body.map((book) => normalizeClobBook(book, receivedAtMs, this.maxBookAgeMs));
  }
}

export function normalizeClobBook(input: unknown, receivedAtMs: number, maxAgeMs = Number.POSITIVE_INFINITY): BookNormalization {
  const parsed = BookSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, tokenId: "", reason: "invalid_level" };
  }
  const toLevels = (levels: { price: string | number; size: string | number }[] | null | undefined): RawBookLevel[] =>
    (levels ?? []).map((level) => ({ price: level.price, size: level.size }));
  return normalizeBook({
    tokenId: parsed.data.asset_id,
    bids: toLevels(parsed.data.bids),
    asks: toLevels(parsed.data.asks),
    sourceTimestamp: parsed.data.timestamp,
    receivedAtMs,
    hash: parsed.data.hash,
    tickSize: parsed.data.tick_size,
    minOrderSize: parsed.data.min_order_size,
    maxAgeMs,
  });
}
