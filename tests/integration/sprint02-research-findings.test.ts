import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { expectedReturn, expectedReturnWithSplit } from "@tailedge/core";
import { parseSourceTimestamp } from "@tailedge/shared";
import {
  assessBookFreshness,
  DataResolutionSchema,
  DataTokenSchema,
  detectSplitClause,
  GammaMarketSchema,
  MARKET_WS_MAX_ASSETS_PER_SUBSCRIPTION,
  normalizeBinaryMarket,
  resolutionFromRecord,
  resolutionFromTokens,
} from "@tailedge/providers";

/** Regression tests for findings from the 2026-11-28 research runs (docs/research/*). */
const raw = (name: string): unknown => JSON.parse(readFileSync(new URL(`../fixtures/polymarket/raw/${name}.json`, import.meta.url), "utf8"));

describe("50/50 race market: 'Will China invades Taiwan before GTA VI?' (real fixtures)", () => {
  const market = normalizeBinaryMarket(GammaMarketSchema.parse(raw("gamma_market_gta_china_taiwan_split")));

  it("is flagged for resolution review because its rules contain a 50-50 clause", () => {
    expect(market.ok).toBe(true);
    if (!market.ok) return;
    expect(market.value.rulesFlags.splitClause).toBe(true);
    const w = market.value.warnings.find((x) => x.code === "RESOLUTION_SPLIT_CLAUSE");
    expect(w?.severity).toBe("warning");
    expect(String(w?.detail?.["excerpt"])).toContain("will resolve to 50-50");
  });

  it("resolved SPLIT_50_50 from tokens, and the UMA record (price 5e17) agrees", () => {
    const tokens = (raw("data_tokens_gta_china_taiwan_split") as { data: unknown[] }).data.map((t) => DataTokenSchema.parse(t));
    const cond = tokens[0]!.condition_id;
    expect(resolutionFromTokens(cond, tokens)).toMatchObject({ ok: true, value: { outcome: "SPLIT_50_50" } });
    const rec = DataResolutionSchema.parse((raw("data_resolutions_gta_china_taiwan_split") as { data: unknown[] }).data[0]);
    expect(rec.price).toBe("500000000000000000");
    const noIdx = tokens.find((t) => t.outcome === "No")!.outcome_index;
    expect(resolutionFromRecord(rec, noIdx)).toMatchObject({ ok: true, value: { outcome: "SPLIT_50_50" } });
  });

  it("a No bought at the opening 0.82 loses ~39% under the default split, although the event never happened", () => {
    // Title-only view: "China invades Taiwan" looks like a cheap No with ~22% upside.
    expect(expectedReturn(0.02, 0.82)).toBeCloseTo(0.98 / 0.82 - 1, 12);
    // Rules view: if GTA VI is not released in the window, the split is the default outcome.
    expect(expectedReturnWithSplit(0, 1, 0.82)).toBeCloseTo(0.5 / 0.82 - 1, 12);
    expect(expectedReturnWithSplit(0, 1, 0.82)).toBeLessThan(-0.39);
  });

  it("split-clause detection handles common spellings and absent text", () => {
    expect(detectSplitClause("…this market will resolve 50/50.").found).toBe(true);
    expect(detectSplitClause("resolves fifty-fifty").found).toBe(true);
    expect(detectSplitClause("resolve 50 – 50").found).toBe(true);
    expect(detectSplitClause("Over 50 seats or 500 votes").found).toBe(false);
    expect(detectSplitClause(null)).toEqual({ found: false, excerpt: null });
  });
});

describe("fractional resolutions (real fixtures)", () => {
  const load = (id: string) => {
    const tokens = (raw(`data_tokens_fractional_${id}`) as { data: unknown[] }).data.map((t) => DataTokenSchema.parse(t));
    const rec = DataResolutionSchema.parse((raw(`data_resolutions_fractional_${id}`) as { data: unknown[] }).data[0]);
    return { tokens, rec, cond: tokens[0]!.condition_id, noIdx: tokens.find((t) => t.outcome === "No")!.outcome_index };
  };

  it("Ethereum PoS (2022): tokens and CTF payout vector agree on No = 0.95549", () => {
    const { tokens, rec, cond, noIdx } = load("236507");
    expect(resolutionFromTokens(cond, tokens)).toMatchObject({ ok: true, value: { outcome: "FRACTIONAL", noPayout: 0.95549 } });
    const r = resolutionFromRecord(rec, noIdx);
    expect(r.ok && r.value?.outcome).toBe("FRACTIONAL");
    expect(r.ok && r.value?.noPayout).toBeCloseTo(0.95549, 10);
  });

  it("emergency-resolved market (2023): tokens give No = 0.8; the UMA sentinel '69' is refused, not guessed", () => {
    const { tokens, rec, cond, noIdx } = load("243546");
    expect(resolutionFromTokens(cond, tokens)).toMatchObject({ ok: true, value: { outcome: "FRACTIONAL", noPayout: 0.8 } });
    expect(rec.price).toBe("69");
    const r = resolutionFromRecord(rec, noIdx);
    expect(!r.ok && r.error.code).toBe("RESOLUTION_AMBIGUOUS");
  });
});

describe("book freshness uses confirmation time, not the provider's last-change timestamp", () => {
  const lastChange = parseSourceTimestamp("1795903144955", { unit: "ms" });
  if (!lastChange.ok) throw new Error("fixture");
  const policy = { maxUnconfirmedMs: 30_000, maxFutureSkewMs: 2_000 };

  it("a quiet book unchanged for 4.7 h but confirmed 5 s ago is CONFIRMED", () => {
    const fourPointSevenHours = 4.7 * 3_600_000;
    const received = lastChange.value.epochMs + fourPointSevenHours;
    const f = assessBookFreshness({ sourceTimestamp: lastChange.value, receivedAtMs: received }, received + 5_000, policy);
    expect(f.status).toBe("CONFIRMED");
    expect(f.sinceLastChangeMs).toBe(fourPointSevenHours + 5_000);
  });

  it("an active book not re-confirmed for 60 s is UNCONFIRMED", () => {
    const received = lastChange.value.epochMs + 100;
    const f = assessBookFreshness({ sourceTimestamp: lastChange.value, receivedAtMs: received }, received + 60_000, policy);
    expect(f.status).toBe("UNCONFIRMED");
    expect(f.issue?.code).toBe("BOOK_UNCONFIRMED");
  });

  it("a last-change time after receipt beyond skew is rejected", () => {
    const f = assessBookFreshness({ sourceTimestamp: lastChange.value, receivedAtMs: lastChange.value.epochMs - 10_000 }, lastChange.value.epochMs, policy);
    expect(f.status).toBe("FUTURE");
  });
});

describe("WebSocket subscription cap", () => {
  it("is the measured 750", () => {
    expect(MARKET_WS_MAX_ASSETS_PER_SUBSCRIPTION).toBe(750);
  });
});
