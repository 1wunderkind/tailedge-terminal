/**
 * Live soak of the production MarketStream adapter (research, read-only public data).
 *   NODE_USE_ENV_PROXY=1 node --experimental-strip-types scripts/research/ws-adapter-soak.ts <minutes> <outDir> [assets=1000]
 * Subscribes more assets than the 750 initial-subscription cap (exercising dynamic batches), reconciles
 * 10 random books per minute against REST with compareWithRest, and logs counters every minute.
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { ClobClient, compareWithRest, MarketStream, POLYMARKET_HOSTS, type StreamEvent } from "@tailedge/providers";

const minutes = Number(process.argv[2] ?? 60);
const outDir = process.argv[3] ?? "./ws-adapter-soak-out";
const target = Number(process.argv[4] ?? 1000);
mkdirSync(outDir, { recursive: true });
const log = (o: Record<string, unknown>) => appendFileSync(`${outDir}/events.jsonl`, JSON.stringify({ t: new Date().toISOString(), ...o }) + "\n");

const assets: string[] = [];
for (let offset = 0; assets.length < target && offset < 2000; offset += 100) {
  const r = await fetch(`${POLYMARKET_HOSTS.gamma}/markets?closed=false&order=volume24hr&ascending=false&limit=100&offset=${offset}`);
  for (const m of (await r.json()) as { outcomes?: string; clobTokenIds?: string; version?: string; acceptingOrders?: boolean }[]) {
    if (m.version === "v1" && m.acceptingOrders && m.outcomes === '["Yes", "No"]' && m.clobTokenIds) assets.push(...(JSON.parse(m.clobTokenIds) as string[]));
  }
}
const subscribed = assets.slice(0, target);
log({ kind: "setup", assets: subscribed.length });

const counts: Record<string, number> = {};
const recon = { match: 0, race_rest_newer: 0, race_rest_older: 0, divergent: 0, restError: 0, noWsBook: 0 };
const startedAt = Date.now();
const stream = new MarketStream({
  onEvent: (e: StreamEvent) => {
    counts[e.type] = (counts[e.type] ?? 0) + 1;
    if (e.type !== "snapshot") log({ kind: "stream", ...e, ...(e.type === "snapshots_missing" ? { assetIds: e.assetIds.length } : {}) });
  },
});
stream.subscribe(subscribed);
stream.start();

const clob = new ClobClient({ maxRetries: 2 });
const reconTimer = setInterval(async () => {
  for (let k = 0; k < 10; k++) {
    const id = subscribed[Math.floor(Math.random() * subscribed.length)]!;
    const ws = stream.getSnapshot(id);
    if (!ws) { recon.noWsBook++; continue; }
    const r = await clob.getBook(id);
    if (!r.ok) { recon.restError++; continue; }
    const res = compareWithRest(stream.getSnapshot(id) ?? ws, r.value);
    recon[res.kind]++;
    if (res.kind !== "match") log({ kind: "recon", id, result: res });
  }
}, 60_000);
const minuteTimer = setInterval(() => {
  log({ kind: "minute", atMin: Math.round((Date.now() - startedAt) / 60_000), connected: stream.isConnected, unconfirmed: stream.unconfirmedAssets().length, counters: stream.counters, recon });
}, 60_000);

setTimeout(() => {
  clearInterval(reconTimer);
  clearInterval(minuteTimer);
  const summary = { minutes, assets: subscribed.length, finishedAt: new Date().toISOString(), unconfirmedAtEnd: stream.unconfirmedAssets().length, counters: stream.counters, events: counts, recon };
  stream.stop();
  writeFileSync(`${outDir}/summary.json`, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
  process.exit(0);
}, minutes * 60_000);
