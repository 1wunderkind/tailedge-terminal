/**
 * WebSocket soak / reconciliation experiment (research script, read-only, public data).
 *
 *   NODE_USE_ENV_PROXY=1 node --experimental-strip-types scripts/research/ws-soak.ts <minutes> <outDir>
 *
 * What it measures
 *  - Connection stability: unsolicited closes (code/reason), PING/PONG liveness.
 *  - Local book maintenance: initial `book` snapshot + `price_change` deltas
 *    (size = new aggregate size, "0" removes the level; BUY = bid side).
 *  - REST reconciliation: every 60 s, 5 assets (rotating) are fetched via GET /book and
 *    compared with the locally maintained book. Mismatches are classified as
 *    "race" (REST book is newer than the last WS update applied) or "divergent".
 *  - Recovery: forced disconnects at 1/3 and 2/3 of the run; time until every asset has a fresh snapshot.
 *  - Dynamic subscribe/unsubscribe without reconnecting.
 */
import { mkdirSync, appendFileSync, writeFileSync } from "node:fs";
import Decimal from "decimal.js";
import { ClobClient, POLYMARKET_HOSTS } from "@tailedge/providers";

/** Canonical price key: "0.50" and "0.5" must map to the same level. */
const pk = (p: string) => new Decimal(p).toString();

const minutes = Number(process.argv[2] ?? 60);
const outDir = process.argv[3] ?? "./ws-soak-out";
mkdirSync(outDir, { recursive: true });
const logFile = `${outDir}/events.jsonl`;
const log = (o: Record<string, unknown>) => appendFileSync(logFile, JSON.stringify({ t: new Date().toISOString(), ...o }) + "\n");

type Side = Map<string, string>; // price -> size
interface LocalBook { bids: Side; asks: Side; lastWsTs: number; lastHash: string | null; snapshots: number; deltas: number }
const books = new Map<string, LocalBook>();

// ---------- pick assets: top 24h-volume open Yes/No markets, both outcomes
const gammaRes = await fetch(`${POLYMARKET_HOSTS.gamma}/markets?closed=false&order=volume24hr&ascending=false&limit=200`);
const markets = (await gammaRes.json()) as Array<{ outcomes?: string; clobTokenIds?: string; version?: string; acceptingOrders?: boolean; question?: string }>;
const assets: string[] = [];
const extra: string[] = [];
for (const m of markets) {
  if (m.version !== "v1" || !m.acceptingOrders || !m.clobTokenIds || !m.outcomes) continue;
  const labels = JSON.parse(m.outcomes) as string[];
  if (labels.length !== 2 || labels[0] !== "Yes" || labels[1] !== "No") continue;
  const ids = JSON.parse(m.clobTokenIds) as string[];
  if (assets.length < 100) assets.push(...ids);
  else if (extra.length < 4) extra.push(...ids);
}
log({ kind: "setup", assets: assets.length, extra: extra.length });

const clob = new ClobClient({ maxRetries: 2 });
const stats = {
  connects: 0, unsolicitedCloses: [] as { code: number; reason: string; atMin: number }[], forcedCloses: 0,
  messages: 0, bookEvents: 0, priceChanges: 0, otherEvents: {} as Record<string, number>, pongs: 0, maxPongGapMs: 0,
  recon: { match: 0, restNewer: 0, restOlder: 0, sameTsDiffer: 0, restError: 0, notYetLocal: 0 },
  recoveryMs: [] as number[], dynamicSubscribe: null as unknown, dynamicUnsubscribe: null as unknown,
  wsBookTsLagMs: [] as number[],
};

let ws: WebSocket | null = null;
let lastPong = Date.now();
let reconnectAttempt = 0;
let recoveryStart: number | null = null;
let recoverySeen = new Set<string>();
let stopping = false;
const startedAt = Date.now();
const atMin = () => Math.round((Date.now() - startedAt) / 600) / 100;

function applyEvent(e: Record<string, unknown>) {
  const type = String(e["event_type"] ?? "unknown");
  if (type === "book") {
    stats.bookEvents++;
    const id = String(e["asset_id"]);
    const lb: LocalBook = books.get(id) ?? { bids: new Map(), asks: new Map(), lastWsTs: 0, lastHash: null, snapshots: 0, deltas: 0 };
    lb.bids = new Map((e["bids"] as { price: string; size: string }[]).map((l) => [pk(l.price), l.size]));
    lb.asks = new Map((e["asks"] as { price: string; size: string }[]).map((l) => [pk(l.price), l.size]));
    lb.lastWsTs = Number(e["timestamp"]);
    lb.lastHash = (e["hash"] as string) ?? null;
    lb.snapshots++;
    books.set(id, lb);
    stats.wsBookTsLagMs.push(Date.now() - lb.lastWsTs);
    if (recoveryStart !== null) {
      recoverySeen.add(id);
      if (assets.every((a) => recoverySeen.has(a))) {
        stats.recoveryMs.push(Date.now() - recoveryStart);
        log({ kind: "recovered", ms: Date.now() - recoveryStart });
        recoveryStart = null;
      }
    }
  } else if (type === "price_change") {
    stats.priceChanges++;
    for (const c of e["price_changes"] as { asset_id: string; price: string; size: string; side: string; hash?: string }[]) {
      const lb = books.get(c.asset_id);
      if (!lb) continue; // delta before snapshot: ignored, counted via notYetLocal later
      const side = c.side === "BUY" ? lb.bids : lb.asks;
      if (Number(c.size) === 0) side.delete(pk(c.price));
      else side.set(pk(c.price), c.size);
      lb.lastWsTs = Number(e["timestamp"]);
      lb.lastHash = c.hash ?? lb.lastHash;
      lb.deltas++;
    }
  } else {
    stats.otherEvents[type] = (stats.otherEvents[type] ?? 0) + 1;
    if (type === "tick_size_change" || type === "market_resolved" || type === "new_market") log({ kind: "event", type, e });
  }
}

function connect() {
  stats.connects++;
  const sock = new WebSocket(POLYMARKET_HOSTS.marketWs);
  ws = sock;
  sock.onopen = () => {
    reconnectAttempt = 0;
    sock.send(JSON.stringify({ assets_ids: assets, type: "market" }));
    log({ kind: "open", connects: stats.connects });
  };
  sock.onmessage = (m) => {
    stats.messages++;
    const raw = String(m.data);
    if (raw === "PONG") {
      const gap = Date.now() - lastPong;
      stats.maxPongGapMs = Math.max(stats.maxPongGapMs, gap);
      lastPong = Date.now();
      stats.pongs++;
      return;
    }
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { log({ kind: "nonjson", sample: raw.slice(0, 120) }); return; }
    for (const e of Array.isArray(parsed) ? parsed : [parsed]) applyEvent(e as Record<string, unknown>);
  };
  sock.onclose = (ev) => {
    if (ws !== sock) return;
    ws = null;
    if (stopping) return;
    if (!(sock as unknown as { _forced?: boolean })._forced) stats.unsolicitedCloses.push({ code: ev.code, reason: ev.reason, atMin: atMin() });
    log({ kind: "close", code: ev.code, reason: ev.reason, forced: !!(sock as unknown as { _forced?: boolean })._forced });
    const delay = Math.min(30_000, 500 * 2 ** reconnectAttempt++) * (0.5 + Math.random() / 2);
    setTimeout(connect, delay);
  };
  sock.onerror = () => log({ kind: "error" });
}

function forceReconnect() {
  if (!ws) return;
  stats.forcedCloses++;
  recoveryStart = Date.now();
  recoverySeen = new Set();
  (ws as unknown as { _forced?: boolean })._forced = true;
  ws.close();
}

// ---------- reconciliation
let rr = 0;
async function reconcile() {
  for (let k = 0; k < 5; k++) {
    const id = assets[rr++ % assets.length]!;
    const local = books.get(id);
    if (!local) { stats.recon.notYetLocal++; continue; }
    const r = await clob.getBook(id);
    if (!r.ok) { stats.recon.restError++; continue; }
    const rest = r.value;
    const diff = (a: Side, b: readonly { price: string; size: string }[]) => {
      const out: { price: string; local: string | null; rest: string | null }[] = [];
      const restMap = new Map(b.map((l) => [pk(l.price), l.size]));
      for (const [p, sz] of restMap) if (a.get(p) === undefined || Number(a.get(p)) !== Number(sz)) out.push({ price: p, local: a.get(p) ?? null, rest: sz });
      for (const [p, sz] of a) if (!restMap.has(p)) out.push({ price: p, local: sz, rest: null });
      return out;
    };
    const dBids = diff(local.bids, rest.book.bids);
    const dAsks = diff(local.asks, rest.book.asks);
    if (dBids.length === 0 && dAsks.length === 0) stats.recon.match++;
    else {
      const dt = rest.sourceTimestamp.epochMs - local.lastWsTs;
      const cls = dt > 0 ? "restNewer" : dt < 0 ? "restOlder" : "sameTsDiffer";
      stats.recon[cls]++;
      log({ kind: "recon_mismatch", id, cls, dtMs: dt, hashEqual: rest.hash === local.lastHash, bidDiff: dBids.slice(0, 6), askDiff: dAsks.slice(0, 6), nDiff: dBids.length + dAsks.length });
      // re-seed from REST so later comparisons are not polluted by a known divergence
      local.bids = new Map(rest.book.bids.map((l) => [pk(l.price), l.size]));
      local.asks = new Map(rest.book.asks.map((l) => [pk(l.price), l.size]));
      local.lastWsTs = rest.sourceTimestamp.epochMs;
    }
  }
}

// ---------- dynamic subscribe / unsubscribe
function dynamicTest() {
  if (!ws || extra.length === 0) return;
  const id = extra[0]!;
  const t0 = Date.now();
  ws.send(JSON.stringify({ operation: "subscribe", assets_ids: [id] }));
  setTimeout(() => {
    const got = books.get(id);
    stats.dynamicSubscribe = { asset: id, snapshotReceived: !!got, msAfter: got ? "≤10000" : null, snapshots: got?.snapshots ?? 0 };
    if (!ws) return;
    const before = (got?.deltas ?? 0) + (got?.snapshots ?? 0);
    ws.send(JSON.stringify({ operation: "unsubscribe", assets_ids: [id] }));
    setTimeout(() => {
      const after = (books.get(id)?.deltas ?? 0) + (books.get(id)?.snapshots ?? 0);
      // NOTE: activity in the 5 min window after unsubscribe should be zero if unsubscribe works
      stats.dynamicUnsubscribe = { asset: id, updatesAfterUnsubscribe: after - before, windowMs: 300_000 };
      log({ kind: "dynamic_done", subscribe: stats.dynamicSubscribe, unsubscribe: stats.dynamicUnsubscribe, startedMs: t0 });
    }, 300_000);
  }, 10_000);
}

connect();
const ping = setInterval(() => { try { ws?.send("PING"); } catch { /* reconnect handles */ } }, 10_000);
const recon = setInterval(() => { void reconcile().catch((e) => log({ kind: "recon_error", e: String(e) })); }, 60_000);
const minute = setInterval(() => log({ kind: "minute", atMin: atMin(), messages: stats.messages, priceChanges: stats.priceChanges, recon: stats.recon, connected: !!ws }), 60_000);
const total = minutes * 60_000;
setTimeout(forceReconnect, total / 3);
setTimeout(forceReconnect, (2 * total) / 3);
setTimeout(dynamicTest, Math.min(5 * 60_000, total / 4));
setTimeout(() => {
  stopping = true;
  clearInterval(ping); clearInterval(recon); clearInterval(minute);
  ws?.close();
  const lags = stats.wsBookTsLagMs.sort((a, b) => a - b);
  const q = (p: number) => lags[Math.floor(p * (lags.length - 1))] ?? null;
  const summary = {
    minutes, startedAt: new Date(startedAt).toISOString(), finishedAt: new Date().toISOString(), assets: assets.length,
    ...stats, wsBookTsLagMs: { n: lags.length, p50: q(0.5), p90: q(0.9), max: lags.at(-1) ?? null },
    perAsset: { withSnapshot: [...books.keys()].filter((k) => assets.includes(k)).length },
  };
  writeFileSync(`${outDir}/summary.json`, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
  process.exit(0);
}, total);
