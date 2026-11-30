import { issue, parseSourceTimestamp, ReasonCode, type Issue, type SourceTimestamp } from "@tailedge/shared";
import { err, ok, type Result } from "@tailedge/shared";
import type { MarketFeeConfig } from "@tailedge/core";
import type { GammaMarket } from "./gamma.ts";

/**
 * Binary Yes/No market normalisation.
 *
 * Rules (mandate sections 11 and 16):
 * - The No outcome is identified from the outcome LABEL, and its asset id is
 *   taken from the SAME INDEX of the identifier array. We never assume index 1 is No,
 *   even though Polymarket documents index 0 = YES, index 1 = NO for binary markets.
 * - Protocol version selects the identifier array: v1 -> clobTokenIds (CTF token ids),
 *   v2 -> positionIds. Both may be populated, so presence never selects the protocol
 *   (docs.polymarket.com/market-data/market-details, "Market Outcomes").
 * - Unsupported or ambiguous structures are REJECTED with explicit reason codes.
 * - Missing values stay null. Nothing is defaulted to zero.
 */

export type ProtocolVersion = "v1" | "v2";
export type AssetIdKind = "clobTokenId" | "positionId";

export interface OutcomeAsset {
  readonly label: string;
  readonly index: number;
  readonly assetId: string;
  /** Gamma indicative outcome price (display only, never executable). */
  readonly indicativePrice: number | null;
}

export interface BinaryMarket {
  readonly source: "polymarket.gamma";
  readonly marketId: string;
  readonly conditionId: string;
  readonly questionId: string | null;
  readonly slug: string | null;
  readonly question: string | null;
  readonly description: string | null;
  readonly resolutionSource: string | null;
  readonly eventIds: readonly string[];
  readonly protocolVersion: ProtocolVersion;
  readonly assetIdKind: AssetIdKind;
  readonly yes: OutcomeAsset;
  readonly no: OutcomeAsset;
  readonly negRisk: boolean | null;
  readonly status: {
    readonly active: boolean | null;
    readonly closed: boolean | null;
    readonly archived: boolean | null;
    readonly acceptingOrders: boolean | null;
    readonly enableOrderBook: boolean | null;
    readonly restricted: boolean | null;
  };
  readonly timing: {
    readonly createdAt: SourceTimestamp | null;
    readonly startDate: SourceTimestamp | null;
    readonly endDate: SourceTimestamp | null;
    readonly closedTime: SourceTimestamp | null;
  };
  readonly fees: MarketFeeConfig;
  readonly feeType: string | null;
  readonly tickSize: number | null;
  readonly minOrderSizeUsdc: number | null;
  /** Gamma indicative quotes for the YES outcome (display only). */
  readonly indicativeYes: { readonly bestBid: number | null; readonly bestAsk: number | null; readonly lastTrade: number | null };
  readonly volumeUsdc: number | null;
  readonly liquidityUsdc: number | null;
  /** Machine-detected features of the rules text. Detection is heuristic; human review decides. */
  readonly rulesFlags: { readonly splitClause: boolean };
  /** Non-blocking data-quality warnings. */
  readonly warnings: readonly Issue[];
}

function parseJsonArray(v: string | string[] | null | undefined): string[] | null {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) return v;
  try {
    const parsed: unknown = JSON.parse(v);
    if (Array.isArray(parsed) && parsed.every((x) => typeof x === "string")) return parsed as string[];
    return null;
  } catch {
    return null;
  }
}

/**
 * 50/50 ("split") clause detection in rules text.
 * Finding (2026-11-28): 10,478 of 78,855 open Yes/No markets (13.3%) contain such a clause. Most are
 * edge cases (cancelled games, missing data), but in "X before Y" race markets the split is the DEFAULT
 * outcome: e.g. "Will China invade Taiwan before GTA VI?" resolved 50-50 on 2026-08-01 and its No token,
 * bought at 0.82, redeemed at 0.50. A detected clause is a warning that forces resolution review;
 * the regex cannot tell an edge case from a default outcome.
 */
const SPLIT_CLAUSE = /50\s*[-/–]\s*50|fifty[- ]fifty/i;
export function detectSplitClause(description: string | null): { found: boolean; excerpt: string | null } {
  if (!description) return { found: false, excerpt: null };
  const m = SPLIT_CLAUSE.exec(description);
  if (!m) return { found: false, excerpt: null };
  return { found: true, excerpt: description.slice(Math.max(0, m.index - 160), m.index + m[0].length + 20).replace(/\s+/g, " ").trim() };
}

function toNumOrNull(v: number | string | null | undefined): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function ts(raw: string | null | undefined, field: string, warnings: Issue[], allowDateOnly = false): SourceTimestamp | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const r = parseSourceTimestamp(raw, { allowDateOnly });
  if (!r.ok) {
    warnings.push(issue(r.error.code, `${field}: ${r.error.message}`, "warning", { field, raw }));
    return null;
  }
  return r.value;
}

export function normalizeBinaryMarket(m: GammaMarket): Result<BinaryMarket, Issue[]> {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];

  const version = m.version ?? null;
  if (version !== "v1" && version !== "v2") {
    return err([issue(ReasonCode.MARKET_VERSION_UNSUPPORTED, `Unsupported market version ${String(version)}`, "error", { version })]);
  }
  if (!m.conditionId) errors.push(issue(ReasonCode.MARKET_CONDITION_ID_MISSING, "conditionId missing"));

  const labels = parseJsonArray(m.outcomes);
  if (!labels) return err([...errors, issue(ReasonCode.MARKET_SCHEMA_INVALID, "outcomes missing or not a JSON string array")]);
  if (labels.length !== 2) return err([...errors, issue(ReasonCode.MARKET_NOT_BINARY, `Expected 2 outcomes, got ${labels.length}`, "error", { labels })]);

  const norm = labels.map((l) => l.trim().toLowerCase());
  const yesIdx = norm.indexOf("yes");
  const noIdx = norm.indexOf("no");
  if (yesIdx === -1 || noIdx === -1) {
    return err([...errors, issue(ReasonCode.MARKET_NOT_YES_NO, "Outcomes are not exactly Yes/No", "error", { labels })]);
  }
  if (norm.lastIndexOf("yes") !== yesIdx || norm.lastIndexOf("no") !== noIdx) {
    return err([...errors, issue(ReasonCode.MARKET_OUTCOME_LABELS_DUPLICATED, "Duplicate outcome labels", "error", { labels })]);
  }

  const assetIdKind: AssetIdKind = version === "v2" ? "positionId" : "clobTokenId";
  const ids = version === "v2" ? (m.positionIds ?? null) : parseJsonArray(m.clobTokenIds);
  if (!ids || ids.length === 0) {
    return err([...errors, issue(ReasonCode.MARKET_ASSET_IDS_MISSING, `${assetIdKind} array missing (ids not yet available)`, "error", { version })]);
  }
  if (ids.length !== labels.length) {
    return err([...errors, issue(ReasonCode.MARKET_ASSET_IDS_MISALIGNED, "Identifier array length differs from outcomes", "error", { ids: ids.length, labels: labels.length })]);
  }
  if (ids.some((x) => !/^\d+$/.test(x))) {
    return err([...errors, issue(ReasonCode.MARKET_ASSET_IDS_MISALIGNED, "Identifier is not a decimal integer string", "error")]);
  }
  if (new Set(ids).size !== ids.length) {
    return err([...errors, issue(ReasonCode.MARKET_ASSET_IDS_DUPLICATED, "Yes and No share an identifier", "error")]);
  }
  if (errors.length) return err(errors);

  const prices = parseJsonArray(m.outcomePrices);
  const priceAt = (i: number): number | null => (prices && prices.length === labels.length ? toNumOrNull(prices[i]) : null);

  const endDate = ts(m.endDate, "endDate", warnings);
  if (endDate === null) warnings.push(issue(ReasonCode.MARKET_END_DATE_MISSING, "endDate missing or unparseable", "warning"));

  let fees: MarketFeeConfig;
  if (m.feesEnabled === true && m.feeSchedule) {
    fees = { feesEnabled: true, schedule: { rate: m.feeSchedule.rate, exponent: m.feeSchedule.exponent, takerOnly: m.feeSchedule.takerOnly } };
  } else if (m.feesEnabled === false) {
    fees = { feesEnabled: false, schedule: null };
  } else {
    fees = { feesEnabled: null, schedule: null };
    warnings.push(issue(ReasonCode.MARKET_FEE_SCHEDULE_UNKNOWN, "Fee configuration unknown; qualified signals must be blocked", "warning", { feesEnabled: m.feesEnabled ?? null }));
  }

  const split = detectSplitClause(m.description ?? null);
  if (split.found) {
    warnings.push(issue(ReasonCode.RESOLUTION_SPLIT_CLAUSE, "Rules contain a 50/50 resolution clause; review before qualifying", "warning", { excerpt: split.excerpt }));
  }

  const yesId = ids[yesIdx]!;
  const noId = ids[noIdx]!;
  return ok({
    source: "polymarket.gamma",
    marketId: m.id,
    conditionId: m.conditionId!,
    questionId: m.questionID ?? null,
    slug: m.slug ?? null,
    question: m.question ?? null,
    description: m.description ?? null,
    resolutionSource: m.resolutionSource ? m.resolutionSource : null,
    eventIds: (m.events ?? []).map((e) => e.id),
    protocolVersion: version,
    assetIdKind,
    yes: { label: labels[yesIdx]!, index: yesIdx, assetId: yesId, indicativePrice: priceAt(yesIdx) },
    no: { label: labels[noIdx]!, index: noIdx, assetId: noId, indicativePrice: priceAt(noIdx) },
    negRisk: m.negRisk ?? null,
    status: {
      active: m.active ?? null,
      closed: m.closed ?? null,
      archived: m.archived ?? null,
      acceptingOrders: m.acceptingOrders ?? null,
      enableOrderBook: m.enableOrderBook ?? null,
      restricted: m.restricted ?? null,
    },
    timing: {
      createdAt: ts(m.createdAt, "createdAt", warnings),
      startDate: ts(m.startDate, "startDate", warnings),
      endDate,
      closedTime: ts(m.closedTime, "closedTime", warnings),
    },
    fees,
    feeType: m.feeType ?? null,
    tickSize: m.orderPriceMinTickSize ?? null,
    minOrderSizeUsdc: m.orderMinSize ?? null,
    indicativeYes: { bestBid: toNumOrNull(m.bestBid), bestAsk: toNumOrNull(m.bestAsk), lastTrade: toNumOrNull(m.lastTradePrice) },
    volumeUsdc: m.volumeNum ?? null,
    liquidityUsdc: m.liquidityNum ?? null,
    rulesFlags: { splitClause: split.found },
    warnings,
  });
}

/** Coarse category from Polymarket's fee classification. Provisional; tag-based classification is Phase 1 backlog. */
export function feeTypeCategory(feeType: string | null): string {
  if (!feeType) return "unknown";
  if (feeType.startsWith("sports")) return "sports";
  if (feeType.startsWith("crypto")) return "crypto";
  if (feeType === "politics_elections_fees") return "elections";
  if (feeType === "politics_fees") return "politics";
  if (feeType.startsWith("finance")) return "finance";
  // zero_fees is NOT a geopolitics proxy: on 2026-11-28 it also covered ~470 GPU rental-price markets.
  if (feeType === "zero_fees") return "fee_free (unclassified)";
  return feeType.replace(/_fees?$/, "");
}
