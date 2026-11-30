export type TimestampPrecision = "instant" | "date";

export type ParsedTimestamp =
  | { ok: true; epochMs: number; precision: TimestampPrecision }
  | { ok: false; reason: "missing_source_timestamp" | "invalid_source_timestamp" };

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const INSTANT =
  /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d+)?)(Z|[+-]\d{2}(?::?\d{2})?)?$/;

/**
 * Parse a provider timestamp. Missing and unparseable values stay missing.
 * This function does not read the clock.
 */
export function parseSourceTimestamp(value: unknown): ParsedTimestamp {
  if (value === null || value === undefined) return { ok: false, reason: "missing_source_timestamp" };
  if (typeof value === "string" && value.trim() === "") {
    return { ok: false, reason: "missing_source_timestamp" };
  }
  if (typeof value === "number") return fromNumeric(value);
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) return fromNumeric(Number(trimmed));
    const dateOnly = DATE_ONLY.exec(trimmed);
    if (dateOnly) {
      const epochMs = Date.parse(`${trimmed}T00:00:00Z`);
      if (!Number.isFinite(epochMs)) return { ok: false, reason: "invalid_source_timestamp" };
      return { ok: true, epochMs, precision: "date" };
    }
    const instant = INSTANT.exec(trimmed);
    if (instant) {
      const date = instant[1];
      const time = instant[2];
      const zone = instant[3] ?? "Z";
      const normalizedZone = zone === "Z" ? "Z" : zone.length === 3 ? `${zone}:00` : zone;
      const epochMs = Date.parse(`${date}T${time}${normalizedZone}`);
      if (!Number.isFinite(epochMs)) return { ok: false, reason: "invalid_source_timestamp" };
      return { ok: true, epochMs, precision: "instant" };
    }
    return { ok: false, reason: "invalid_source_timestamp" };
  }
  return { ok: false, reason: "invalid_source_timestamp" };
}

function fromNumeric(value: number): ParsedTimestamp {
  if (!Number.isFinite(value) || value <= 0) return { ok: false, reason: "invalid_source_timestamp" };
  if (value >= 1e12 && value < 1e15) return { ok: true, epochMs: Math.trunc(value), precision: "instant" };
  if (value >= 1e9 && value < 1e12) {
    return { ok: true, epochMs: Math.trunc(value * 1000), precision: "instant" };
  }
  return { ok: false, reason: "invalid_source_timestamp" };
}

export type Freshness =
  | { fresh: true; ageMs: number }
  | {
      fresh: false;
      reason: "missing_source_timestamp" | "date_precision" | "stale" | "source_in_future" | "invalid_clock";
      ageMs: number | null;
    };

/**
 * Compare an already-parsed source instant with an explicit receipt time.
 * `receivedAtMs` is supplied by the caller. A missing source does not become `receivedAtMs`.
 */
export function assessFreshness(
  source: ParsedTimestamp,
  receivedAtMs: number,
  maxAgeMs: number,
  futureSkewMs = 120_000,
): Freshness {
  if (!Number.isFinite(receivedAtMs) || !Number.isFinite(maxAgeMs) || maxAgeMs < 0) {
    return { fresh: false, reason: "invalid_clock", ageMs: null };
  }
  if (!source.ok) return { fresh: false, reason: "missing_source_timestamp", ageMs: null };
  if (source.precision !== "instant") return { fresh: false, reason: "date_precision", ageMs: null };
  const ageMs = receivedAtMs - source.epochMs;
  if (ageMs < -futureSkewMs) return { fresh: false, reason: "source_in_future", ageMs };
  if (ageMs > maxAgeMs) return { fresh: false, reason: "stale", ageMs };
  return { fresh: true, ageMs };
}
