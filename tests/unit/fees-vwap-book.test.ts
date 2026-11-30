import { describe, expect, it } from "vitest";
import Decimal from "decimal.js";
import { assessBook, executionLadder, feeForFill, feePerShare, sortLevels, topOfBook, walkBook, type MarketFeeConfig, type OrderBook } from "@tailedge/core";

const fee05: MarketFeeConfig = { feesEnabled: true, schedule: { rate: 0.05, exponent: 1, takerOnly: true } };
const fee01: MarketFeeConfig = { feesEnabled: true, schedule: { rate: 0.01, exponent: 1, takerOnly: true } };
const free: MarketFeeConfig = { feesEnabled: false, schedule: null };

describe("Polymarket taker fees", () => {
  // Values from the 100-share fee tables at docs.polymarket.com/trading/fees (2026-11-28)
  it.each([
    [0.5, fee05, "1.25"],
    [0.9, fee05, "0.45"],
    [0.99, fee05, "0.0495"], // table rounds to $0.05
    [0.5, fee01, "0.25"],
    [0.9, fee01, "0.09"],
    [0.3, fee05, "1.05"],
  ])("100 shares at %s", (p, cfg, expected) => {
    expect(feeForFill(100, p, cfg).toString()).toBe(expected);
  });

  it("fee is symmetric around 0.5", () => {
    expect(feePerShare("0.3", fee05).equals(feePerShare("0.7", fee05))).toBe(true);
  });

  it("fee-free markets (e.g. geopolitics) charge nothing", () => {
    expect(feeForFill(1000, 0.9, free).toString()).toBe("0");
  });

  it("makers pay nothing on takerOnly schedules", () => {
    expect(feePerShare(0.5, fee05, "maker").toString()).toBe("0");
  });

  it("unknown fee configuration throws rather than assuming zero", () => {
    expect(() => feePerShare(0.5, { feesEnabled: null, schedule: null })).toThrow();
    expect(() => feePerShare(0.5, { feesEnabled: true, schedule: null })).toThrow();
  });
});

const book: OrderBook = {
  assetId: "1",
  // provider order deliberately scrambled; sortLevels must restore best-first
  bids: sortLevels([{ price: "0.85", size: "300" }, { price: "0.89", size: "50" }, { price: "0.88", size: "100" }], "bids"),
  asks: sortLevels([{ price: "0.95", size: "1000" }, { price: "0.90", size: "100" }, { price: "0.92", size: "200" }], "asks"),
  tickSize: "0.01",
};

describe("order-book normalisation and quality", () => {
  it("sorts best-first", () => {
    expect(book.bids.map((l) => l.price)).toEqual(["0.89", "0.88", "0.85"]);
    expect(book.asks.map((l) => l.price)).toEqual(["0.90", "0.92", "0.95"]);
  });

  it("computes top of book exactly; midpoint is display-only", () => {
    expect(topOfBook(book)).toEqual({ bestBid: "0.89", bestAsk: "0.90", midpoint: "0.895", spread: "0.01" });
  });

  it("flags a clean book with no issues", () => {
    expect(assessBook(book)).toEqual([]);
  });

  it("detects crossed, locked, empty, invalid, duplicate and off-tick books", () => {
    const codes = (b: OrderBook) => assessBook(b).map((i) => i.code);
    expect(codes({ ...book, bids: [{ price: "0.91", size: "1" }] })).toContain("BOOK_CROSSED");
    expect(codes({ ...book, bids: [{ price: "0.90", size: "1" }] })).toContain("BOOK_LOCKED");
    expect(codes({ assetId: "1", bids: [], asks: [], tickSize: null })).toEqual(["BOOK_EMPTY"]);
    expect(codes({ ...book, asks: [] })).toContain("BOOK_SIDE_EMPTY");
    expect(codes({ ...book, asks: [{ price: "1.2", size: "1" }] })).toContain("BOOK_LEVEL_INVALID");
    expect(codes({ ...book, asks: [{ price: "0.92", size: "0" }] })).toContain("BOOK_LEVEL_INVALID");
    expect(codes({ ...book, asks: [{ price: "abc", size: "1" }] })).toContain("BOOK_LEVEL_INVALID");
    expect(codes({ ...book, asks: [{ price: "0.92", size: "1" }, { price: "0.92", size: "2" }] })).toContain("BOOK_DUPLICATE_PRICE_LEVEL");
    expect(codes({ ...book, asks: [{ price: "0.925", size: "1" }] })).toContain("BOOK_OFF_TICK");
    expect(codes({ ...book, asks: [{ price: "0.95", size: "1" }, { price: "0.92", size: "1" }] })).toContain("BOOK_LEVEL_INVALID");
  });
});

describe("VWAP book walking", () => {
  it("buys a share target across levels", () => {
    // 100 @ 0.90 + 100 @ 0.92 = 182 -> VWAP 0.91
    const e = walkBook(book, "BUY", { kind: "shares", shares: 200 });
    expect(e.filledShares).toBe("200");
    expect(e.notional).toBe("182");
    expect(e.vwap).toBe("0.91");
    expect(e.worstPrice).toBe("0.92");
    expect(e.levelsConsumed).toBe(2);
    expect(e.insufficientLiquidity).toBe(false);
    expect(e.fees).toBeNull(); // fees unknown when not supplied - never assumed zero
    expect(e.allInPricePerShare).toBeNull();
  });

  it("buys a notional target without exceeding it", () => {
    // 90 + 184 = 274; remaining 226 / 0.95 = 237.894736 (rounded down)
    const e = walkBook(book, "BUY", { kind: "notional", usdc: 500 });
    expect(new Decimal(e.notional).lte(500)).toBe(true);
    expect(e.filledShares).toBe("537.894736");
    expect(e.notional).toBe("499.9999992");
    expect(e.insufficientLiquidity).toBe(false);
    expect(e.levelsConsumed).toBe(3);
  });

  it("reports insufficient liquidity and the unfilled remainder", () => {
    const e = walkBook(book, "BUY", { kind: "shares", shares: 2000 });
    expect(e.filledShares).toBe("1300");
    expect(e.insufficientLiquidity).toBe(true);
    expect(e.unfilled).toBe("700");
    expect(e.availableShares).toBe("1300");
    expect(e.availableNotional).toBe("1224"); // 90 + 184 + 950
  });

  it("sells into bids, best (highest) first", () => {
    const e = walkBook(book, "SELL", { kind: "shares", shares: 100 });
    // 50 @ 0.89 + 50 @ 0.88 = 88.5
    expect(e.notional).toBe("88.5");
    expect(e.vwap).toBe("0.885");
  });

  it("adds per-level taker fees to the all-in price (BUY) and subtracts them (SELL)", () => {
    const buy = walkBook(book, "BUY", { kind: "shares", shares: 200 }, { fees: fee05 });
    // fees: 100*0.05*0.9*0.1 = 0.45 ; 100*0.05*0.92*0.08 = 0.368 ; total 0.818
    expect(buy.fees).toBe("0.818");
    expect(buy.allInPricePerShare).toBe("0.91409");
    const sell = walkBook(book, "SELL", { kind: "shares", shares: 50 }, { fees: fee05 });
    // 50*0.05*0.89*0.11 = 0.24475 ; (44.5 - 0.24475)/50
    expect(sell.allInPricePerShare).toBe("0.885105");
  });

  it("produces the standard research ladder", () => {
    const ladder = executionLadder(book, "BUY");
    expect(ladder.map((l) => l.target.value)).toEqual(["25", "100", "500", "1000", "5000", "10000"]);
    expect(ladder[0]!.vwap).toBe("0.9");
    expect(ladder.at(-1)!.insufficientLiquidity).toBe(true);
  });

  it("an empty side fills nothing and is insufficient", () => {
    const e = walkBook({ ...book, asks: [] }, "BUY", { kind: "notional", usdc: 25 });
    expect(e.filledShares).toBe("0");
    expect(e.vwap).toBeNull();
    expect(e.insufficientLiquidity).toBe(true);
  });

  it("rejects non-positive targets and invalid levels", () => {
    expect(() => walkBook(book, "BUY", { kind: "shares", shares: 0 })).toThrow(RangeError);
    expect(() => walkBook({ ...book, asks: [{ price: "0", size: "1" }] }, "BUY", { kind: "shares", shares: 1 })).toThrow(RangeError);
  });
});
