import { describe, expect, it } from "vitest";
import { PROVISIONAL_FILTER_V1, type BinaryMarket } from "@tailedge/shared";
import {
  assessConcentration,
  checkImplication,
  checkMutuallyExclusive,
  claimJob,
  dedupeById,
  identifyBinaryTokens,
  nextCursorStep,
  normalizeBook,
  qualifiedSignal,
  screenMarket,
  vwapAtResearchNotionals,
  vwapForNotional,
} from "@tailedge/core";

describe("No-token identification", () => {
  it("aligns labels with token ids when No is first", () => {
    const aligned = identifyBinaryTokens(["No", "Yes"], ["no-token", "yes-token"]);
    expect(aligned.ok).toBe(true);
    if (!aligned.ok) return;
    expect(aligned.no).toMatchObject({ tokenId: "no-token", sourceIndex: 0 });
    expect(aligned.yes).toMatchObject({ tokenId: "yes-token", sourceIndex: 1 });
  });

  it("aligns the opposite order and trims labels", () => {
    const aligned = identifyBinaryTokens('[" yes "," no "]', '["yes-token","no-token"]');
    expect(aligned.ok).toBe(true);
    if (!aligned.ok) return;
    expect(aligned.no.tokenId).toBe("no-token");
    expect(aligned.no.sourceIndex).toBe(1);
  });

  it("rejects ambiguous structures", () => {
    expect(identifyBinaryTokens(["Yes", "Yes"], ["a", "b"]).ok).toBe(false);
    expect(identifyBinaryTokens(["Up", "Down"], ["a", "b"]).ok).toBe(false);
    expect(identifyBinaryTokens(["Yes", "No", "Draw"], ["a", "b", "c"]).ok).toBe(false);
    expect(identifyBinaryTokens(["Yes", "No"], ["a"]).ok).toBe(false);
    expect(identifyBinaryTokens(["Yes", "No"], ["a", "a"]).ok).toBe(false);
    expect(identifyBinaryTokens(null, ["a", "b"])).toEqual({ ok: false, reason: "missing_outcomes" });
  });
});

describe("pagination", () => {
  it("drops duplicate market ids and keeps the first copy", () => {
    const result = dedupeById([{ marketId: "1" }, { marketId: "2" }, { marketId: "1" }], (item) => item.marketId);
    expect(result.items.map((item) => item.marketId)).toEqual(["1", "2"]);
    expect(result.duplicateIds).toEqual(["1"]);
  });

  it("stops on a repeated cursor", () => {
    expect(nextCursorStep(null, new Set())).toEqual({ action: "stop", reason: "end" });
    expect(nextCursorStep("cursor-a", new Set(["cursor-a"]))).toEqual({ action: "stop", reason: "repeated_cursor" });
    expect(nextCursorStep("cursor-b", new Set(["cursor-a"]))).toEqual({ action: "continue", cursor: "cursor-b" });
  });
});

describe("order books and VWAP", () => {
  const receivedAtMs = 1_796_042_484_775;

  it("sorts bids high-to-low and asks low-to-high", () => {
    const book = normalizeBook({
      tokenId: "token",
      bids: [
        { price: "0.001", size: "10" },
        { price: "0.015", size: "4" },
      ],
      asks: [
        { price: "0.999", size: "8" },
        { price: "0.017", size: "3" },
      ],
      sourceTimestamp: "1796042484775",
      receivedAtMs,
      maxAgeMs: 10_000,
    });
    expect(book.ok).toBe(true);
    if (!book.ok) return;
    expect(book.bestBid).toBe(0.015);
    expect(book.bestAsk).toBe(0.017);
    expect(book.spread).toBeCloseTo(0.002, 10);
    expect(book.bids[0]?.price).toBe(0.015);
    expect(book.asks[0]?.price).toBe(0.017);
  });

  it("rejects empty timestamps, crossed books, and invalid levels", () => {
    expect(
      normalizeBook({ tokenId: "token", bids: [], asks: [], sourceTimestamp: null, receivedAtMs }).ok,
    ).toBe(false);
    const crossed = normalizeBook({
      tokenId: "token",
      bids: [{ price: "0.60", size: "1" }],
      asks: [{ price: "0.40", size: "1" }],
      sourceTimestamp: receivedAtMs,
      receivedAtMs,
    });
    expect(crossed).toMatchObject({ ok: false, reason: "crossed_book" });
    const invalid = normalizeBook({
      tokenId: "token",
      bids: [{ price: "0", size: "1" }],
      asks: [],
      sourceTimestamp: receivedAtMs,
      receivedAtMs,
    });
    expect(invalid).toMatchObject({ ok: false, reason: "invalid_level" });
    const empty = normalizeBook({
      tokenId: "token",
      bids: [],
      asks: [],
      sourceTimestamp: receivedAtMs,
      receivedAtMs,
    });
    expect(empty).toMatchObject({ ok: true, quality: "empty", bestBid: null, bestAsk: null });
  });

  it("walks asks for buys and bids for exits, including partial fills", () => {
    const asks = [
      { price: 0.8, size: 100 },
      { price: 0.82, size: 100 },
    ];
    const buy = vwapForNotional(asks, "buy", 100);
    expect(buy.ok).toBe(true);
    if (!buy.ok) return;
    const expectedShares = 100 + 20 / 0.82;
    expect(buy.result.liquiditySufficient).toBe(true);
    expect(buy.result.filledShares).toBeCloseTo(expectedShares, 8);
    expect(buy.result.vwap).toBeCloseTo(100 / expectedShares, 8);
    expect(buy.result.worstPrice).toBe(0.82);
    expect(buy.result.levelsConsumed).toBe(2);

    const partial = vwapForNotional(asks, "buy", 10_000);
    expect(partial.ok).toBe(true);
    if (!partial.ok) return;
    expect(partial.result.liquiditySufficient).toBe(false);
    expect(partial.result.filledNotional).toBeCloseTo(162, 8);
    expect(partial.result.vwap).toBeCloseTo(0.81, 8);

    const exit = vwapForNotional(
      [
        { price: 0.7, size: 50 },
        { price: 0.8, size: 50 },
      ],
      "sell",
      10,
    );
    expect(exit.ok).toBe(true);
    if (!exit.ok) return;
    expect(exit.result.worstPrice).toBe(0.8);
    expect(exit.result.liquiditySufficient).toBe(true);

    const empty = vwapForNotional([], "buy", 25);
    expect(empty.ok).toBe(true);
    if (!empty.ok) return;
    expect(empty.result.vwap).toBeNull();
    expect(empty.result.filledShares).toBe(0);
    expect(empty.result.liquiditySufficient).toBe(false);
    expect(vwapForNotional(asks, "buy", 0)).toEqual({ ok: false, reason: "non_positive_notional" });
    expect(vwapAtResearchNotionals(asks, "buy")).toHaveLength(6);
  });
});

describe("screening, concentration, and structure", () => {
  const market = {
    marketId: "m1",
    category: "politics",
    weatherOrCryptoTagged: false,
    volume: 20_000,
    deadlineMs: 1_800_000_000_000,
    resolutionRules: "Resolves from the cited official source.",
    feeRate: 0,
    feeRateStatus: "known",
  } satisfies Pick<
    BinaryMarket,
    "marketId" | "category" | "weatherOrCryptoTagged" | "volume" | "deadlineMs" | "resolutionRules" | "feeRate" | "feeRateStatus"
  >;

  it("keeps a price candidate unverified until an independent forecast exists", () => {
    const screened = screenMarket({
      market,
      executableNoPrice: 0.9,
      spread: 0.01,
      liquiditySufficient: true,
      bookFresh: true,
      asOfMs: market.deadlineMs - 100 * 86_400_000,
      forecast: null,
      profile: PROVISIONAL_FILTER_V1,
    });
    expect(screened.priceCandidate).toBe(true);
    expect(screened.verifiedOpportunity).toBe(false);
    expect(screened.reasons).toContain("missing_independent_forecast");
  });

  it("does not treat missing volume as zero", () => {
    const screened = screenMarket({
      market: { ...market, volume: null },
      executableNoPrice: 0.9,
      spread: 0.01,
      liquiditySufficient: true,
      bookFresh: true,
      asOfMs: market.deadlineMs - 100 * 86_400_000,
      forecast: null,
      profile: PROVISIONAL_FILTER_V1,
    });
    expect(screened.reasons).toContain("missing_volume");
    expect(screened.priceCandidate).toBe(false);
  });

  it("requires evidence and a positive conservative edge for a verified signal", () => {
    const asOfMs = market.deadlineMs - 100 * 86_400_000;
    const verified = screenMarket({
      market,
      executableNoPrice: 0.9,
      spread: 0.01,
      liquiditySufficient: true,
      bookFresh: true,
      asOfMs,
      forecast: {
        yesProbability: 0.01,
        lower: 0.005,
        upper: 0.02,
        modelId: "test",
        forecastTimestampMs: asOfMs,
        evidenceIds: ["source-1"],
      },
      profile: PROVISIONAL_FILTER_V1,
    });
    expect(verified.verifiedOpportunity).toBe(true);
    expect(qualifiedSignal({
      bookValid: true,
      bookFresh: false,
      resolutionRulesKnown: true,
      forecastEvidencePresent: true,
      conservativeExpectedReturn: 0.1,
      liquiditySufficient: true,
      concentrationOk: true,
      feeKnown: true,
    }).qualified).toBe(false);
  });

  it("fails concentration checks closed when NAV is missing", () => {
    expect(
      assessConcentration({
        navMicro: null,
        cashMicro: 1n,
        positions: [],
        maxPositionFraction: 0.03,
        maxClusterFraction: 0.1,
        minCashFraction: 0.2,
      }),
    ).toEqual({ ok: false, reason: "missing_nav" });
    const checked = assessConcentration({
      navMicro: 100_000_000n,
      cashMicro: 10_000_000n,
      positions: [{ id: "m", clusterId: "c", valueMicro: 4_000_000n }],
      maxPositionFraction: 0.03,
      maxClusterFraction: 0.1,
      minCashFraction: 0.2,
    });
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(checked.violations.map((item) => item.code).sort()).toEqual(["cash_reserve", "position_limit"]);
  });

  it("checks implication and exhaustive sets only when every probability is present", () => {
    expect(checkImplication(null, 0.2)).toEqual({ ok: false, reason: "missing_probability" });
    expect(checkImplication(0.4, 0.3)).toMatchObject({ ok: true, holds: false });
    expect(checkMutuallyExclusive([0.7, 0.4], false)).toMatchObject({ ok: true, holds: false });
    expect(checkMutuallyExclusive([0.4, 0.6], true)).toMatchObject({ ok: true, holds: true });
    expect(checkMutuallyExclusive([0.4, null], true)).toEqual({ ok: false, reason: "missing_probability" });
  });

  it("does not steal a live job lease", () => {
    expect(claimJob({ id: "job", lockedBy: "other", lockedUntilMs: 5_000 }, "worker", 1_000, 1_000)).toEqual({
      ok: false,
      reason: "locked",
    });
    const claimed = claimJob({ id: "job", lockedBy: null, lockedUntilMs: null }, "worker", 1_000, 1_000);
    expect(claimed).toMatchObject({ ok: true, job: { lockedBy: "worker", lockedUntilMs: 2_000 } });
  });
});
