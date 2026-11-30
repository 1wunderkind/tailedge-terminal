import { z } from "zod";
import { ProviderHttpError, readJson } from "./http.js";

const StatsSchema = z.object({
  data: z.object({
    proxy_wallet: z.string(),
    trades: z.number().nullable().optional(),
    all_time_pnl: z.object({
      realized_pnl: z.number().nullable().optional(),
      realized_market_pnl: z.number().nullable().optional(),
      unrealized_pnl: z.number().nullable().optional(),
      reward_income: z.number().nullable().optional(),
      yield_income: z.number().nullable().optional(),
      fees_paid: z.number().nullable().optional(),
      deposits: z.number().nullable().optional(),
      withdrawals: z.number().nullable().optional(),
      trade_count: z.number().nullable().optional(),
      volume_usdc: z.number().nullable().optional(),
    }),
  }),
});

const PositionSchema = z.object({
  status: z.string(),
  title: z.string(),
  outcome: z.string(),
  avg_price: z.number().nullable(),
  realized_pnl: z.number().nullable(),
  total_size: z.number().nullable(),
  entry_cost_usdc: z.number().nullable(),
  first_entry_at: z.number().nullable(),
  last_event_at: z.number().nullable(),
});

export interface WalletPositionSummary {
  status: string;
  title: string;
  outcome: string;
  averagePrice: number | null;
  realizedPnl: number | null;
  totalSize: number | null;
  entryCostUsdc: number | null;
  estimatedEntryNotional: number | null;
  firstEntryAtSeconds: number | null;
  lastEventAtSeconds: number | null;
}

export function parseUserStats(input: unknown): z.infer<typeof StatsSchema> | null {
  const parsed = StatsSchema.safeParse(input);
  return parsed.success ? parsed.data : null;
}

export function parsePositionSummaries(input: unknown): WalletPositionSummary[] | null {
  if (!Array.isArray(input)) return null;
  const summaries: WalletPositionSummary[] = [];
  for (const row of input) {
    const parsed = PositionSchema.safeParse(row);
    if (!parsed.success) return null;
    const estimated =
      parsed.data.total_size !== null && parsed.data.avg_price !== null
        ? parsed.data.total_size * parsed.data.avg_price
        : null;
    summaries.push({
      status: parsed.data.status,
      title: parsed.data.title,
      outcome: parsed.data.outcome,
      averagePrice: parsed.data.avg_price,
      realizedPnl: parsed.data.realized_pnl,
      totalSize: parsed.data.total_size,
      entryCostUsdc: parsed.data.entry_cost_usdc,
      estimatedEntryNotional: estimated,
      firstEntryAtSeconds: parsed.data.first_entry_at,
      lastEventAtSeconds: parsed.data.last_event_at,
    });
  }
  return summaries;
}

export class DataApiClient {
  readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: { baseUrl?: string; fetchImpl?: typeof fetch } = {}) {
    this.baseUrl = (options.baseUrl ?? "https://data-api.polymarket.com").replace(/\/$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async getUserStats(user: string): Promise<z.infer<typeof StatsSchema>> {
    const url = `${this.baseUrl}/v2/user-stats?user=${encodeURIComponent(user)}`;
    const response = await readJson(this.fetchImpl, url);
    if (response.status !== 200) throw new ProviderHttpError(response.status, url, JSON.stringify(response.body).slice(0, 300));
    const parsed = parseUserStats(response.body);
    if (!parsed) throw new ProviderHttpError(response.status, url, "user stats failed validation");
    return parsed;
  }
}
