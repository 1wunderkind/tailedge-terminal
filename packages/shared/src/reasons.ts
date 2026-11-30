/**
 * Stable reason codes. These are persisted (blocked signals, rejected
 * markets, data-quality issues), so existing values must never be renamed.
 * Add new codes; deprecate old ones in docs/DATA_QUALITY.md.
 */
export const ReasonCode = {
  // Timestamps and freshness
  TIMESTAMP_MISSING: "TIMESTAMP_MISSING",
  TIMESTAMP_UNPARSEABLE: "TIMESTAMP_UNPARSEABLE",
  TIMESTAMP_AMBIGUOUS_UNIT: "TIMESTAMP_AMBIGUOUS_UNIT",
  TIMESTAMP_AMBIGUOUS_TIMEZONE: "TIMESTAMP_AMBIGUOUS_TIMEZONE",
  TIMESTAMP_OUT_OF_RANGE: "TIMESTAMP_OUT_OF_RANGE",
  TIMESTAMP_IN_FUTURE: "TIMESTAMP_IN_FUTURE",
  DATA_STALE: "DATA_STALE",

  // Market structure
  MARKET_SCHEMA_INVALID: "MARKET_SCHEMA_INVALID",
  MARKET_VERSION_UNSUPPORTED: "MARKET_VERSION_UNSUPPORTED",
  MARKET_NOT_BINARY: "MARKET_NOT_BINARY",
  MARKET_NOT_YES_NO: "MARKET_NOT_YES_NO",
  MARKET_OUTCOME_LABELS_DUPLICATED: "MARKET_OUTCOME_LABELS_DUPLICATED",
  MARKET_ASSET_IDS_MISSING: "MARKET_ASSET_IDS_MISSING",
  MARKET_ASSET_IDS_MISALIGNED: "MARKET_ASSET_IDS_MISALIGNED",
  MARKET_ASSET_IDS_DUPLICATED: "MARKET_ASSET_IDS_DUPLICATED",
  MARKET_CONDITION_ID_MISSING: "MARKET_CONDITION_ID_MISSING",
  MARKET_END_DATE_MISSING: "MARKET_END_DATE_MISSING",
  MARKET_FEE_SCHEDULE_UNKNOWN: "MARKET_FEE_SCHEDULE_UNKNOWN",
  /** Another stored market already has this condition id. */
  MARKET_CONDITION_ID_CONFLICT: "MARKET_CONDITION_ID_CONFLICT",

  // Order books
  BOOK_EMPTY: "BOOK_EMPTY",
  BOOK_SIDE_EMPTY: "BOOK_SIDE_EMPTY",
  BOOK_CROSSED: "BOOK_CROSSED",
  BOOK_LOCKED: "BOOK_LOCKED",
  BOOK_LEVEL_INVALID: "BOOK_LEVEL_INVALID",
  BOOK_DUPLICATE_PRICE_LEVEL: "BOOK_DUPLICATE_PRICE_LEVEL",
  BOOK_OFF_TICK: "BOOK_OFF_TICK",
  BOOK_NOT_FOUND: "BOOK_NOT_FOUND",
  BOOK_ASSET_MISMATCH: "BOOK_ASSET_MISMATCH",

  // Execution
  INSUFFICIENT_LIQUIDITY: "INSUFFICIENT_LIQUIDITY",

  // Resolution
  RESOLUTION_SCHEMA_UNKNOWN: "RESOLUTION_SCHEMA_UNKNOWN",
  RESOLUTION_AMBIGUOUS: "RESOLUTION_AMBIGUOUS",
  /** Rules text contains a 50/50 resolution clause. Requires review: it may be an edge case or the default outcome. */
  RESOLUTION_SPLIT_CLAUSE: "RESOLUTION_SPLIT_CLAUSE",

  // Freshness of maintained books
  BOOK_UNCONFIRMED: "BOOK_UNCONFIRMED",

  // Research filter (deterministic, price/structure based; mandate section 12)
  FILTER_NOT_TRADING: "FILTER_NOT_TRADING",
  FILTER_NO_PRICE_OUT_OF_RANGE: "FILTER_NO_PRICE_OUT_OF_RANGE",
  FILTER_DURATION_OUT_OF_RANGE: "FILTER_DURATION_OUT_OF_RANGE",
  FILTER_VOLUME_BELOW_MIN: "FILTER_VOLUME_BELOW_MIN",
  FILTER_SPREAD_TOO_WIDE: "FILTER_SPREAD_TOO_WIDE",
  FILTER_NO_BOOK: "FILTER_NO_BOOK",
  FILTER_CATEGORY_EXCLUDED: "FILTER_CATEGORY_EXCLUDED",
  /** Rules need human review (e.g. a 50/50 clause) before the market can qualify. */
  FILTER_RULES_REVIEW_REQUIRED: "FILTER_RULES_REVIEW_REQUIRED",
  FILTER_FEES_UNKNOWN: "FILTER_FEES_UNKNOWN",
  /** No independent probability forecast: the market can be a research candidate, never a verified opportunity. */
  FILTER_NO_FORECAST: "FILTER_NO_FORECAST",

  // Transport
  HTTP_ERROR: "HTTP_ERROR",
  HTTP_RETRIES_EXHAUSTED: "HTTP_RETRIES_EXHAUSTED",
  PAGINATION_CURSOR_LOOP: "PAGINATION_CURSOR_LOOP",
  PAGINATION_PAGE_LIMIT_REACHED: "PAGINATION_PAGE_LIMIT_REACHED",
} as const;

export type ReasonCode = (typeof ReasonCode)[keyof typeof ReasonCode];

export interface Issue {
  readonly code: ReasonCode;
  readonly message: string;
  /** Severity "error" blocks use of the record; "warning" is recorded but not blocking. */
  readonly severity: "error" | "warning";
  readonly detail?: Readonly<Record<string, unknown>>;
}

export const issue = (
  code: ReasonCode,
  message: string,
  severity: Issue["severity"] = "error",
  detail?: Record<string, unknown>,
): Issue => (detail === undefined ? { code, message, severity } : { code, message, severity, detail });

export const hasBlockingIssue = (issues: readonly Issue[]): boolean =>
  issues.some((i) => i.severity === "error");
