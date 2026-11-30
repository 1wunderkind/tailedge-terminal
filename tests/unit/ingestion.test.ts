import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { chooseExecutableBook, coverageFromHistory, matchReportedRewards, normalizeBook, summarizeActivity } from "@tailedge/core";
import { heartbeatFrame, onMarketFrame, parseGammaMarket, reconnectFrame, subscriptionFrame } from "@tailedge/providers";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/polymarket");

describe("fees", () => {
  it("keeps a disabled fee at zero and a conflicting schedule uncertain", () => {
    const disabled = parseGammaMarket({
      id: "567621",
      conditionId: "0xabc",
      question: "Will China invade Taiwan by end of 2026?",
      outcomes: '["Yes","No"]',
      clobTokenIds: '["yes-token","no-token"]',
      feesEnabled: false,
    });
    expect(disabled.ok).toBe(true);
    if (disabled.ok) {
      expect(disabled.market.feeRateStatus).toBe("known");
      expect(disabled.market.feeRate).toBe(0);
      expect(disabled.market.feeRateReason).toBe("fees_disabled");
    }
    const conflict = parseGammaMarket({
      id: "559652",
      conditionId: "0xdef",
      question: "Nomination",
      outcomes: '["Yes","No"]',
      clobTokenIds: '["yes-token","no-token"]',
      feesEnabled: true,
      feeSchedule: { rate: 0.05, exponent: 1, takerOnly: true, rebateRate: 0.25 },
      takerBaseFee: 1000,
      feeType: "politics_elections_fees",
    });
    expect(conflict.ok).toBe(true);
    if (conflict.ok) expect(conflict.market.feeRateStatus).toBe("uncertain");
  });
});

describe("activity rewards", () => {
  it("does not treat the published 6557 figure as yield or reward", () => {
    const summary = JSON.parse(readFileSync(join(fixtures, "momom-activity-summary.json"), "utf8")) as {
      hasMore: boolean;
      byType: Record<string, { count: number; usdc: number }>;
    };
    expect(summary.hasMore).toBe(false);
    const totals = summarizeActivity([
      { type: "YIELD", usdcSize: summary.byType.YIELD?.usdc ?? null },
      { type: "REWARD", usdcSize: summary.byType.REWARD?.usdc ?? null },
    ]);
    const match = matchReportedRewards(totals.byType, 6557);
    expect(match.matched).toBe(false);
    if (!match.matched) {
      expect(match.yieldUsdc).toBeCloseTo(6597.793, 3);
      expect(match.rewardUsdc).toBeCloseTo(230.1286, 4);
    }
    const missing = summarizeActivity([{ type: "REWARD", usdcSize: null }]);
    expect(missing.byType.REWARD?.usdc).toBeNull();
    expect(missing.byType.REWARD?.missingUsdc).toBe(1);
  });
});

describe("price history coverage", () => {
  it("keeps an empty history empty and does not convert a failure into zero", () => {
    const empty = coverageFromHistory({ year: "2020", marketId: "12", tokenId: "token", points: [] });
    expect(empty).toMatchObject({ ok: true, historyCount: 0, firstTimestamp: null, empty: true });
    expect(coverageFromHistory({ year: "2024", marketId: "240379", tokenId: "token", points: null })).toEqual({
      ok: false,
      reason: "history_unavailable",
    });
  });
});

describe("websocket repair", () => {
  it("resubscribes with the opening frame and replaces a stale book with REST", () => {
    const tokens = ["token-1"];
    expect(reconnectFrame(tokens)).toBe(subscriptionFrame(tokens));
    expect(heartbeatFrame()).toBe("PING");
    const fixture = JSON.parse(readFileSync(join(fixtures, "clob-book.json"), "utf8")) as { body: { timestamp: string } };
    const receivedAt = Number(fixture.body.timestamp) + 60_000;
    const frame = onMarketFrame(JSON.stringify([fixture.body]), receivedAt, 1_000);
    expect(frame.signals).toEqual([]);
    expect(frame.reconcile).toBe(true);
    const rest = normalizeBook({
      tokenId: "token-1",
      bids: [{ price: "0.40", size: "5" }],
      asks: [{ price: "0.41", size: "5" }],
      sourceTimestamp: receivedAt,
      receivedAtMs: receivedAt,
      maxAgeMs: 1_000,
    });
    const stale = frame.rejected[0] ?? null;
    expect(chooseExecutableBook(stale, rest)).toEqual(rest.ok ? rest : null);
    expect(chooseExecutableBook(stale, null)).toBeNull();
  });
});
