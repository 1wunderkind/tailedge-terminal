/** Research categories. Weather and crypto stay classifiable and are excluded only by filter profile. */
export const RESEARCH_CATEGORIES = [
  "geopolitics",
  "international_relations",
  "elections",
  "politics",
  "leadership",
  "economics",
  "technology",
  "science",
  "regulation",
  "corporate",
  "weather",
  "crypto",
  "other",
] as const;

export type ResearchCategory = (typeof RESEARCH_CATEGORIES)[number];

export interface OutcomeToken {
  label: string;
  /** Trimmed, lower-case label used for alignment. */
  normalizedLabel: string;
  tokenId: string;
  /** Index in the provider array. Provenance only; never assume No is a fixed index. */
  sourceIndex: number;
}

export interface BinaryMarket {
  eventId: string | null;
  marketId: string;
  conditionId: string;
  slug: string | null;
  title: string;
  description: string | null;
  resolutionRules: string | null;
  resolutionSource: string | null;
  tags: string[];
  category: ResearchCategory;
  weatherOrCryptoTagged: boolean;
  createdAtMs: number | null;
  deadlineMs: number | null;
  closedAtMs: number | null;
  yes: OutcomeToken;
  no: OutcomeToken;
  active: boolean | null;
  closed: boolean | null;
  acceptingOrders: boolean | null;
  /** Absent when the provider omitted volume. Never invented. */
  volume: number | null;
  liquidity: number | null;
  feeRate: number | null;
  feeRateStatus: "known" | "missing" | "uncertain";
  feeRateReason: string | null;
  feeType: string | null;
  clobBaseFee: number | null;
}

export interface BookLevel {
  price: number;
  size: number;
}

export interface IndependentForecast {
  /** Central Yes-event probability. Not used as the conservative edge. */
  yesProbability: number;
  /** Lower Yes probability. */
  lower: number;
  /** Upper Yes probability. Conservative for a No buyer. */
  upper: number;
  modelId: string;
  /** Source forecast time in epoch milliseconds. Required. */
  forecastTimestampMs: number;
  evidenceIds: readonly string[];
}

export const RESEARCH_NOTIONALS_USD = [25, 100, 500, 1_000, 5_000, 10_000] as const;

export interface ResearchFilterProfile {
  version: number;
  name: string;
  minNoPrice: number;
  maxNoPrice: number;
  minDurationDays: number;
  maxDurationDays: number;
  minVolumeUsd: number;
  maxSpread: number;
  minProbabilityEdge: number;
  minAnnualizedExpectedReturn: number;
}

/** Provisional, unvalidated research defaults from the approved baseline. */
export const PROVISIONAL_FILTER_V1: ResearchFilterProfile = {
  version: 1,
  name: "provisional-v1",
  minNoPrice: 0.75,
  maxNoPrice: 0.99,
  minDurationDays: 7,
  maxDurationDays: 365,
  minVolumeUsd: 10_000,
  maxSpread: 0.02,
  minProbabilityEdge: 0.02,
  minAnnualizedExpectedReturn: 0.15,
};
