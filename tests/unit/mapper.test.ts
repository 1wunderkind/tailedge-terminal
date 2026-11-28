import { describe, expect, it } from "vitest";
import { GammaMarketSchema, normalizeBinaryMarket, resolutionFromRecord, resolutionFromTokens, type DataToken } from "@tailedge/providers";

const base = GammaMarketSchema.parse({
  id: "1",
  question: "Will X happen before 2027?",
  conditionId: "0xabc",
  version: "v1",
  outcomes: '["Yes", "No"]',
  outcomePrices: '["0.08", "0.92"]',
  clobTokenIds: '["111", "222"]',
  positionIds: ["333", "444"],
  endDate: "2027-01-01T04:59:00Z",
  feesEnabled: false,
  active: true,
  closed: false,
});

const codes = (r: ReturnType<typeof normalizeBinaryMarket>) => (r.ok ? [] : r.error.map((e) => e.code));

describe("binary market normalisation", () => {
  it("uses clobTokenIds for v1 even when positionIds is also populated", () => {
    const r = normalizeBinaryMarket(base);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.assetIdKind).toBe("clobTokenId");
    expect(r.value.no.assetId).toBe("222");
    expect(r.value.yes.assetId).toBe("111");
    expect(r.value.no.indicativePrice).toBe(0.92);
    expect(r.value.fees).toEqual({ feesEnabled: false, schedule: null });
  });

  it("uses positionIds for v2", () => {
    const r = normalizeBinaryMarket({ ...base, version: "v2", clobTokenIds: null });
    expect(r.ok && r.value.assetIdKind).toBe("positionId");
    expect(r.ok && r.value.no.assetId).toBe("444");
  });

  it("aligns the No token by label, not by a fixed index", () => {
    const r = normalizeBinaryMarket({ ...base, outcomes: '["No", "Yes"]', outcomePrices: '["0.92", "0.08"]' });
    expect(r.ok && r.value.no.assetId).toBe("111");
    expect(r.ok && r.value.no.index).toBe(0);
    expect(r.ok && r.value.no.indicativePrice).toBe(0.92);
  });

  it("rejects unsupported structures with explicit reasons", () => {
    expect(codes(normalizeBinaryMarket({ ...base, version: "v3" }))).toEqual(["MARKET_VERSION_UNSUPPORTED"]);
    expect(codes(normalizeBinaryMarket({ ...base, version: null }))).toEqual(["MARKET_VERSION_UNSUPPORTED"]);
    expect(codes(normalizeBinaryMarket({ ...base, outcomes: '["Over", "Under"]' }))).toEqual(["MARKET_NOT_YES_NO"]);
    expect(codes(normalizeBinaryMarket({ ...base, outcomes: '["Yes", "No", "Maybe"]', clobTokenIds: '["1","2","3"]' }))).toEqual(["MARKET_NOT_BINARY"]);
    expect(codes(normalizeBinaryMarket({ ...base, outcomes: '["Yes", "yes"]' }))).toEqual(["MARKET_NOT_YES_NO"]);
    expect(codes(normalizeBinaryMarket({ ...base, clobTokenIds: null }))).toEqual(["MARKET_ASSET_IDS_MISSING"]);
    expect(codes(normalizeBinaryMarket({ ...base, clobTokenIds: '["111"]' }))).toEqual(["MARKET_ASSET_IDS_MISALIGNED"]);
    expect(codes(normalizeBinaryMarket({ ...base, clobTokenIds: '["111", "111"]' }))).toEqual(["MARKET_ASSET_IDS_DUPLICATED"]);
    expect(codes(normalizeBinaryMarket({ ...base, clobTokenIds: "not json" }))).toEqual(["MARKET_ASSET_IDS_MISSING"]);
    expect(codes(normalizeBinaryMarket({ ...base, outcomes: "garbage" }))).toEqual(["MARKET_SCHEMA_INVALID"]);
    expect(codes(normalizeBinaryMarket({ ...base, conditionId: null }))).toContain("MARKET_CONDITION_ID_MISSING");
  });

  it("keeps missing values as null and records warnings instead of defaulting", () => {
    const r = normalizeBinaryMarket({ ...base, endDate: null, feesEnabled: null, outcomePrices: null });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.timing.endDate).toBeNull();
    expect(r.value.no.indicativePrice).toBeNull();
    expect(r.value.fees.feesEnabled).toBeNull();
    expect(r.value.warnings.map((w) => w.code).sort()).toEqual(["MARKET_END_DATE_MISSING", "MARKET_FEE_SCHEDULE_UNKNOWN"]);
  });
});

const tok = (o: Partial<DataToken>): DataToken => ({ token_id: "t", condition_id: "c", outcome_index: 0, outcome: "Yes", resolved: true, final_price: 0, ...o });

describe("resolution normalisation", () => {
  it("reads the outcome from the No-labelled token", () => {
    const r = resolutionFromTokens("c", [tok({ outcome: "Yes", final_price: 0 }), tok({ token_id: "n", outcome: "No", outcome_index: 1, final_price: 1 })]);
    expect(r.ok && r.value?.outcome).toBe("NO");
    const y = resolutionFromTokens("c", [tok({ outcome: "Yes", final_price: 1 }), tok({ outcome: "No", final_price: 0 })]);
    expect(y.ok && y.value?.outcome).toBe("YES");
    const s = resolutionFromTokens("c", [tok({ outcome: "Yes", final_price: 0.5 }), tok({ outcome: "No", final_price: 0.5 })]);
    expect(s.ok && s.value?.outcome).toBe("SPLIT_50_50");
  });

  it("leaves unresolved markets unresolved and flags anomalies", () => {
    const u = resolutionFromTokens("c", [tok({ resolved: false }), tok({ outcome: "No", resolved: false })]);
    expect(u.ok && u.value).toBeNull();
    // A valid fractional payout vector is represented, not rejected
    const frac = resolutionFromTokens("c", [tok({ final_price: 0.3 }), tok({ outcome: "No", final_price: 0.7 })]);
    expect(frac).toMatchObject({ ok: true, value: { outcome: "FRACTIONAL", noPayout: 0.7 } });
    // Payouts that do not sum to 1 (or lie outside [0,1]) are ambiguous
    const bad = resolutionFromTokens("c", [tok({ final_price: 0.3 }), tok({ outcome: "No", final_price: 0.3 })]);
    expect(!bad.ok && bad.error.code).toBe("RESOLUTION_AMBIGUOUS");
    const neg = resolutionFromTokens("c", [tok({ final_price: 1.2 }), tok({ outcome: "No", final_price: -0.2 })]);
    expect(neg.ok).toBe(false);
    const one = resolutionFromTokens("c", [tok({})]);
    expect(!one.ok && one.error.code).toBe("RESOLUTION_SCHEMA_UNKNOWN");
  });

  it("maps payout vectors via the label-aligned No index", () => {
    const rec = { condition_id: "c", status: "resolved", payouts: [0, 1000000] };
    expect(resolutionFromRecord(rec, 1)).toMatchObject({ ok: true, value: { outcome: "NO", confidence: "documented" } });
    expect(resolutionFromRecord(rec, 0)).toMatchObject({ ok: true, value: { outcome: "YES" } });
    expect(resolutionFromRecord({ ...rec, payouts: [1, 1] }, 1)).toMatchObject({ ok: true, value: { outcome: "SPLIT_50_50", noPayout: 0.5 } });
    expect(resolutionFromRecord({ ...rec, payouts: [900000, 100000] }, 1)).toMatchObject({ ok: true, value: { outcome: "FRACTIONAL", noPayout: 0.1 } });
    expect(resolutionFromRecord({ ...rec, payouts: [0, 0] }, 1).ok).toBe(false);
  });

  it("marks UMA price mapping as inferred", () => {
    expect(resolutionFromRecord({ condition_id: "c", status: "resolved", price: "0" }, 1)).toMatchObject({ ok: true, value: { outcome: "NO", confidence: "inferred" } });
    expect(resolutionFromRecord({ condition_id: "c", status: "resolved", price: "69" }, 1).ok).toBe(false);
    expect(resolutionFromRecord({ condition_id: "c", status: "proposed", price: "0" }, 1)).toEqual({ ok: true, value: null });
  });
});

import { structuralHash } from "@tailedge/database";
describe("structural hash", () => {
  it("ignores volatile trading fields but not structural ones", () => {
    const base = { id: "1", question: "Q", closed: false, bestBid: 0.1, volume24hr: 5, outcomePrices: '["0.1","0.9"]', events: [{ id: "e", volume: 1 }] };
    const ticked = { ...base, bestBid: 0.2, volume24hr: 9, outcomePrices: '["0.2","0.8"]', events: [{ id: "e", volume: 2 }] };
    expect(structuralHash(ticked)).toBe(structuralHash(base));
    expect(structuralHash({ ...base, closed: true })).not.toBe(structuralHash(base));
    expect(structuralHash({ ...base, question: "Q2" })).not.toBe(structuralHash(base));
    // key order does not matter
    expect(structuralHash({ question: "Q", id: "1", closed: false })).toBe(structuralHash({ id: "1", closed: false, question: "Q" }));
  });
});
