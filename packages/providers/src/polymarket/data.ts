import { z } from "zod";
import { issue, ReasonCode, type Issue } from "@tailedge/shared";
import { err, ok, type Result } from "@tailedge/shared";
import { HttpClient, POLYMARKET_HOSTS, type HttpClientOptions } from "../http.ts";

/**
 * Data API v2 adapter (public analytics, resolutions, wallet activity).
 * Data API v1 was retired on 2026-11-02 (live v1 routes return HTTP 410).
 * v2 wraps every payload in `data` and paginates with an opaque `pagination.next_cursor`.
 */

export const DataEnvelopeSchema = z.looseObject({
  data: z.unknown(),
  pagination: z
    .looseObject({ limit: z.number().optional(), has_more: z.boolean().optional(), next_cursor: z.string().nullish() })
    .nullish(),
});

export const DataTokenSchema = z.looseObject({
  token_id: z.string(),
  condition_id: z.string(),
  module: z.string().nullish(),
  outcome_index: z.number(),
  clob_index: z.number().nullish(),
  outcome: z.string(),
  opposite_token_id: z.string().nullish(),
  resolved: z.boolean().nullish(),
  final_price: z.number().nullish(),
  closed: z.boolean().nullish(),
  neg_risk: z.boolean().nullish(),
});
export type DataToken = z.infer<typeof DataTokenSchema>;

export const DataResolutionSchema = z.looseObject({
  condition_id: z.string(),
  question_id: z.string().nullish(),
  status: z.string().nullish(),
  was_disputed: z.boolean().nullish(),
  extended_review: z.boolean().nullish(),
  payouts: z.array(z.number()).nullish(),
  price: z.string().nullish(),
  proposed_price: z.string().nullish(),
  resolved_at: z.string().nullish(),
  last_update_timestamp: z.string().nullish(),
  transaction_hash: z.string().nullish(),
});
export type DataResolution = z.infer<typeof DataResolutionSchema>;

/**
 * FRACTIONAL: payouts other than 1/0 or 0.5/0.5. Observed 2026-11-28, e.g. Mayweather v Logan Paul (Yes 0.9 / No 0.1),
 * Ethereum PoS switch (Yes 0.04451 / No 0.95549), and the emergency-resolved Amber Heard market (Yes 0.2 / No 0.8).
 */
export type BinaryOutcome = "YES" | "NO" | "SPLIT_50_50" | "FRACTIONAL";

export interface BinaryResolution {
  readonly conditionId: string;
  readonly outcome: BinaryOutcome;
  /** Redemption value of one No share in USD (1 = NO won, 0 = YES won, 0.5 = split, otherwise fractional). */
  readonly noPayout: number;
  /** Which public field established the outcome. */
  readonly basis: "tokens.final_price" | "resolutions.payouts" | "resolutions.uma_price";
  /**
   * "documented" when the mapping follows an explicitly documented field;
   * "inferred" when it relies on an undocumented encoding (see DECISION_LOG).
   */
  readonly confidence: "documented" | "inferred";
  readonly wasDisputed: boolean | null;
}

/**
 * Primary resolution source: GET /v2/tokens?condition=... (per-token `resolved` and `final_price`).
 * Outcome is read from the token whose `outcome` label is "No" - never from an array index.
 */
export function resolutionFromTokens(conditionId: string, tokens: readonly DataToken[]): Result<BinaryResolution | null, Issue> {
  const rows = tokens.filter((t) => t.condition_id === conditionId);
  const no = rows.filter((t) => t.outcome.trim().toLowerCase() === "no");
  const yes = rows.filter((t) => t.outcome.trim().toLowerCase() === "yes");
  if (no.length !== 1 || yes.length !== 1) {
    return err(issue(ReasonCode.RESOLUTION_SCHEMA_UNKNOWN, "Expected exactly one Yes and one No token", "error", { conditionId, rows: rows.length }));
  }
  const n = no[0]!;
  const y = yes[0]!;
  if (!n.resolved || !y.resolved) return ok(null); // not resolved: stays unresolved, never guessed
  const fn = n.final_price;
  const fy = y.final_price;
  if (fn === null || fn === undefined || fy === null || fy === undefined) {
    return err(issue(ReasonCode.RESOLUTION_AMBIGUOUS, "Resolved but final_price missing", "error", { conditionId }));
  }
  const outcome = classifyPayout(fn, fy);
  if (outcome === null) return err(issue(ReasonCode.RESOLUTION_AMBIGUOUS, "Final prices are not a valid payout vector", "error", { conditionId, fn, fy }));
  return ok({ conditionId, outcome, noPayout: fn, basis: "tokens.final_price", confidence: "documented", wasDisputed: null });
}

/** Classify a (No, Yes) payout pair. Valid pairs are in [0, 1] and sum to 1 (within 1e-9). */
export function classifyPayout(noPayout: number, yesPayout: number): BinaryOutcome | null {
  if (![noPayout, yesPayout].every((x) => Number.isFinite(x) && x >= 0 && x <= 1)) return null;
  if (Math.abs(noPayout + yesPayout - 1) > 1e-9) return null;
  if (noPayout === 1) return "NO";
  if (yesPayout === 1) return "YES";
  if (noPayout === 0.5) return "SPLIT_50_50";
  return "FRACTIONAL";
}

const UMA_ONE = "1000000000000000000";
const UMA_HALF = "500000000000000000";

/**
 * Audit/secondary source: GET /v2/resolutions. Two observed shapes:
 * - CTF payout vector (e.g. 2020 markets): `payouts` per outcome index.
 * - UMA oracle record (2024+): `price` as an 18-decimal fixed-point string.
 *   Encoding (UMA YES_OR_NO_QUERY convention, not stated in Polymarket docs): "0" = NO, 1e18 = YES,
 *   0.5e18 = 50/50. Corroborated 2026-11-28 against /v2/tokens final prices for all three values
 *   (2 NO, 2 YES, 1 split). Still labelled "inferred" because Polymarket does not document it.
 * `noOutcomeIndex` must come from label-aligned token metadata.
 */
export function resolutionFromRecord(rec: DataResolution, noOutcomeIndex: number): Result<BinaryResolution | null, Issue> {
  if (rec.status !== "resolved") return ok(null);
  const base = { conditionId: rec.condition_id, wasDisputed: rec.was_disputed ?? null };
  if (rec.payouts && rec.payouts.length === 2) {
    // CTF payout numerators, normalised by their sum (e.g. [44510, 955490] -> No 0.95549).
    const yesIdx = noOutcomeIndex === 0 ? 1 : 0;
    const total = rec.payouts[0]! + rec.payouts[1]!;
    if (!(total > 0)) return err(issue(ReasonCode.RESOLUTION_AMBIGUOUS, "Payout vector sums to zero", "error", { payouts: rec.payouts }));
    const pNo = rec.payouts[noOutcomeIndex]! / total;
    const pYes = rec.payouts[yesIdx]! / total;
    const outcome = classifyPayout(pNo, pYes);
    if (outcome === null) return err(issue(ReasonCode.RESOLUTION_AMBIGUOUS, "Unrecognised payout vector", "error", { payouts: rec.payouts }));
    return ok({ ...base, outcome, noPayout: pNo, basis: "resolutions.payouts", confidence: "documented" });
  }
  if (rec.price !== null && rec.price !== undefined) {
    if (rec.price === "0") return ok({ ...base, outcome: "NO", noPayout: 1, basis: "resolutions.uma_price", confidence: "inferred" });
    if (rec.price === UMA_ONE) return ok({ ...base, outcome: "YES", noPayout: 0, basis: "resolutions.uma_price", confidence: "inferred" });
    if (rec.price === UMA_HALF) return ok({ ...base, outcome: "SPLIT_50_50", noPayout: 0.5, basis: "resolutions.uma_price", confidence: "inferred" });
    // "69" was observed on an emergency-resolved market (Amber Heard, tokens Yes 0.2 / No 0.8): a sentinel,
    // not a price. Such records are ambiguous here; /v2/tokens is authoritative.
    return err(issue(ReasonCode.RESOLUTION_AMBIGUOUS, "Unrecognised UMA price (possible manual/emergency resolution)", "error", { price: rec.price }));
  }
  return err(issue(ReasonCode.RESOLUTION_SCHEMA_UNKNOWN, "Resolved record without payouts or price", "error", { conditionId: rec.condition_id }));
}

export class DataApiClient {
  readonly http: HttpClient;
  constructor(opts: Partial<HttpClientOptions> = {}) {
    this.http = new HttpClient({ baseUrl: POLYMARKET_HOSTS.data, ...opts });
  }

  private async envelope(path: string, query: Record<string, string | number | boolean | undefined>) {
    const r = await this.http.get(path, query);
    if (!r.ok) return err(r.error);
    if (r.value.status !== 200) return err(issue(ReasonCode.HTTP_ERROR, `Data API ${path} returned ${r.value.status}`, "error", { query }));
    const e = DataEnvelopeSchema.safeParse(r.value.body);
    if (!e.success) return err(issue(ReasonCode.MARKET_SCHEMA_INVALID, "Data API envelope invalid", "error", { path }));
    return ok({ envelope: e.data, receivedAtMs: r.value.receivedAtMs });
  }

  async tokens(conditionId: string): Promise<Result<DataToken[], Issue>> {
    const r = await this.envelope("/v2/tokens", { condition: conditionId });
    if (!r.ok) return r;
    const rows = z.array(DataTokenSchema).safeParse(r.value.envelope.data ?? []);
    return rows.success ? ok(rows.data) : err(issue(ReasonCode.RESOLUTION_SCHEMA_UNKNOWN, "tokens rows invalid", "error"));
  }

  async resolutions(conditionId: string): Promise<Result<DataResolution[], Issue>> {
    const r = await this.envelope("/v2/resolutions", { condition: conditionId });
    if (!r.ok) return r;
    const rows = z.array(DataResolutionSchema).safeParse(r.value.envelope.data ?? []);
    return rows.success ? ok(rows.data) : err(issue(ReasonCode.RESOLUTION_SCHEMA_UNKNOWN, "resolution rows invalid", "error"));
  }

  /** Generic cursor pagination over a v2 list route. */
  async *paginate(path: string, query: Record<string, string | number | boolean | undefined>, maxPages = 1000): AsyncGenerator<{ rows: unknown[]; receivedAtMs: number }, Issue | null> {
    let cursor: string | null = null;
    const seen = new Set<string>();
    for (let page = 0; page < maxPages; page++) {
      const r = await this.envelope(path, cursor ? { ...query, cursor } : query);
      if (!r.ok) return r.error;
      const rows = Array.isArray(r.value.envelope.data) ? (r.value.envelope.data as unknown[]) : [];
      yield { rows, receivedAtMs: r.value.receivedAtMs };
      const next = r.value.envelope.pagination?.next_cursor ?? null;
      if (!next) return null;
      if (seen.has(next)) return issue(ReasonCode.PAGINATION_CURSOR_LOOP, "Cursor repeated", "error", { path });
      seen.add(next);
      cursor = next;
    }
    return issue(ReasonCode.PAGINATION_PAGE_LIMIT_REACHED, `maxPages=${maxPages} reached`, "warning", { path });
  }
}
