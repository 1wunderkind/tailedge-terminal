import { classifyTags, type BinaryMarket } from "@tailedge/shared";
import { dedupeById, identifyBinaryTokens, nextCursorStep, parseSourceTimestamp } from "@tailedge/core";
import { z } from "zod";
import { ProviderHttpError, readJson } from "./http.js";
import { resolveResearchFeeRate } from "@tailedge/core";

const KeysetSchema = z.object({
  markets: z.array(z.unknown()),
  next_cursor: z.string().nullable().optional(),
});

export interface GammaClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface DiscoveryRejection {
  marketId: string | null;
  reason: string;
}

export interface DiscoveryResult {
  markets: BinaryMarket[];
  rejected: DiscoveryRejection[];
  pages: number;
  duplicateIds: string[];
  stopReason: "end" | "max_pages" | "repeated_cursor";
}

export class GammaClient {
  readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: GammaClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? "https://gamma-api.polymarket.com").replace(/\/$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async listMarketsKeyset(query: { closed?: "true" | "false" | "any"; limit: number; afterCursor?: string | null; tagId?: string }): Promise<{ markets: unknown[]; nextCursor: string | null }> {
    const params = new URLSearchParams();
    params.set("limit", String(query.limit));
    if (query.closed) params.set("closed", query.closed);
    if (query.tagId) params.set("tag_id", query.tagId);
    if (query.afterCursor) params.set("after_cursor", query.afterCursor);
    if ([...params.keys()].includes("offset")) {
      throw new Error("offset is not sent to keyset endpoints");
    }
    const url = `${this.baseUrl}/markets/keyset?${params.toString()}`;
    const response = await readJson(this.fetchImpl, url);
    if (response.status !== 200) {
      throw new ProviderHttpError(response.status, url, JSON.stringify(response.body).slice(0, 300));
    }
    const parsed = KeysetSchema.safeParse(response.body);
    if (!parsed.success) throw new ProviderHttpError(response.status, url, "keyset response failed validation");
    return { markets: parsed.data.markets, nextCursor: parsed.data.next_cursor ?? null };
  }

  async discoverBinaryMarkets(options: { closed?: "true" | "false" | "any"; pageSize?: number; maxPages?: number; tagId?: string } = {}): Promise<DiscoveryResult> {
    const pageSize = options.pageSize ?? 100;
    const maxPages = options.maxPages ?? 5;
    const accepted: BinaryMarket[] = [];
    const rejected: DiscoveryRejection[] = [];
    const seenCursors = new Set<string>();
    let cursor: string | null = null;
    let pages = 0;
    let stopReason: DiscoveryResult["stopReason"] = "end";
    while (pages < maxPages) {
      const page = await this.listMarketsKeyset({
        closed: options.closed ?? "false",
        limit: pageSize,
        afterCursor: cursor,
        ...(options.tagId ? { tagId: options.tagId } : {}),
      });
      pages += 1;
      for (const raw of page.markets) {
        const parsed = parseGammaMarket(raw);
        if (parsed.ok) accepted.push(parsed.market);
        else rejected.push({ marketId: parsed.marketId, reason: parsed.reason });
      }
      const step = nextCursorStep(page.nextCursor, seenCursors);
      if (step.action === "stop") {
        stopReason = step.reason === "repeated_cursor" ? "repeated_cursor" : "end";
        break;
      }
      seenCursors.add(step.cursor);
      cursor = step.cursor;
      if (pages >= maxPages) stopReason = "max_pages";
    }
    const deduped = dedupeById(accepted, (market) => market.marketId);
    return { markets: deduped.items, rejected, pages, duplicateIds: deduped.duplicateIds, stopReason };
  }
}

export function parseGammaMarket(input: unknown): { ok: true; market: BinaryMarket } | { ok: false; marketId: string | null; reason: string } {
  if (!input || typeof input !== "object") return { ok: false, marketId: null, reason: "market_not_object" };
  const record = input as Record<string, unknown>;
  const marketId = scalarString(record.id);
  if (!marketId) return { ok: false, marketId: null, reason: "missing_market_id" };
  const conditionId = scalarString(record.conditionId);
  if (!conditionId) return { ok: false, marketId, reason: "missing_condition_id" };
  const title = scalarString(record.question);
  if (!title) return { ok: false, marketId, reason: "missing_title" };
  const tokens = identifyBinaryTokens(record.outcomes, record.clobTokenIds);
  if (!tokens.ok) return { ok: false, marketId, reason: tokens.reason };
  const volume = optionalDecimal(record.volume);
  if (volume.invalid) return { ok: false, marketId, reason: "invalid_volume" };
  const liquidity = optionalDecimal(record.liquidity);
  if (liquidity.invalid) return { ok: false, marketId, reason: "invalid_liquidity" };
  const description = blankToNull(scalarString(record.description));
  const event = firstEvent(record.events);
  const classification = classifyTags(event?.tags ?? []);
  const fee = readFee(record);
  const created = optionalInstant(record.createdAt);
  if (created.invalid) return { ok: false, marketId, reason: "invalid_created_at" };
  const deadline = optionalInstant(record.endDate);
  if (deadline.invalid) return { ok: false, marketId, reason: "invalid_deadline" };
  const closedAt = optionalInstant(record.closedTime);
  if (closedAt.invalid) return { ok: false, marketId, reason: "invalid_closed_time" };
  return {
    ok: true,
    market: {
      eventId: event?.id ?? null,
      marketId,
      conditionId,
      slug: blankToNull(scalarString(record.slug)),
      title,
      description,
      resolutionRules: description,
      resolutionSource: blankToNull(scalarString(record.resolutionSource)),
      tags: classification.tags,
      category: classification.category,
      weatherOrCryptoTagged: classification.weatherOrCryptoTagged,
      createdAtMs: created.epochMs,
      deadlineMs: deadline.epochMs,
      closedAtMs: closedAt.epochMs,
      yes: tokens.yes,
      no: tokens.no,
      active: optionalBoolean(record.active),
      closed: optionalBoolean(record.closed),
      acceptingOrders: optionalBoolean(record.acceptingOrders),
      volume: volume.value,
      liquidity: liquidity.value,
      feeRate: fee.feeRate,
      feeRateStatus: fee.status,
      feeRateReason: fee.reason,
      feeType: blankToNull(scalarString(record.feeType)),
      clobBaseFee: fee.clobBaseFee,
    },
  };
}

function readFee(record: Record<string, unknown>): { status: "known" | "missing" | "uncertain"; feeRate: number | null; reason: string | null; clobBaseFee: number | null } {
  const schedule = record.feeSchedule;
  let gammaRate: number | null = null;
  if (schedule !== null && schedule !== undefined) {
    if (typeof schedule !== "object") return { status: "uncertain", feeRate: null, reason: "invalid_fee_schedule", clobBaseFee: null };
    const rate = (schedule as Record<string, unknown>).rate;
    if (typeof rate !== "number" || !Number.isFinite(rate)) {
      return { status: "uncertain", feeRate: null, reason: "invalid_fee_schedule", clobBaseFee: null };
    }
    gammaRate = rate;
  }
  const taker = record.takerBaseFee;
  const clobBaseFee = typeof taker === "number" && Number.isFinite(taker) ? taker : null;
  if (record.feesEnabled === false) {
    const rateDisagrees = gammaRate !== null && gammaRate !== 0;
    const feeDisagrees = clobBaseFee !== null && clobBaseFee !== 0;
    if (rateDisagrees || feeDisagrees) {
      return { status: "uncertain", feeRate: null, reason: "fees_disabled_disagrees_with_rate", clobBaseFee };
    }
    return { status: "known", feeRate: 0, reason: "fees_disabled", clobBaseFee };
  }
  const resolved = resolveResearchFeeRate({ gammaRate, clobBaseFeeBps: clobBaseFee });
  return { status: resolved.status, feeRate: resolved.feeRate, reason: resolved.status === "known" ? null : resolved.reason, clobBaseFee };
}

function firstEvent(value: unknown): { id: string | null; tags: { slug?: string | null; label?: string | null }[] } | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const event = value[0];
  if (!event || typeof event !== "object") return null;
  const record = event as Record<string, unknown>;
  const tags = Array.isArray(record.tags) ? record.tags.filter((tag): tag is { slug?: string | null; label?: string | null } => !!tag && typeof tag === "object") : [];
  return { id: scalarString(record.id), tags };
}

function optionalInstant(value: unknown): { invalid: boolean; epochMs: number | null } {
  if (value === null || value === undefined || value === "") return { invalid: false, epochMs: null };
  const parsed = parseSourceTimestamp(value);
  if (!parsed.ok) return { invalid: true, epochMs: null };
  return { invalid: false, epochMs: parsed.epochMs };
}

function optionalDecimal(value: unknown): { invalid: boolean; value: number | null } {
  if (value === null || value === undefined || value === "") return { invalid: false, value: null };
  if (typeof value === "number") return Number.isFinite(value) ? { invalid: false, value } : { invalid: true, value: null };
  if (typeof value === "string" && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value.trim())) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? { invalid: false, value: parsed } : { invalid: true, value: null };
  }
  return { invalid: true, value: null };
}

function optionalBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function scalarString(value: unknown): string | null {
  if (typeof value === "string" && value.trim() !== "") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function blankToNull(value: string | null): string | null {
  return value && value.trim() !== "" ? value : null;
}
