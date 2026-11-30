import { issue, ReasonCode, type Issue } from "./reasons.ts";
import { err, ok, type Result } from "./result.ts";

/**
 * Strict source-timestamp handling.
 *
 * Principles (docs/EXPANDED_MASTER_MANDATE.md section 10):
 * - Never substitute the current time for an unknown source timestamp.
 * - Never guess a unit or a time zone silently.
 * - Distinguish source, receipt, insertion, forecast and resolution times.
 */

export type TimestampPrecision = "millisecond" | "second" | "date";

export interface SourceTimestamp {
  /** Epoch milliseconds, UTC. */
  readonly epochMs: number;
  /** Precision actually present in the source value. */
  readonly precision: TimestampPrecision;
  /** Original value as received, retained for provenance. */
  readonly raw: string | number;
}

export type EpochUnit = "s" | "ms";

export interface ParseTimestampOptions {
  /**
   * Required unit for numeric values. When omitted, only unambiguous digit
   * lengths are accepted (10 digits = seconds, 13 digits = milliseconds).
   */
  readonly unit?: EpochUnit;
  /** Accept date-only values such as "2027-01-01" (interpreted as 00:00 UTC). Default false. */
  readonly allowDateOnly?: boolean;
  /** Lower plausibility bound. Default 2015-01-01T00:00:00Z. */
  readonly minEpochMs?: number;
  /** Upper plausibility bound. Default 2100-01-01T00:00:00Z. */
  readonly maxEpochMs?: number;
}

const DEFAULT_MIN = Date.UTC(2015, 0, 1);
const DEFAULT_MAX = Date.UTC(2100, 0, 1);

// ISO-8601 / RFC 3339 with an explicit zone: Z or +hh:mm / +hhmm / +hh.
// Also accepts the space separator used by some Gamma fields ("2020-11-02 16:31:01+00").
const ZONED_DATETIME =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,9})?)?(Z|[+-]\d{2}(?::?\d{2})?)$/i;
const NAIVE_DATETIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?$/;
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DIGITS = /^\d+$/;

function fail(code: ReasonCode, message: string, raw: unknown): Result<SourceTimestamp, Issue> {
  return err(issue(code, message, "error", { raw: typeof raw === "string" || typeof raw === "number" ? raw : String(raw) }));
}

function checkRange(
  epochMs: number,
  precision: TimestampPrecision,
  raw: string | number,
  opts: ParseTimestampOptions,
): Result<SourceTimestamp, Issue> {
  const min = opts.minEpochMs ?? DEFAULT_MIN;
  const max = opts.maxEpochMs ?? DEFAULT_MAX;
  if (!Number.isFinite(epochMs)) return fail(ReasonCode.TIMESTAMP_UNPARSEABLE, "Timestamp is not finite", raw);
  if (epochMs < min || epochMs > max) {
    return fail(ReasonCode.TIMESTAMP_OUT_OF_RANGE, "Timestamp outside plausible range", raw);
  }
  return ok({ epochMs, precision, raw });
}

function parseEpoch(digits: string, raw: string | number, opts: ParseTimestampOptions): Result<SourceTimestamp, Issue> {
  let unit: EpochUnit | undefined = opts.unit;
  if (unit === undefined) {
    if (digits.length === 13) unit = "ms";
    else if (digits.length === 10) unit = "s";
    else return fail(ReasonCode.TIMESTAMP_AMBIGUOUS_UNIT, `Cannot infer epoch unit from ${digits.length} digits`, raw);
  }
  const n = Number(digits);
  if (!Number.isSafeInteger(n)) return fail(ReasonCode.TIMESTAMP_UNPARSEABLE, "Epoch value not a safe integer", raw);
  return checkRange(unit === "ms" ? n : n * 1000, unit === "ms" ? "millisecond" : "second", raw, opts);
}

function validCalendar(y: number, m: number, d: number): boolean {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** Parse a timestamp received from an external source. Missing values are errors, never "now". */
export function parseSourceTimestamp(input: unknown, opts: ParseTimestampOptions = {}): Result<SourceTimestamp, Issue> {
  if (input === null || input === undefined || input === "") {
    return fail(ReasonCode.TIMESTAMP_MISSING, "Source timestamp missing", String(input));
  }
  if (typeof input === "number") {
    if (!Number.isInteger(input) || input < 0) return fail(ReasonCode.TIMESTAMP_UNPARSEABLE, "Numeric timestamp must be a non-negative integer", input);
    return parseEpoch(String(input), input, opts);
  }
  if (typeof input !== "string") return fail(ReasonCode.TIMESTAMP_UNPARSEABLE, `Unsupported timestamp type ${typeof input}`, input);

  const s = input.trim();
  if (DIGITS.test(s)) return parseEpoch(s, input, opts);

  const z = ZONED_DATETIME.exec(s);
  if (z) {
    const [, y, mo, d, h, mi, sec, , zone] = z;
    if (!validCalendar(Number(y), Number(mo), Number(d)) || Number(h) > 23 || Number(mi) > 59 || Number(sec ?? 0) > 59) {
      return fail(ReasonCode.TIMESTAMP_UNPARSEABLE, "Invalid calendar date/time", input);
    }
    // Normalise "+00" / "+0000" to "+00:00" so Date.parse is well-defined.
    let normalized = s.replace(" ", "T");
    if (zone && zone.toUpperCase() !== "Z") {
      const sign = zone[0];
      const digits = zone.slice(1).replace(":", "");
      const hh = digits.slice(0, 2);
      const mm = digits.length > 2 ? digits.slice(2, 4) : "00";
      normalized = normalized.slice(0, normalized.length - zone.length) + `${sign}${hh}:${mm}`;
    }
    // Truncate sub-millisecond fractions, which Date.parse handles inconsistently.
    normalized = normalized.replace(/(\.\d{3})\d+/, "$1");
    const ms = Date.parse(normalized);
    if (Number.isNaN(ms)) return fail(ReasonCode.TIMESTAMP_UNPARSEABLE, "Unparseable datetime", input);
    return checkRange(ms, "millisecond", input, opts);
  }
  if (NAIVE_DATETIME.test(s)) {
    return fail(ReasonCode.TIMESTAMP_AMBIGUOUS_TIMEZONE, "Datetime has no time zone designator", input);
  }
  const dOnly = DATE_ONLY.exec(s);
  if (dOnly) {
    if (!opts.allowDateOnly) return fail(ReasonCode.TIMESTAMP_AMBIGUOUS_TIMEZONE, "Date-only value not permitted here", input);
    const [, y, mo, d] = dOnly;
    if (!validCalendar(Number(y), Number(mo), Number(d))) return fail(ReasonCode.TIMESTAMP_UNPARSEABLE, "Invalid calendar date", input);
    return checkRange(Date.UTC(Number(y), Number(mo) - 1, Number(d)), "date", input, opts);
  }
  return fail(ReasonCode.TIMESTAMP_UNPARSEABLE, "Unrecognised timestamp format", input);
}

export type FreshnessStatus = "FRESH" | "STALE" | "FUTURE";

export interface FreshnessAssessment {
  readonly status: FreshnessStatus;
  /** receivedAt - source time, in ms. Negative when the source is ahead of the local clock. */
  readonly ageMs: number;
  readonly issue?: Issue;
}

export interface FreshnessPolicy {
  /** Maximum permitted age of the source observation at receipt. */
  readonly maxAgeMs: number;
  /** Tolerated clock skew when the source appears to be ahead of local time. */
  readonly maxFutureSkewMs: number;
}

/**
 * Assess data freshness from a *parsed* source timestamp and the local
 * receipt time. There is intentionally no overload accepting a missing
 * source timestamp: callers must handle TIMESTAMP_MISSING explicitly.
 */
export function assessFreshness(source: SourceTimestamp, receivedAtMs: number, policy: FreshnessPolicy): FreshnessAssessment {
  const ageMs = receivedAtMs - source.epochMs;
  if (ageMs < -policy.maxFutureSkewMs) {
    return { status: "FUTURE", ageMs, issue: issue(ReasonCode.TIMESTAMP_IN_FUTURE, "Source timestamp ahead of local clock beyond tolerance", "error", { ageMs }) };
  }
  if (ageMs > policy.maxAgeMs) {
    return { status: "STALE", ageMs, issue: issue(ReasonCode.DATA_STALE, "Observation older than freshness policy", "error", { ageMs, maxAgeMs: policy.maxAgeMs }) };
  }
  return { status: "FRESH", ageMs };
}
