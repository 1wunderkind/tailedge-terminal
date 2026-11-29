/**
 * How does the market channel answer re-subscriptions? (research, read-only)
 *   node --experimental-strip-types scripts/research/ws-resubscribe.ts <liveAssetId> <closedAssetId>
 * Steps on one connection, 6 s apart, recording every frame:
 *  1. initial subscribe [live]                      -> expect a book snapshot
 *  2. dynamic subscribe [live] again                -> snapshot again, or a text frame?
 *  3. unsubscribe [live], then subscribe [live]     -> fresh snapshot?
 *  4. dynamic subscribe [closed market token]       -> snapshot / text / nothing?
 */
import { POLYMARKET_HOSTS } from "@tailedge/providers";

const [live, closed] = process.argv.slice(2) as [string, string];
const t0 = Date.now();
const frames: { atMs: number; step: number; kind: string; detail: string }[] = [];
let step = 0;
const ws = new WebSocket(POLYMARKET_HOSTS.marketWs);
ws.onmessage = (m) => {
  const s = String(m.data);
  if (s === "PONG") return;
  let kind = "text";
  let detail = s.slice(0, 80);
  try {
    const p = JSON.parse(s);
    const evs = Array.isArray(p) ? p : [p];
    kind = evs.map((e: { event_type?: string }) => e.event_type ?? "?").join(",");
    detail = evs.map((e: { asset_id?: string; price_changes?: { asset_id: string }[] }) => (e.asset_id ?? e.price_changes?.[0]?.asset_id ?? "").slice(0, 10)).join(",");
  } catch { /* plain text frame */ }
  if (kind === "price_change" || kind === "last_trade_price") return; // only snapshots and text matter here
  frames.push({ atMs: Date.now() - t0, step, kind, detail });
};
const send = (o: unknown) => ws.send(JSON.stringify(o));
ws.onopen = () => {
  step = 1; send({ assets_ids: [live], type: "market" });
  setTimeout(() => { step = 2; send({ operation: "subscribe", assets_ids: [live] }); }, 6000);
  setTimeout(() => { step = 3; send({ operation: "unsubscribe", assets_ids: [live] }); setTimeout(() => send({ operation: "subscribe", assets_ids: [live] }), 1000); }, 12000);
  setTimeout(() => { step = 4; send({ operation: "subscribe", assets_ids: [closed] }); }, 19000);
  setInterval(() => ws.send("PING"), 10000);
};
setTimeout(() => {
  console.log(JSON.stringify(frames, null, 1));
  process.exit(0);
}, 27000);
