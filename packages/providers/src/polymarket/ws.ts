import Decimal from "decimal.js";
import { z } from "zod";
import { assessBook, sortLevels, type BookLevel, type OrderBook } from "@tailedge/core";
import { issue, parseSourceTimestamp, ReasonCode, type Issue, type SourceTimestamp } from "@tailedge/shared";
import { POLYMARKET_HOSTS } from "../http.ts";
import { MARKET_WS_MAX_ASSETS_PER_SUBSCRIPTION, type BookSnapshot } from "./clob.ts";

/**
 * CLOB market-channel WebSocket adapter (public, read-only).
 * Implements the requirements measured in docs/research/WEBSOCKET_SOAK.md §5:
 *  1. initial subscription <= 750 assets; the rest via dynamic `subscribe` batches;
 *  2. per-asset snapshot tracking; deltas for assets without a snapshot are dropped and counted; missing
 *     snapshots are re-requested;
 *  3. price levels keyed by canonical decimal ("0.50" == "0.5");
 *  4. reconnect on any close with exponential backoff + jitter; after a reconnect every asset is
 *     unconfirmed until its new snapshot arrives;
 *  5. PING every 10 s; no PONG for > 30 s = dead connection (forced reconnect);
 *  6. confirmation time per asset = latest liveness proof on the connection that delivered its snapshot.
 *
 * ASSUMPTION (documented, backed by 390 REST reconciliation checks with no unexplained divergence):
 * on a live connection with a snapshot, a book without deltas is unchanged. Periodic REST
 * reconciliation remains the backstop.
 */

export interface SocketLike {
  send(data: string): void;
  close(): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

export interface MarketStreamOptions {
  readonly url?: string;
  readonly createSocket?: (url: string) => SocketLike;
  /** Max assets in the initial subscription message (measured cap: 750). */
  readonly initialBatchMax?: number;
  /** Max assets per dynamic subscribe message. Conservative default 500. */
  readonly dynamicBatchMax?: number;
  readonly pingIntervalMs?: number;
  readonly pongTimeoutMs?: number;
  /** Re-request assets still lacking a snapshot this long after (re)subscribing. */
  readonly snapshotTimeoutMs?: number;
  readonly reconnectBaseMs?: number;
  readonly reconnectMaxMs?: number;
  readonly now?: () => number;
  readonly random?: () => number;
  readonly onEvent?: (e: StreamEvent) => void;
}

export type StreamEvent =
  | { readonly type: "open"; readonly connection: number }
  | { readonly type: "close"; readonly connection: number; readonly code: number | null; readonly unsolicited: boolean }
  | { readonly type: "reconnect_scheduled"; readonly inMs: number; readonly attempt: number }
  | { readonly type: "snapshot"; readonly assetId: string }
  | { readonly type: "snapshots_missing"; readonly assetIds: readonly string[]; readonly rerequested: boolean }
  | { readonly type: "snapshots_unavailable"; readonly assetIds: readonly string[] }
  | { readonly type: "server_notice"; readonly text: string }
  | { readonly type: "pong_timeout"; readonly silentMs: number }
  | { readonly type: "parse_error"; readonly sample: string };

interface AssetState {
  bids: Map<string, string>;
  asks: Map<string, string>;
  tickSize: string | null;
  lastChange: SourceTimestamp | null;
  hash: string | null;
  /** Connection number that delivered the current snapshot; null = no valid snapshot. */
  snapshotConnection: number | null;
  snapshotRequestedAt: number | null;
  snapshotRetries: number;
  /** Snapshot could not be obtained on this connection after all retries (reset on reconnect or snapshot). */
  unavailable: boolean;
  droppedDeltas: number;
  lastMessageAt: number | null;
}

const Level = z.object({ price: z.string(), size: z.string() });
const BookEvent = z.looseObject({ event_type: z.literal("book"), asset_id: z.string(), timestamp: z.string(), hash: z.string().nullish(), bids: z.array(Level), asks: z.array(Level), tick_size: z.string().nullish() });
const PriceChangeEvent = z.looseObject({
  event_type: z.literal("price_change"),
  timestamp: z.string(),
  price_changes: z.array(z.looseObject({ asset_id: z.string(), price: z.string(), size: z.string(), side: z.enum(["BUY", "SELL"]), hash: z.string().nullish() })),
});
const TickSizeEvent = z.looseObject({ event_type: z.literal("tick_size_change"), asset_id: z.string(), new_tick_size: z.string() });

/** Snapshot re-requests (unsubscribe + subscribe) before an asset is reported unavailable. */
export const MAX_SNAPSHOT_RETRIES = 3;

/** Canonical decimal key for a price level. */
export const priceKey = (p: string): string => new Decimal(p).toString();

export class MarketStream {
  private readonly o: Required<Omit<MarketStreamOptions, "onEvent">> & { onEvent: (e: StreamEvent) => void };
  private readonly assets = new Map<string, AssetState>();
  private socket: SocketLike | null = null;
  private connection = 0;
  private connected = false;
  private stopped = true;
  private attempt = 0;
  private lastLivenessAt: number | null = null;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private forcedClose = false;
  readonly counters = { messages: 0, snapshots: 0, deltas: 0, droppedDeltas: 0, unsolicitedCloses: 0, reconnects: 0, parseErrors: 0, serverNotices: 0 };

  constructor(opts: MarketStreamOptions = {}) {
    this.o = {
      url: opts.url ?? POLYMARKET_HOSTS.marketWs,
      createSocket: opts.createSocket ?? ((u) => new WebSocket(u) as unknown as SocketLike),
      initialBatchMax: Math.min(opts.initialBatchMax ?? MARKET_WS_MAX_ASSETS_PER_SUBSCRIPTION, MARKET_WS_MAX_ASSETS_PER_SUBSCRIPTION),
      dynamicBatchMax: opts.dynamicBatchMax ?? 500,
      pingIntervalMs: opts.pingIntervalMs ?? 10_000,
      pongTimeoutMs: opts.pongTimeoutMs ?? 30_000,
      snapshotTimeoutMs: opts.snapshotTimeoutMs ?? 15_000,
      reconnectBaseMs: opts.reconnectBaseMs ?? 500,
      reconnectMaxMs: opts.reconnectMaxMs ?? 30_000,
      now: opts.now ?? Date.now,
      random: opts.random ?? Math.random,
      onEvent: opts.onEvent ?? (() => undefined),
    };
  }

  /** Add assets to the desired set; subscribes immediately when connected. */
  subscribe(assetIds: readonly string[]): void {
    const fresh = assetIds.filter((id) => !this.assets.has(id));
    for (const id of fresh) this.assets.set(id, this.emptyState());
    if (this.connected && fresh.length) this.sendDynamic(fresh);
  }

  unsubscribe(assetIds: readonly string[]): void {
    const known = assetIds.filter((id) => this.assets.delete(id));
    if (this.connected && known.length) {
      for (let i = 0; i < known.length; i += this.o.dynamicBatchMax) {
        this.socket?.send(JSON.stringify({ operation: "unsubscribe", assets_ids: known.slice(i, i + this.o.dynamicBatchMax) }));
      }
    }
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.clearTimers();
    const s = this.socket;
    this.socket = null;
    this.connected = false;
    if (s) detach(s);
    try { s?.close(); } catch { /* ignore */ }
  }

  get isConnected(): boolean {
    return this.connected;
  }

  /** Assets without a valid snapshot on the current connection. */
  unconfirmedAssets(): string[] {
    return [...this.assets.entries()].filter(([, s]) => s.snapshotConnection !== this.connection || !this.connected).map(([id]) => id);
  }

  /**
   * Current book for an asset as a BookSnapshot (same shape as REST), or null when no valid snapshot exists.
   * `receivedAtMs` is the confirmation time (see class comment); `sourceTimestamp` is the provider's last change.
   * On a dead or replaced connection the confirmation time stops advancing, so assessBookFreshness()
   * reports UNCONFIRMED once the policy window passes.
   */
  getSnapshot(assetId: string): BookSnapshot | null {
    const s = this.assets.get(assetId);
    if (!s || s.snapshotConnection === null || s.lastChange === null) return null;
    const onCurrent = this.connected && s.snapshotConnection === this.connection;
    const confirmedAt = onCurrent ? Math.max(this.lastLivenessAt ?? 0, s.lastMessageAt ?? 0) : (s.lastMessageAt ?? 0);
    const toLevels = (m: Map<string, string>): BookLevel[] => [...m.entries()].map(([price, size]) => ({ price, size }));
    const book: OrderBook = { assetId, bids: sortLevels(toLevels(s.bids), "bids"), asks: sortLevels(toLevels(s.asks), "asks"), tickSize: s.tickSize };
    const issues: Issue[] = assessBook(book);
    return {
      book,
      conditionId: "",
      sourceTimestamp: s.lastChange,
      receivedAtMs: confirmedAt,
      hash: s.hash,
      minOrderSize: null,
      lastTradePrice: null,
      negRisk: null,
      issues,
    };
  }

  droppedDeltas(assetId: string): number {
    return this.assets.get(assetId)?.droppedDeltas ?? 0;
  }

  // ---------------------------------------------------------------- internals
  private emptyState(): AssetState {
    return { bids: new Map(), asks: new Map(), tickSize: null, lastChange: null, hash: null, snapshotConnection: null, snapshotRequestedAt: null, snapshotRetries: 0, unavailable: false, droppedDeltas: 0, lastMessageAt: null };
  }

  private connect(): void {
    if (this.stopped) return;
    this.connection += 1;
    const conn = this.connection;
    this.forcedClose = false;
    const sock = this.o.createSocket(this.o.url);
    this.socket = sock;
    sock.onopen = () => {
      if (this.socket !== sock) return;
      this.connected = true;
      this.attempt = 0;
      this.lastLivenessAt = this.o.now();
      this.o.onEvent({ type: "open", connection: conn });
      const ids = [...this.assets.keys()];
      for (const s of this.assets.values()) { s.snapshotConnection = null; s.snapshotRetries = 0; s.unavailable = false; }
      const initial = ids.slice(0, this.o.initialBatchMax);
      sock.send(JSON.stringify({ assets_ids: initial, type: "market" }));
      this.markRequested(initial);
      if (ids.length > initial.length) this.sendDynamic(ids.slice(initial.length));
      this.startPing();
      this.scheduleSnapshotCheck();
    };
    sock.onmessage = (ev) => {
      if (this.socket !== sock) return;
      this.onMessage(String(ev.data), conn);
    };
    sock.onclose = (ev) => {
      if (this.socket !== sock) return; // a replaced or deliberately closed socket
      const unsolicited = !this.forcedClose && !this.stopped;
      if (unsolicited) this.counters.unsolicitedCloses++;
      this.connected = false;
      this.socket = null;
      this.stopPing();
      this.o.onEvent({ type: "close", connection: conn, code: ev?.code ?? null, unsolicited });
      this.scheduleReconnect();
    };
    sock.onerror = () => undefined; // onclose follows
  }

  private sendDynamic(ids: readonly string[]): void {
    for (let i = 0; i < ids.length; i += this.o.dynamicBatchMax) {
      const batch = ids.slice(i, i + this.o.dynamicBatchMax);
      this.socket?.send(JSON.stringify({ operation: "subscribe", assets_ids: batch }));
      this.markRequested(batch);
    }
  }

  private markRequested(ids: readonly string[]): void {
    const t = this.o.now();
    for (const id of ids) {
      const s = this.assets.get(id);
      if (s) s.snapshotRequestedAt = t;
    }
  }

  /**
   * Recover missing snapshots. Measured 2026-11-29: a dynamic `subscribe` for an asset the server already
   * counts as subscribed is answered with the text frame "NO NEW ASSETS" and no snapshot, whereas
   * `unsubscribe` followed by `subscribe` delivers a fresh snapshot. A closed market's token is answered
   * with an empty `[]` frame (no book). After `maxSnapshotRetries` the asset is marked unavailable and
   * reported once (consumers should check REST: a 404 means the market has no book any more).
   */
  private scheduleSnapshotCheck(): void {
    this.later(() => {
      if (!this.connected) return;
      const now = this.o.now();
      const missing = [...this.assets.entries()]
        .filter(([, s]) => !s.unavailable && s.snapshotConnection !== this.connection && s.snapshotRequestedAt !== null && now - s.snapshotRequestedAt >= this.o.snapshotTimeoutMs)
        .map(([id]) => id);
      if (missing.length) {
        const retry = missing.filter((id) => this.assets.get(id)!.snapshotRetries < MAX_SNAPSHOT_RETRIES);
        const exhausted = missing.filter((id) => !retry.includes(id));
        for (const id of retry) this.assets.get(id)!.snapshotRetries++;
        if (retry.length) {
          this.resubscribe(retry);
          this.o.onEvent({ type: "snapshots_missing", assetIds: retry, rerequested: true });
        }
        if (exhausted.length) {
          for (const id of exhausted) this.assets.get(id)!.unavailable = true;
          this.o.onEvent({ type: "snapshots_unavailable", assetIds: exhausted });
        }
      }
      this.scheduleSnapshotCheck();
    }, this.o.snapshotTimeoutMs);
  }

  /** unsubscribe + subscribe: the only re-request that makes the server send a fresh snapshot. */
  private resubscribe(ids: readonly string[]): void {
    for (let i = 0; i < ids.length; i += this.o.dynamicBatchMax) {
      this.socket?.send(JSON.stringify({ operation: "unsubscribe", assets_ids: ids.slice(i, i + this.o.dynamicBatchMax) }));
    }
    this.sendDynamic(ids);
  }

  /** Assets whose snapshot could not be obtained on the current connection after all retries. */
  unavailableAssets(): string[] {
    return [...this.assets.entries()].filter(([, s]) => s.unavailable).map(([id]) => id);
  }

  private onMessage(raw: string, conn: number): void {
    this.counters.messages++;
    const now = this.o.now();
    this.lastLivenessAt = now;
    if (raw === "PONG") return;
    const trimmed = raw.trimStart();
    if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
      // Plain-text server frames such as "NO NEW ASSETS" are notices, not malformed data.
      this.counters.serverNotices++;
      this.o.onEvent({ type: "server_notice", text: raw.slice(0, 120) });
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.counters.parseErrors++;
      this.o.onEvent({ type: "parse_error", sample: raw.slice(0, 120) });
      return;
    }
    for (const e of Array.isArray(parsed) ? parsed : [parsed]) this.applyEvent(e, conn, now);
  }

  private applyEvent(e: unknown, conn: number, now: number): void {
    const type = (e as { event_type?: unknown })?.event_type;
    if (type === "book") {
      const b = BookEvent.safeParse(e);
      if (!b.success) return this.parseError(e);
      const s = this.assets.get(b.data.asset_id);
      if (!s) return; // not (or no longer) subscribed
      const ts = parseSourceTimestamp(b.data.timestamp, { unit: "ms" });
      if (!ts.ok) return this.parseError(e);
      s.bids = new Map(b.data.bids.map((l) => [priceKey(l.price), l.size]));
      s.asks = new Map(b.data.asks.map((l) => [priceKey(l.price), l.size]));
      s.tickSize = b.data.tick_size ?? s.tickSize;
      s.lastChange = ts.value;
      s.hash = b.data.hash ?? null;
      s.snapshotConnection = conn;
      s.unavailable = false;
      s.lastMessageAt = now;
      this.counters.snapshots++;
      this.o.onEvent({ type: "snapshot", assetId: b.data.asset_id });
    } else if (type === "price_change") {
      const p = PriceChangeEvent.safeParse(e);
      if (!p.success) return this.parseError(e);
      const ts = parseSourceTimestamp(p.data.timestamp, { unit: "ms" });
      if (!ts.ok) return this.parseError(e);
      for (const c of p.data.price_changes) {
        const s = this.assets.get(c.asset_id);
        if (!s) continue;
        if (s.snapshotConnection !== conn) {
          s.droppedDeltas++;
          this.counters.droppedDeltas++;
          continue; // never apply a delta to a book without a snapshot from this connection
        }
        const side = c.side === "BUY" ? s.bids : s.asks;
        const key = priceKey(c.price);
        if (new Decimal(c.size).isZero()) side.delete(key);
        else side.set(key, c.size);
        s.lastChange = ts.value;
        s.hash = c.hash ?? s.hash;
        s.lastMessageAt = now;
        this.counters.deltas++;
      }
    } else if (type === "tick_size_change") {
      const t = TickSizeEvent.safeParse(e);
      if (!t.success) return this.parseError(e);
      const s = this.assets.get(t.data.asset_id);
      if (s) s.tickSize = t.data.new_tick_size;
    }
    // last_trade_price, best_bid_ask, new_market, market_resolved: not needed for book state.
  }

  private parseError(e: unknown): void {
    this.counters.parseErrors++;
    this.o.onEvent({ type: "parse_error", sample: JSON.stringify(e).slice(0, 120) });
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      if (!this.connected) return;
      const silent = this.o.now() - (this.lastLivenessAt ?? 0);
      if (silent > this.o.pongTimeoutMs) {
        this.o.onEvent({ type: "pong_timeout", silentMs: silent });
        this.forceReconnect();
        return;
      }
      try { this.socket?.send("PING"); } catch { /* close will follow */ }
    }, this.o.pingIntervalMs);
  }

  private stopPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  /** Close the current connection deliberately; it will be re-opened. */
  forceReconnect(): void {
    const s = this.socket;
    if (!s) return;
    this.forcedClose = true;
    this.connected = false;
    this.stopPing();
    this.socket = null;
    detach(s); // its own onclose must not schedule a second reconnect
    try { s.close(); } catch { /* ignore */ }
    this.o.onEvent({ type: "close", connection: this.connection, code: null, unsolicited: false });
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.stopped) return;
    const cap = Math.min(this.o.reconnectMaxMs, this.o.reconnectBaseMs * 2 ** this.attempt);
    const delay = Math.floor(cap / 2 + (this.o.random() * cap) / 2); // "equal jitter": never immediately, never above cap
    this.attempt++;
    this.counters.reconnects++;
    this.o.onEvent({ type: "reconnect_scheduled", inMs: delay, attempt: this.attempt });
    this.later(() => this.connect(), delay);
  }

  private later(fn: () => void, ms: number): void {
    const t = setTimeout(() => {
      this.timers = this.timers.filter((x) => x !== t);
      fn();
    }, ms);
    this.timers.push(t);
  }

  private clearTimers(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    this.stopPing();
  }
}

/** One differing level: side, canonical price, and the size each source reports (null = level absent). */
export interface LevelDiff { readonly side: "bids" | "asks"; readonly price: string; readonly ws: string | null; readonly rest: string | null }

export type ReconciliationResult =
  | { readonly kind: "match" }
  /** REST observed a later book state than the last WS update applied (WS will catch up). */
  | { readonly kind: "race_rest_newer"; readonly dtMs: number; readonly differingLevels: number; readonly sample: readonly LevelDiff[] }
  /** REST observed an earlier state than WS already applied. */
  | { readonly kind: "race_rest_older"; readonly dtMs: number; readonly differingLevels: number; readonly sample: readonly LevelDiff[] }
  /** Same last-change time but different levels: a genuine divergence; re-seed from REST. */
  | { readonly kind: "divergent"; readonly differingLevels: number; readonly hashEqual: boolean; readonly sample: readonly LevelDiff[] };

/**
 * Compare a WebSocket-maintained book with a REST snapshot of the same asset (canonical price keys).
 * Timing races are classified by the provider's last-change timestamps; only a same-timestamp
 * difference counts as divergence. (Soak, 2026-11-28: 9 races and 0 divergences in 390 checks.)
 */
export function compareWithRest(ws: BookSnapshot, rest: BookSnapshot): ReconciliationResult {
  const diffs: LevelDiff[] = [];
  for (const side of ["bids", "asks"] as const) {
    const a = new Map(ws.book[side].map((l) => [priceKey(l.price), l.size]));
    const b = new Map(rest.book[side].map((l) => [priceKey(l.price), l.size]));
    for (const [p, sz] of b) {
      const w = a.get(p);
      if (w === undefined || !new Decimal(w).equals(new Decimal(sz))) diffs.push({ side, price: p, ws: w ?? null, rest: sz });
    }
    for (const [p, sz] of a) if (!b.has(p)) diffs.push({ side, price: p, ws: sz, rest: null });
  }
  if (diffs.length === 0) return { kind: "match" };
  const differing = diffs.length;
  const sample = diffs.slice(0, 5); // enough to diagnose without logging whole books
  const dt = rest.sourceTimestamp.epochMs - ws.sourceTimestamp.epochMs;
  if (dt > 0) return { kind: "race_rest_newer", dtMs: dt, differingLevels: differing, sample };
  if (dt < 0) return { kind: "race_rest_older", dtMs: -dt, differingLevels: differing, sample };
  return { kind: "divergent", differingLevels: differing, hashEqual: ws.hash !== null && ws.hash === rest.hash, sample };
}

function detach(s: SocketLike): void {
  s.onopen = null;
  s.onmessage = null;
  s.onclose = null;
  s.onerror = null;
}

/** Data-quality issue for an asset that has no confirmed WebSocket book. */
export const unconfirmedIssue = (assetId: string): Issue => issue(ReasonCode.BOOK_UNCONFIRMED, "No snapshot on the current WebSocket connection", "error", { assetId });
