import { z } from "zod";
import { issue, ReasonCode, type Issue } from "@tailedge/shared";
import { HttpClient, POLYMARKET_HOSTS, type HttpClientOptions } from "../http.ts";

/**
 * Gamma API adapter (market discovery).
 * Contract verified live on 2026-11-28; see docs/PHASE_0_API_VALIDATION.md.
 *
 * The schema validates only the fields TailEdge depends on and keeps all other
 * fields (looseObject) so raw payloads can be archived for provenance.
 */

const jsonStringOrArray = z.union([z.string(), z.array(z.string())]);
const num = z.union([z.number(), z.string()]);

export const GammaFeeScheduleSchema = z.looseObject({
  rate: z.number(),
  exponent: z.number(),
  takerOnly: z.boolean(),
  rebateRate: z.number().optional(),
});

export const GammaMarketSchema = z.looseObject({
  id: z.string().min(1),
  question: z.string().nullish(),
  slug: z.string().nullish(),
  description: z.string().nullish(),
  conditionId: z.string().nullish(),
  questionID: z.string().nullish(),
  version: z.string().nullish(),
  outcomes: jsonStringOrArray.nullish(),
  outcomePrices: jsonStringOrArray.nullish(),
  clobTokenIds: jsonStringOrArray.nullish(),
  positionIds: z.array(z.string()).nullish(),
  active: z.boolean().nullish(),
  closed: z.boolean().nullish(),
  archived: z.boolean().nullish(),
  acceptingOrders: z.boolean().nullish(),
  enableOrderBook: z.boolean().nullish(),
  negRisk: z.boolean().nullish(),
  restricted: z.boolean().nullish(),
  startDate: z.string().nullish(),
  endDate: z.string().nullish(),
  createdAt: z.string().nullish(),
  updatedAt: z.string().nullish(),
  closedTime: z.string().nullish(),
  bestBid: num.nullish(),
  bestAsk: num.nullish(),
  lastTradePrice: num.nullish(),
  volumeNum: z.number().nullish(),
  liquidityNum: z.number().nullish(),
  feesEnabled: z.boolean().nullish(),
  feeSchedule: GammaFeeScheduleSchema.nullish(),
  feeType: z.string().nullish(),
  resolutionSource: z.string().nullish(),
  umaResolutionStatuses: jsonStringOrArray.nullish(),
  orderPriceMinTickSize: z.number().nullish(),
  orderMinSize: z.number().nullish(),
  events: z.array(z.looseObject({ id: z.string(), slug: z.string().nullish(), title: z.string().nullish() })).nullish(),
});
export type GammaMarket = z.infer<typeof GammaMarketSchema>;

export const GammaMarketsKeysetPageSchema = z.looseObject({
  markets: z.array(z.unknown()),
  next_cursor: z.string().nullish(),
});

export interface MarketPage {
  readonly page: number;
  readonly receivedAtMs: number;
  /** Markets that passed schema validation and were not already seen. */
  readonly markets: GammaMarket[];
  /** Raw records that failed schema validation, with reasons. Never silently dropped. */
  readonly invalid: { raw: unknown; issue: Issue }[];
  readonly duplicates: number;
}

export interface PaginationSummary {
  pages: number;
  valid: number;
  invalid: number;
  duplicates: number;
  complete: boolean;
  issues: Issue[];
}

export interface ListMarketsOptions {
  /** Server maximum documented as 100 in gamma-openapi.yaml (keyset `limit`). */
  readonly limit?: number;
  readonly closed?: boolean | "any";
  readonly maxPages?: number;
  readonly extraQuery?: Record<string, string | number | boolean>;
}

export class GammaClient {
  readonly http: HttpClient;
  constructor(opts: Partial<HttpClientOptions> = {}) {
    this.http = new HttpClient({ baseUrl: POLYMARKET_HOSTS.gamma, ...opts });
  }

  /**
   * Iterate markets via GET /markets/keyset, following next_cursor -> after_cursor.
   * Deduplicates by Gamma market id across pages and detects cursor loops.
   * The caller receives `summary` (mutated in place) for completeness reporting.
   */
  async *listMarkets(opts: ListMarketsOptions = {}, summary: PaginationSummary = newSummary()): AsyncGenerator<MarketPage> {
    const limit = Math.min(opts.limit ?? 100, 100);
    const maxPages = opts.maxPages ?? 10_000;
    const seenIds = new Set<string>();
    const seenCursors = new Set<string>();
    let cursor: string | null = null;
    for (let page = 1; page <= maxPages; page++) {
      const query: Record<string, string | number | boolean> = { limit, ...(opts.extraQuery ?? {}) };
      if (opts.closed !== undefined) query["closed"] = String(opts.closed);
      if (cursor) query["after_cursor"] = cursor;
      const res = await this.http.get("/markets/keyset", query);
      if (!res.ok) {
        summary.issues.push(res.error);
        return;
      }
      if (res.value.status !== 200) {
        summary.issues.push(issue(ReasonCode.HTTP_ERROR, `Gamma /markets/keyset returned ${res.value.status}`, "error", { page }));
        return;
      }
      const parsed = GammaMarketsKeysetPageSchema.safeParse(res.value.body);
      if (!parsed.success) {
        summary.issues.push(issue(ReasonCode.MARKET_SCHEMA_INVALID, "Keyset page envelope invalid", "error", { page, error: parsed.error.message }));
        return;
      }
      const out: MarketPage = { page, receivedAtMs: res.value.receivedAtMs, markets: [], invalid: [], duplicates: 0 };
      for (const raw of parsed.data.markets) {
        const m = GammaMarketSchema.safeParse(raw);
        if (!m.success) {
          out.invalid.push({ raw, issue: issue(ReasonCode.MARKET_SCHEMA_INVALID, "Market record failed schema validation", "error", { error: m.error.message }) });
          continue;
        }
        if (seenIds.has(m.data.id)) {
          (out as { duplicates: number }).duplicates++;
          continue;
        }
        seenIds.add(m.data.id);
        out.markets.push(m.data);
      }
      summary.pages = page;
      summary.valid += out.markets.length;
      summary.invalid += out.invalid.length;
      summary.duplicates += out.duplicates;
      yield out;

      const next = parsed.data.next_cursor ?? null;
      if (!next) {
        summary.complete = true;
        return;
      }
      if (seenCursors.has(next)) {
        summary.issues.push(issue(ReasonCode.PAGINATION_CURSOR_LOOP, "Cursor repeated; stopping to avoid an infinite loop", "error", { page }));
        return;
      }
      seenCursors.add(next);
      cursor = next;
    }
    summary.issues.push(issue(ReasonCode.PAGINATION_PAGE_LIMIT_REACHED, `Stopped after maxPages=${maxPages}`, "warning"));
  }
}

export function newSummary(): PaginationSummary {
  return { pages: 0, valid: 0, invalid: 0, duplicates: 0, complete: false, issues: [] };
}
