/**
 * Opt-in LIVE read-only smoke test of the TailEdge Polymarket adapters.
 * Makes a handful of public GET/POST requests; no credentials, no order endpoints.
 *
 *   npm run smoke:live            (behind an HTTPS proxy: NODE_USE_ENV_PROXY=1 npm run smoke:live)
 *
 * Prints a JSON report. Exit code 1 if any check fails.
 */
import { hasBlockingIssue } from "@tailedge/shared";
import { executionLadder, topOfBook } from "@tailedge/core";
import { ClobClient, DataApiClient, GammaClient, newSummary, normalizeBinaryMarket, resolutionFromTokens } from "@tailedge/providers";

const results: { check: string; ok: boolean; detail: unknown }[] = [];
const record = (check: string, ok: boolean, detail: unknown) => results.push({ check, ok, detail });
const startedAt = new Date().toISOString();

const gamma = new GammaClient({ maxRetries: 2 });
const clob = new ClobClient({ maxRetries: 2 });
const data = new DataApiClient({ maxRetries: 2 });

// 1. Discovery: 3 pages of open markets, normalised
const summary = newSummary();
const normalized = [];
let rejected = 0;
const rejectCodes: Record<string, number> = {};
for await (const page of gamma.listMarkets({ closed: false, limit: 100, maxPages: 3 }, summary)) {
  for (const m of page.markets) {
    const r = normalizeBinaryMarket(m);
    if (r.ok) normalized.push(r.value);
    else {
      rejected++;
      for (const e of r.error) rejectCodes[e.code] = (rejectCodes[e.code] ?? 0) + 1;
    }
  }
}
record("gamma.listMarkets 3 pages", summary.pages === 3 && summary.valid > 0 && summary.issues.filter((i) => i.severity === "error").length === 0, {
  ...summary,
  normalizedBinary: normalized.length,
  rejected,
  rejectCodes,
});

// 2. Order books for the No tokens of the first 20 accepting markets (batch)
const sample = normalized.filter((m) => m.status.acceptingOrders && m.status.enableOrderBook).slice(0, 20);
const books = await clob.getBooks(sample.map((m) => m.no.assetId));
let okBooks = 0;
let blocked = 0;
const ladders: unknown[] = [];
for (const m of sample) {
  const b = books.get(m.no.assetId);
  if (!b || !b.ok) continue;
  okBooks++;
  if (hasBlockingIssue(b.value.issues)) {
    blocked++;
    continue;
  }
  if (ladders.length < 3 && m.fees.feesEnabled !== null) {
    const l = executionLadder(b.value.book, "BUY", [100, 1000], { fees: m.fees });
    ladders.push({
      question: m.question,
      top: topOfBook(b.value.book),
      sourceTs: new Date(b.value.sourceTimestamp.epochMs).toISOString(),
      receiptLagMs: b.value.receivedAtMs - b.value.sourceTimestamp.epochMs,
      ladder: l.map((x) => ({ usdc: x.target.value, vwap: x.vwap, allIn: x.allInPricePerShare, levels: x.levelsConsumed, insufficient: x.insufficientLiquidity })),
    });
  }
}
record("clob.getBooks batch (No tokens)", okBooks > 0, { requested: sample.length, returned: okBooks, withBlockingIssues: blocked, ladders });

// 3. Single book round-trip
if (sample[0]) {
  const one = await clob.getBook(sample[0].no.assetId);
  record("clob.getBook single", one.ok, one.ok ? { issues: one.value.issues.map((i) => i.code), hash: one.value.hash } : one.error);
}

// 4. Resolution of a known 2024 market via Data API v2 tokens
const NUKE = "0x2efa6f490f03e75f573d2c4a90bf24e71fa6db5878ca09fd3b6698e3d4a293b4";
const t = await data.tokens(NUKE);
const res = t.ok ? resolutionFromTokens(NUKE, t.value) : t;
record("data.tokens resolution (nuclear 2024 -> NO)", res.ok && res.value?.outcome === "NO", res.ok ? res.value : res.error);

const report = { startedAt, finishedAt: new Date().toISOString(), results };
console.log(JSON.stringify(report, null, 2));
process.exit(results.every((r) => r.ok) ? 0 : 1);
