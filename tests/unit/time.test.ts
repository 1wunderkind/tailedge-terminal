import { describe, expect, it } from "vitest";
import { assessFreshness, parseSourceTimestamp } from "@tailedge/shared";

const code = (v: unknown, o = {}) => {
  const r = parseSourceTimestamp(v, o);
  return r.ok ? "OK" : r.error.code;
};

describe("strict source timestamp parsing", () => {
  it("parses formats observed in live Polymarket payloads", () => {
    // CLOB book timestamp: epoch ms string
    const a = parseSourceTimestamp("1795903144955");
    expect(a.ok && a.value.epochMs).toBe(1795903144955);
    expect(a.ok && a.value.precision).toBe("millisecond");
    // Data API prices-history: epoch seconds number
    const b = parseSourceTimestamp(1751587200);
    expect(b.ok && b.value.epochMs).toBe(1751587200000);
    expect(b.ok && b.value.precision).toBe("second");
    // Gamma ISO with Z and fractional seconds
    const c = parseSourceTimestamp("2020-10-02T16:10:01.467Z");
    expect(c.ok && c.value.epochMs).toBe(Date.UTC(2020, 9, 2, 16, 10, 1, 467));
    // Gamma closedTime: space separator and "+00" offset
    const d = parseSourceTimestamp("2020-11-02 16:31:01+00");
    expect(d.ok && d.value.epochMs).toBe(Date.UTC(2020, 10, 2, 16, 31, 1));
    // Microsecond fractions (clarification txTimestamp)
    const e = parseSourceTimestamp("2026-09-25T18:53:01.335415Z");
    expect(e.ok && e.value.epochMs).toBe(Date.UTC(2026, 8, 25, 18, 53, 1, 335));
    // Explicit non-UTC offset
    const f = parseSourceTimestamp("2026-01-01T05:00:00+05:00");
    expect(f.ok && f.value.epochMs).toBe(Date.UTC(2026, 0, 1, 0, 0, 0));
  });

  it("never substitutes now for missing values", () => {
    expect(code(null)).toBe("TIMESTAMP_MISSING");
    expect(code(undefined)).toBe("TIMESTAMP_MISSING");
    expect(code("")).toBe("TIMESTAMP_MISSING");
  });

  it("refuses to guess units or time zones", () => {
    expect(code("17959031449")).toBe("TIMESTAMP_AMBIGUOUS_UNIT"); // 11 digits
    expect(code("17959031449", { unit: "s" })).toBe("TIMESTAMP_OUT_OF_RANGE");
    expect(code("2026-11-28T10:00:00")).toBe("TIMESTAMP_AMBIGUOUS_TIMEZONE");
    expect(code("2027-01-01")).toBe("TIMESTAMP_AMBIGUOUS_TIMEZONE");
    const d = parseSourceTimestamp("2027-01-01", { allowDateOnly: true });
    expect(d.ok && d.value.precision).toBe("date");
  });

  it("rejects malformed and implausible values", () => {
    expect(code("2026-02-30T00:00:00Z")).toBe("TIMESTAMP_UNPARSEABLE");
    expect(code("yesterday")).toBe("TIMESTAMP_UNPARSEABLE");
    expect(code(1.5)).toBe("TIMESTAMP_UNPARSEABLE");
    expect(code({})).toBe("TIMESTAMP_UNPARSEABLE");
    expect(code("0000000000")).toBe("TIMESTAMP_OUT_OF_RANGE");
  });
});

describe("freshness", () => {
  const src = parseSourceTimestamp("1795903144955");
  if (!src.ok) throw new Error("fixture");
  const policy = { maxAgeMs: 30_000, maxFutureSkewMs: 2_000 };
  it("classifies fresh, stale and future observations", () => {
    expect(assessFreshness(src.value, 1795903144955 + 5_000, policy).status).toBe("FRESH");
    const stale = assessFreshness(src.value, 1795903144955 + 60_000, policy);
    expect(stale.status).toBe("STALE");
    expect(stale.issue?.code).toBe("DATA_STALE");
    expect(assessFreshness(src.value, 1795903144955 - 1_000, policy).status).toBe("FRESH");
    expect(assessFreshness(src.value, 1795903144955 - 10_000, policy).status).toBe("FUTURE");
  });
});
