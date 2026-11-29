import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { normalizeClobBook } from "@tailedge/providers";
import { checkBasicAuth } from "../../apps/web/src/lib/auth.ts";
import { buildScannerRow, feeConfig, fmt, type StoredMarketRow } from "../../apps/web/src/lib/scanner-core.ts";

const NOW = Date.parse("2026-11-28T22:00:00Z");
const xiBook = normalizeClobBook(JSON.parse(readFileSync(new URL("../fixtures/polymarket/raw/clob_book_xi_no.json", import.meta.url), "utf8")), NOW);
if (!xiBook.ok) throw new Error("fixture");

const xi: StoredMarketRow = {
  id: "1", sourceMarketId: "559651", question: "Xi Jinping out before 2027?", slug: "xi-jinping-out-before-2027", category: "politics",
  endDate: new Date("2027-01-01T04:59:00Z"), closed: false, acceptingOrders: true, volumeUsdc: "17570245.57", liquidityUsdc: "340034.31",
  feesEnabled: true, feeRate: "0.01", feeExponent: "1", feeTakerOnly: true, splitClause: false, negRisk: false,
  book: { bids: xiBook.value.book.bids, asks: xiBook.value.book.asks, tickSize: "0.001", sourceTs: new Date(1795903144955), receivedAt: new Date(NOW - 60_000), blocking: false },
};

describe("scanner row from a real stored book (Xi Jinping No, 2026-11-28)", () => {
  it("derives executable prices from the book, never from the midpoint", () => {
    const r = buildScannerRow(xi, { nowMs: NOW });
    expect([r.bestBid, r.bestAsk, r.spread]).toEqual(["0.986", "0.987", "0.001"]);
    expect(r.vwap).toBe("0.987"); // $100 fills inside the best ask level
    expect(Number(r.allInNoPrice)).toBeCloseTo(0.987 + 0.01 * 0.987 * 0.013, 9); // + taker fee 0.01 * p(1-p)
    expect(r.breakEvenYes).toBeCloseTo(1 - Number(r.allInNoPrice), 12);
    expect(r.freshness?.status).toBe("CONFIRMED");
    // All-in ~0.98713 > 0.99? no; < 0.99 so price passes; spread 0.1 pp passes; no forecast -> unverified candidate
    expect(r.filter.status).toBe("candidate_unverified");
  });

  it("a book not re-confirmed for over 15 minutes makes the market fail with FILTER_NO_BOOK", () => {
    const r = buildScannerRow(xi, { nowMs: NOW + 20 * 60_000 });
    expect(r.freshness?.status).toBe("UNCONFIRMED");
    expect(r.filter.failures.map((f) => f.code)).toContain("FILTER_NO_BOOK");
    expect(r.allInNoPrice).not.toBeNull(); // still displayed, but it cannot qualify
  });

  it("no stored book: prices stay null and display as dashes", () => {
    const r = buildScannerRow({ ...xi, book: null }, { nowMs: NOW });
    expect([r.bestBid, r.vwap, r.allInNoPrice, r.breakEvenYes]).toEqual([null, null, null, null]);
    expect(fmt.price(r.allInNoPrice)).toBe("—");
    expect(fmt.pct(r.breakEvenYes)).toBe("—");
  });

  it("unknown fee schedule yields no all-in price and a fee failure", () => {
    expect(feeConfig({ feesEnabled: true, feeRate: null, feeExponent: "1", feeTakerOnly: true })).toEqual({ feesEnabled: null, schedule: null });
    const r = buildScannerRow({ ...xi, feesEnabled: null }, { nowMs: NOW });
    expect(r.allInNoPrice).toBeNull();
    expect(r.vwap).toBe("0.987");
    expect(r.filter.failures.map((f) => f.code)).toEqual(["FILTER_FEES_UNKNOWN"]);
  });

  it("a 50/50 clause blocks qualification", () => {
    const r = buildScannerRow({ ...xi, splitClause: true }, { nowMs: NOW });
    expect(r.filter.status).toBe("rejected");
    expect(r.filter.failures.map((f) => f.code)).toEqual(["FILTER_RULES_REVIEW_REQUIRED"]);
  });
});

describe("basic auth (fails closed)", () => {
  const cfg = { user: "marc", passwordSha256: createHash("sha256").update("correct horse").digest("hex") };
  const hdr = (u: string, p: string) => `Basic ${Buffer.from(`${u}:${p}`).toString("base64")}`;
  it("refuses everything when not configured", () => {
    expect(checkBasicAuth(hdr("marc", "correct horse"), { user: undefined, passwordSha256: undefined })).toBe("not_configured");
    expect(checkBasicAuth(hdr("marc", "x"), { user: "marc", passwordSha256: "not-a-hash" })).toBe("not_configured");
  });
  it("allows only the exact credentials", () => {
    expect(checkBasicAuth(hdr("marc", "correct horse"), cfg)).toBe("allow");
    expect(checkBasicAuth(hdr("marc", "wrong"), cfg)).toBe("challenge");
    expect(checkBasicAuth(hdr("other", "correct horse"), cfg)).toBe("challenge");
    expect(checkBasicAuth(null, cfg)).toBe("challenge");
    expect(checkBasicAuth("Bearer abc", cfg)).toBe("challenge");
    expect(checkBasicAuth(hdr("marc", "correct horse:with colon"), { ...cfg, passwordSha256: createHash("sha256").update("correct horse:with colon").digest("hex") })).toBe("allow");
  });
});

import { sensitivityGrid } from "../../apps/web/src/lib/scanner-core.ts";
import { expectedReturn } from "@tailedge/core";
describe("sensitivity grid", () => {
  it("is centred on break-even, includes the market-implied point and the certain loss, and shows losses", () => {
    const g = sensitivityGrid(0.75, 0.745);
    const qs = g.map((p) => Number(p.q.toFixed(4)));
    expect(qs).toEqual([0.0625, 0.125, 0.1875, 0.25, 0.255, 0.3125, 0.375, 0.5, 1]);
    expect(g.find((p) => p.label === "break-even")?.q).toBeCloseTo(0.25, 12);
    expect(g.find((p) => p.label === "market-implied")?.q).toBeCloseTo(0.255, 12);
    expect(g.at(-1)).toEqual({ q: 1, label: "event occurs" });
    const ers = g.map((p) => expectedReturn(p.q, 0.75));
    expect(ers.filter((x) => x < 0).length).toBeGreaterThanOrEqual(4); // losses are visible
    expect(ers.at(-1)).toBe(-1);
  });
});
