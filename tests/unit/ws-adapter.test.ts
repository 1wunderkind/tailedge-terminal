import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assessBookFreshness, MarketStream, priceKey, type SocketLike, type StreamEvent } from "@tailedge/providers";

class FakeSocket implements SocketLike {
  sent: string[] = [];
  closed = false;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  send(d: string) { this.sent.push(d); }
  close() { this.closed = true; }
  open() { this.onopen?.({}); }
  push(msg: unknown) { this.onmessage?.({ data: typeof msg === "string" ? msg : JSON.stringify(msg) }); }
  drop(code = 1006) { this.onclose?.({ code }); }
  subscribeMessages() { return this.sent.filter((s) => s !== "PING").map((s) => JSON.parse(s) as { assets_ids: string[]; type?: string; operation?: string }); }
}

const book = (asset: string, ts: string, bids: [string, string][], asks: [string, string][], hash = "h") =>
  ({ event_type: "book", asset_id: asset, timestamp: ts, hash, bids: bids.map(([price, size]) => ({ price, size })), asks: asks.map(([price, size]) => ({ price, size })), tick_size: "0.01" });
const delta = (asset: string, ts: string, price: string, size: string, side: "BUY" | "SELL") =>
  ({ event_type: "price_change", market: "0xm", timestamp: ts, price_changes: [{ asset_id: asset, price, size, side, hash: "h2" }] });

let sockets: FakeSocket[];
let events: StreamEvent[];
const make = (extra: Partial<ConstructorParameters<typeof MarketStream>[0]> = {}) =>
  new MarketStream({ createSocket: () => { const s = new FakeSocket(); sockets.push(s); return s; }, now: () => Date.now(), random: () => 0.5, onEvent: (e) => events.push(e), ...extra });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-28T23:00:00Z"));
  sockets = [];
  events = [];
});
afterEach(() => vi.useRealTimers());

describe("MarketStream subscription sharding", () => {
  it("keeps the initial subscription at 750 and sends the rest as dynamic batches", () => {
    const s = make();
    s.subscribe(Array.from({ length: 1800 }, (_, i) => String(i)));
    s.start();
    sockets[0]!.open();
    const msgs = sockets[0]!.subscribeMessages();
    expect(msgs.map((m) => [m.type ?? m.operation, m.assets_ids.length])).toEqual([["market", 750], ["subscribe", 500], ["subscribe", 500], ["subscribe", 50]]);
    expect(new Set(msgs.flatMap((m) => m.assets_ids)).size).toBe(1800);
  });

  it("never exceeds 750 initially even if configured higher", () => {
    const s = make({ initialBatchMax: 5000 });
    s.subscribe(Array.from({ length: 900 }, (_, i) => String(i)));
    s.start();
    sockets[0]!.open();
    expect(sockets[0]!.subscribeMessages()[0]!.assets_ids).toHaveLength(750);
  });

  it("subscribes new assets dynamically while connected and unsubscribes", () => {
    const s = make();
    s.subscribe(["a"]);
    s.start();
    sockets[0]!.open();
    s.subscribe(["a", "b"]); // "a" already known
    s.unsubscribe(["a"]);
    expect(sockets[0]!.subscribeMessages().slice(1)).toEqual([{ operation: "subscribe", assets_ids: ["b"] }, { operation: "unsubscribe", assets_ids: ["a"] }]);
  });
});

describe("MarketStream book maintenance", () => {
  it("applies a snapshot then deltas with canonical price keys; size 0 removes a level", () => {
    const s = make();
    s.subscribe(["A"]);
    s.start();
    sockets[0]!.open();
    sockets[0]!.push(book("A", "1795903263008", [["0.50", "10"], ["0.49", "5"]], [["0.52", "7"]]));
    sockets[0]!.push(delta("A", "1795903264000", "0.5", "12", "BUY")); // "0.5" must hit the "0.50" level
    sockets[0]!.push(delta("A", "1795903265000", "0.49", "0", "BUY")); // removal
    sockets[0]!.push(delta("A", "1795903266000", "0.51", "3", "SELL")); // new ask level
    const snap = s.getSnapshot("A")!;
    expect(snap.book.bids).toEqual([{ price: "0.5", size: "12" }]);
    expect(snap.book.asks).toEqual([{ price: "0.51", size: "3" }, { price: "0.52", size: "7" }]);
    expect(snap.sourceTimestamp.epochMs).toBe(1795903266000);
    expect(snap.hash).toBe("h2");
    expect(snap.issues).toEqual([]);
    expect(priceKey("0.500")).toBe(priceKey("0.5"));
  });

  it("drops and counts deltas for an asset without a snapshot", () => {
    const s = make();
    s.subscribe(["A"]);
    s.start();
    sockets[0]!.open();
    sockets[0]!.push(delta("A", "1795903264000", "0.5", "12", "BUY"));
    expect(s.getSnapshot("A")).toBeNull();
    expect(s.droppedDeltas("A")).toBe(1);
    expect(s.counters.droppedDeltas).toBe(1);
  });

  it("re-requests assets whose snapshot has not arrived within the timeout", () => {
    const s = make({ snapshotTimeoutMs: 15_000 });
    s.subscribe(["A", "B"]);
    s.start();
    sockets[0]!.open();
    sockets[0]!.push(book("A", "1795903263008", [["0.5", "1"]], [["0.6", "1"]]));
    vi.advanceTimersByTime(15_000);
    const last = sockets[0]!.subscribeMessages().at(-1)!;
    expect(last).toEqual({ operation: "subscribe", assets_ids: ["B"] });
    expect(events.some((e) => e.type === "snapshots_missing" && e.assetIds.includes("B"))).toBe(true);
  });
});

describe("MarketStream reconnection and liveness", () => {
  it("reconnects after an unsolicited close with backoff, resubscribes, and requires fresh snapshots", () => {
    const s = make();
    s.subscribe(["A"]);
    s.start();
    sockets[0]!.open();
    sockets[0]!.push(book("A", "1795903263008", [["0.5", "1"]], [["0.6", "1"]]));
    expect(s.getSnapshot("A")).not.toBeNull();
    sockets[0]!.drop(1006);
    expect(s.isConnected).toBe(false);
    expect(s.counters.unsolicitedCloses).toBe(1);
    expect(events.find((e) => e.type === "reconnect_scheduled")).toMatchObject({ inMs: 375, attempt: 1 }); // equal jitter: 250..500 ms
    vi.advanceTimersByTime(375);
    expect(sockets).toHaveLength(2);
    sockets[1]!.open();
    expect(sockets[1]!.subscribeMessages()[0]).toEqual({ assets_ids: ["A"], type: "market" });
    expect(s.unconfirmedAssets()).toEqual(["A"]);
    // A delta arriving before the new snapshot must not be applied to the stale book
    sockets[1]!.push(delta("A", "1795903270000", "0.5", "99", "BUY"));
    expect(s.droppedDeltas("A")).toBe(1);
    sockets[1]!.push(book("A", "1795903271000", [["0.55", "2"]], [["0.6", "1"]]));
    expect(s.unconfirmedAssets()).toEqual([]);
    expect(s.getSnapshot("A")!.book.bids).toEqual([{ price: "0.55", size: "2" }]);
  });

  it("backoff grows exponentially with a cap and resets after a successful open", () => {
    const s = make({ reconnectBaseMs: 500, reconnectMaxMs: 4_000 });
    s.start();
    for (let i = 0; i < 5; i++) {
      sockets.at(-1)!.drop();
      const ev = events.filter((e) => e.type === "reconnect_scheduled").at(-1) as { inMs: number };
      vi.advanceTimersByTime(ev.inMs);
    }
    const delays = events.filter((e) => e.type === "reconnect_scheduled").map((e) => (e as { inMs: number }).inMs);
    expect(delays).toEqual([375, 750, 1500, 3000, 3000]);
    sockets.at(-1)!.open();
    sockets.at(-1)!.drop();
    expect((events.at(-1) as { inMs: number }).inMs).toBe(375);
  });

  it("sends PING every 10 s and force-reconnects after 30 s without any message", () => {
    const s = make();
    s.subscribe(["A"]);
    s.start();
    sockets[0]!.open();
    vi.advanceTimersByTime(10_000);
    expect(sockets[0]!.sent.filter((x) => x === "PING")).toHaveLength(1);
    sockets[0]!.push("PONG");
    vi.advanceTimersByTime(30_000); // PINGs keep going but nothing answers
    vi.advanceTimersByTime(10_000);
    expect(events.some((e) => e.type === "pong_timeout")).toBe(true);
    expect(sockets[0]!.closed).toBe(true);
    // exactly one reconnect is scheduled (the old socket's own onclose is detached)
    expect(events.filter((e) => e.type === "reconnect_scheduled")).toHaveLength(1);
  });

  it("confirmation advances with liveness on a live connection and stops when it dies", () => {
    const s = make();
    s.subscribe(["A"]);
    s.start();
    sockets[0]!.open();
    sockets[0]!.push(book("A", "1795903263008", [["0.5", "1"]], [["0.6", "1"]]));
    const policy = { maxUnconfirmedMs: 30_000, maxFutureSkewMs: 60_000 * 60 * 24 * 365 * 10 };
    // Quiet book on a live connection: no deltas for 60 s, but every PING is answered.
    for (let i = 0; i < 6; i++) {
      vi.advanceTimersByTime(10_000);
      sockets[0]!.push("PONG");
    }
    expect(s.isConnected).toBe(true);
    expect(assessBookFreshness(s.getSnapshot("A")!, Date.now(), policy).status).toBe("CONFIRMED");
    sockets[0]!.drop();
    vi.advanceTimersByTime(31_000);
    // the next socket has not opened: the old snapshot is no longer confirmed
    expect(assessBookFreshness(s.getSnapshot("A")!, Date.now(), policy).status).toBe("UNCONFIRMED");
  });

  it("stop() closes the socket and never reconnects", () => {
    const s = make();
    s.start();
    sockets[0]!.open();
    s.stop();
    vi.advanceTimersByTime(120_000);
    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.closed).toBe(true);
  });
});

describe("MarketStream on real captured messages", () => {
  it("replays the 2026-11-28 capture: book applied for the subscribed No token, deltas for the unsubscribed Yes token ignored", () => {
    const capture = JSON.parse(readFileSync(new URL("../fixtures/polymarket/raw/ws_market_xi_no_25s.json", import.meta.url), "utf8")) as { raw: string }[];
    const NO = "25659310674993675562345759665114759892400026242514633218387667107987341231962";
    const s = make();
    s.subscribe([NO]);
    s.start();
    sockets[0]!.open();
    for (const m of capture) sockets[0]!.push(m.raw);
    const snap = s.getSnapshot(NO)!;
    expect(snap.book.bids.length).toBeGreaterThan(100);
    expect(snap.book.bids[0]!.price).toBe("0.986");
    expect(snap.book.asks[0]!.price).toBe("0.987");
    expect(snap.issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(s.counters.parseErrors).toBe(0);
    expect(s.counters.deltas).toBe(2); // the No-side change in each of the two price_change messages
  });
});

import { compareWithRest, normalizeClobBook } from "@tailedge/providers";
describe("REST reconciliation", () => {
  const rest = normalizeClobBook(JSON.parse(readFileSync(new URL("../fixtures/polymarket/raw/clob_book_xi_no.json", import.meta.url), "utf8")), 1795903145000);
  if (!rest.ok) throw new Error("fixture");
  const r = rest.value;
  const withBids = (bids: { price: string; size: string }[], ts: number) => ({ ...r, book: { ...r.book, bids }, sourceTimestamp: { ...r.sourceTimestamp, epochMs: ts } });

  it("matches identical books even when price strings differ in format", () => {
    const reformatted = withBids(r.book.bids.map((l) => ({ price: `${l.price}0`, size: l.size })), r.sourceTimestamp.epochMs);
    expect(compareWithRest(reformatted, r)).toEqual({ kind: "match" });
  });

  it("classifies differences by last-change time", () => {
    const changed = r.book.bids.slice(1); // best bid missing on the WS side
    expect(compareWithRest(withBids(changed, r.sourceTimestamp.epochMs - 50), r)).toMatchObject({ kind: "race_rest_newer", dtMs: 50, differingLevels: 1, sample: [{ side: "bids", price: "0.986", ws: null, rest: "2238.22" }] });
    expect(compareWithRest(withBids(changed, r.sourceTimestamp.epochMs + 20), r)).toMatchObject({ kind: "race_rest_older", dtMs: 20, differingLevels: 1 });
    expect(compareWithRest(withBids(changed, r.sourceTimestamp.epochMs), r)).toMatchObject({ kind: "divergent", differingLevels: 1, hashEqual: true });
  });
});

describe("MarketStream snapshot recovery (measured server behaviour, 2026-11-29)", () => {
  it("re-requests a missing snapshot with unsubscribe + subscribe, not a no-op subscribe", () => {
    const s = make({ snapshotTimeoutMs: 15_000 });
    s.subscribe(["A"]);
    s.start();
    sockets[0]!.open();
    vi.advanceTimersByTime(15_000);
    expect(sockets[0]!.subscribeMessages().slice(1)).toEqual([
      { operation: "unsubscribe", assets_ids: ["A"] },
      { operation: "subscribe", assets_ids: ["A"] },
    ]);
    sockets[0]!.push(book("A", "1795903263008", [["0.5", "1"]], [["0.6", "1"]]));
    expect(s.unconfirmedAssets()).toEqual([]);
  });

  it("treats 'NO NEW ASSETS' and an empty [] frame as notices, not parse errors", () => {
    const s = make();
    s.subscribe(["A"]);
    s.start();
    sockets[0]!.open();
    sockets[0]!.push("NO NEW ASSETS");
    sockets[0]!.push([]);
    expect(s.counters.parseErrors).toBe(0);
    expect(s.counters.serverNotices).toBe(1);
    expect(events.some((e) => e.type === "server_notice" && e.text === "NO NEW ASSETS")).toBe(true);
    sockets[0]!.push("{not json");
    expect(s.counters.parseErrors).toBe(1);
  });

  it("after the retry budget, reports an asset unavailable once and stops re-requesting", () => {
    const s = make({ snapshotTimeoutMs: 15_000 });
    s.subscribe(["A"]);
    s.start();
    sockets[0]!.open();
    // A live connection: PONGs keep arriving, but the server never sends a snapshot for "A".
    for (let i = 0; i < 15; i++) {
      vi.advanceTimersByTime(10_000);
      sockets[0]!.push("PONG");
    }
    expect(sockets).toHaveLength(1); // no liveness reconnect happened
    const resubscribes = sockets[0]!.subscribeMessages().filter((m) => m.operation === "unsubscribe");
    expect(resubscribes).toHaveLength(3);
    const unavailable = events.filter((e) => e.type === "snapshots_unavailable");
    expect(unavailable).toHaveLength(1);
    expect(s.unavailableAssets()).toEqual(["A"]);
    // a reconnect gives the asset a fresh chance
    sockets[0]!.drop();
    vi.advanceTimersByTime(1_000);
    sockets[1]!.open();
    expect(s.unavailableAssets()).toEqual([]);
  });
});
