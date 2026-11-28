/**
 * Experiment: what does the CLOB book `timestamp` mean? (research script, read-only)
 *
 *   NODE_USE_ENV_PROXY=1 node --experimental-strip-types scripts/research/book-timestamp.ts <minutes> <intervalSec> <outDir>
 *
 * Hypotheses
 *   H1 "last change": timestamp changes iff the book hash changes; on an unchanged book the
 *      timestamp is frozen and receipt lag grows with wall-clock time.
 *   H2 "response time": timestamp advances on every poll with a small, roughly constant lag.
 * Also compares /book with batch /books, and the server clock (GET /time) with the local clock.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { POLYMARKET_HOSTS } from "@tailedge/providers";

const minutes = Number(process.argv[2] ?? 10);
const intervalSec = Number(process.argv[3] ?? 5);
const outDir = process.argv[4] ?? "./book-ts-out";
mkdirSync(outDir, { recursive: true });

type M = { outcomes?: string; clobTokenIds?: string; version?: string; acceptingOrders?: boolean; enableOrderBook?: boolean; volume24hr?: number; question?: string };
async function pick(order: string, ascending: boolean, n: number, filter: (m: M) => boolean) {
  const r = await fetch(`${POLYMARKET_HOSTS.gamma}/markets?closed=false&order=${order}&ascending=${ascending}&limit=500`);
  const ms = ((await r.json()) as M[]).filter((m) => m.version === "v1" && m.acceptingOrders && m.enableOrderBook && m.clobTokenIds && m.outcomes === '["Yes", "No"]' && filter(m));
  return ms.slice(0, n).map((m) => ({ token: (JSON.parse(m.clobTokenIds!) as string[])[1]!, question: m.question ?? "", volume24hr: m.volume24hr ?? null }));
}
const active = (await pick("volume24hr", false, 15, () => true)).map((x) => ({ ...x, group: "active" }));
// Quiet: open, order-book-enabled markets with little or no 24h volume (0 included: quotes can still move).
// Sprint 02 note: the first run filtered volume24hr > 0, which selected nothing because the 500 lowest-volume markets all had 0.
// Gamma /markets caps `limit` at 100 and its lowest-volume markets are brand-new markets with
// acceptingOrders = null, so a quiet set can instead be supplied as a JSON file (argv[5]).
const quietFile = process.argv[5];
const quiet = (quietFile
  ? (JSON.parse(readFileSync(quietFile, "utf8")) as { token: string; question: string; volume24hr: number | null }[])
  : await pick("volume24hr", true, 15, (m) => (m.volume24hr ?? 0) < 200)
).map((x) => ({ ...x, group: "quiet" }));
if (quiet.length === 0) throw new Error("No quiet markets selected; experiment would be vacuous");
const tokens = [...active, ...quiet];

interface Obs { pollAt: number; recvAt: number; ts: number; hash: string; via: "book" | "books" }
const obs = new Map<string, Obs[]>(tokens.map((t) => [t.token, []]));
const clock: { localBefore: number; server: number; localAfter: number }[] = [];

async function poll(i: number) {
  const pollAt = Date.now();
  // single /book for every token
  await Promise.all(tokens.map(async (t) => {
    const r = await fetch(`${POLYMARKET_HOSTS.clob}/book?token_id=${t.token}`);
    const recvAt = Date.now();
    if (r.status !== 200) return;
    const b = (await r.json()) as { timestamp: string; hash: string };
    obs.get(t.token)!.push({ pollAt, recvAt, ts: Number(b.timestamp), hash: b.hash, via: "book" });
  }));
  // batch /books every 6th poll
  if (i % 6 === 0) {
    const r = await fetch(`${POLYMARKET_HOSTS.clob}/books`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(tokens.map((t) => ({ token_id: t.token }))) });
    const recvAt = Date.now();
    if (r.status === 200) for (const b of (await r.json()) as { asset_id: string; timestamp: string; hash: string }[]) obs.get(b.asset_id)?.push({ pollAt, recvAt, ts: Number(b.timestamp), hash: b.hash, via: "books" });
  }
  if (i % 12 === 0) {
    const localBefore = Date.now();
    const s = Number(await (await fetch(`${POLYMARKET_HOSTS.clob}/time`)).text());
    clock.push({ localBefore, server: s * 1000, localAfter: Date.now() });
  }
}

const polls = Math.floor((minutes * 60) / intervalSec);
for (let i = 0; i < polls; i++) {
  const t0 = Date.now();
  await poll(i).catch(() => undefined);
  await new Promise((r) => setTimeout(r, Math.max(0, intervalSec * 1000 - (Date.now() - t0))));
}

// ---------- analysis
const perToken = tokens.map((t) => {
  const o = obs.get(t.token)!.filter((x) => x.via === "book");
  let hashChanges = 0, tsChanges = 0, tsChangedHashSame = 0, hashChangedTsSame = 0, tsBackwards = 0, tsAfterReceipt = 0;
  for (let i = 1; i < o.length; i++) {
    const h = o[i]!.hash !== o[i - 1]!.hash;
    const ts = o[i]!.ts !== o[i - 1]!.ts;
    if (h) hashChanges++;
    if (ts) tsChanges++;
    if (ts && !h) tsChangedHashSame++;
    if (h && !ts) hashChangedTsSame++;
    if (o[i]!.ts < o[i - 1]!.ts) tsBackwards++;
  }
  for (const x of o) if (x.ts > x.recvAt) tsAfterReceipt++;
  const lags = o.map((x) => x.recvAt - x.ts).sort((a, b) => a - b);
  const books = obs.get(t.token)!.filter((x) => x.via === "books");
  // does batch /books report the same timestamp/hash as the nearest single /book?
  let batchAgree = 0;
  for (const b of books) {
    const near = o.find((x) => x.pollAt === b.pollAt);
    if (near && near.hash === b.hash && near.ts === b.ts) batchAgree++;
  }
  return {
    group: t.group, question: t.question.slice(0, 70), volume24hr: t.volume24hr, polls: o.length,
    hashChanges, tsChanges, tsChangedHashSame, hashChangedTsSame, tsBackwards, tsAfterReceipt,
    lagMs: { min: lags[0] ?? null, p50: lags[Math.floor(lags.length / 2)] ?? null, max: lags.at(-1) ?? null },
    batch: { n: books.length, agreeWithSingle: batchAgree },
  };
});
const sum = (g: string, k: keyof (typeof perToken)[number]) => perToken.filter((p) => p.group === g).reduce((s, p) => s + (p[k] as number), 0);
const summary = {
  minutes, intervalSec, finishedAt: new Date().toISOString(),
  clockOffsetMs: clock.map((c) => Math.round(c.server - (c.localBefore + c.localAfter) / 2)),
  totals: Object.fromEntries(["active", "quiet"].map((g) => [g, {
    hashChanges: sum(g, "hashChanges"), tsChanges: sum(g, "tsChanges"),
    tsChangedHashSame: sum(g, "tsChangedHashSame"), hashChangedTsSame: sum(g, "hashChangedTsSame"),
    tsBackwards: sum(g, "tsBackwards"), tsAfterReceipt: sum(g, "tsAfterReceipt"),
  }])),
  perToken,
};
writeFileSync(`${outDir}/summary.json`, JSON.stringify(summary, null, 2));
writeFileSync(`${outDir}/observations.json`, JSON.stringify(Object.fromEntries(obs)));
console.log(JSON.stringify(summary.totals, null, 2));
