/**
 * Historical data coverage scan, stratified by market end-date year and quarter (research, read-only).
 *
 *   NODE_USE_ENV_PROXY=1 node --experimental-strip-types scripts/research/history-coverage.ts <outDir> [perQuarter=15] [minVolume=10000]
 *
 * Sample: closed Yes/No markets with volume >= minVolume whose endDate falls in each quarter
 * 2020Q1..2026Q4, first `perQuarter` by Gamma id ascending. This is a coverage probe, NOT a
 * representative sample of returns (ordering by id favours markets created early in each window).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { HttpClient, POLYMARKET_HOSTS, GammaMarketSchema, normalizeBinaryMarket, DataTokenSchema, resolutionFromTokens } from "@tailedge/providers";

const outDir = process.argv[2] ?? "./history-coverage-out";
const perQuarter = Number(process.argv[3] ?? 15);
const minVolume = Number(process.argv[4] ?? 10000);
mkdirSync(outDir, { recursive: true });

const gamma = new HttpClient({ baseUrl: POLYMARKET_HOSTS.gamma, maxRetries: 3 });
const data = new HttpClient({ baseUrl: POLYMARKET_HOSTS.data, maxRetries: 3 });

interface Row {
  year: number; quarter: number; marketId: string; question: string | null; version: string | null;
  createdAt: string | null; startDate: string | null; endDate: string | null; closedTime: string | null;
  normalized: boolean; rejectCodes: string[];
  outcome: string | null; outcomeError: string | null;
  hist: { points: number; firstTs: number | null; lastTs: number | null; resolutions: number[] } | null;
  hist3h: { points: number } | null;
  coverage: number | null; // fraction of [start or created, closed] covered by price history
  firstPointDelayDays: number | null;
  tradesFirst30d: boolean | null;
  /** Any trade at all for the condition in /v2/trades. */
  tradesAny: boolean | null;
  conditionId: string | null;
}

const rows: Row[] = [];
const seenMarketIds = new Set<string>(); // end_date_min and end_date_max are both inclusive
const toMs = (s: string | null | undefined) => (s ? Date.parse(s.replace(" ", "T").replace(/\+00$/, "Z")) : NaN);

async function scanMarket(raw: unknown, year: number, quarter: number): Promise<Row> {
  const m = GammaMarketSchema.parse(raw);
  const n = normalizeBinaryMarket(m);
  const row: Row = {
    year, quarter, marketId: m.id, question: m.question ?? null, version: m.version ?? null,
    createdAt: m.createdAt ?? null, startDate: m.startDate ?? null, endDate: m.endDate ?? null, closedTime: m.closedTime ?? null,
    normalized: n.ok, rejectCodes: n.ok ? [] : n.error.map((e) => e.code),
    outcome: null, outcomeError: null, hist: null, hist3h: null, coverage: null, firstPointDelayDays: null, tradesFirst30d: null, tradesAny: null, conditionId: m.conditionId ?? null,
  };
  if (!n.ok) return row;
  const b = n.value;
  const tok = await data.get("/v2/tokens", { condition: b.conditionId });
  if (tok.ok && tok.value.status === 200) {
    const parsed = ((tok.value.body as { data?: unknown[] }).data ?? []).map((t) => DataTokenSchema.safeParse(t)).filter((p) => p.success).map((p) => p.data!);
    const r = resolutionFromTokens(b.conditionId, parsed);
    if (r.ok) row.outcome = r.value?.outcome ?? "UNRESOLVED";
    else row.outcomeError = r.error.code;
  } else row.outcomeError = "HTTP";
  const h = await data.get("/v2/prices-history", { token_id: b.no.assetId, interval: "max" });
  if (h.ok && h.value.status === 200) {
    const pts = ((h.value.body as { data?: { timestamp: number; resolution_seconds: number }[] }).data ?? []);
    row.hist = { points: pts.length, firstTs: pts[0]?.timestamp ?? null, lastTs: pts.at(-1)?.timestamp ?? null, resolutions: [...new Set(pts.map((p) => p.resolution_seconds))] };
    const start = Math.min(...[toMs(m.startDate), toMs(m.createdAt)].filter((x) => Number.isFinite(x)));
    const end = toMs(m.closedTime) || toMs(m.endDate);
    if (pts.length && Number.isFinite(start) && Number.isFinite(end) && end > start) {
      const covered = Math.min(end, pts.at(-1)!.timestamp * 1000) - Math.max(start, pts[0]!.timestamp * 1000);
      row.coverage = Math.max(0, Math.min(1, covered / (end - start)));
      row.firstPointDelayDays = (pts[0]!.timestamp * 1000 - start) / 86_400_000;
    } else if (!pts.length) row.coverage = 0;
  }
  const h3 = await data.get("/v2/prices-history", { token_id: b.no.assetId, interval: "max", bucket_seconds: 10800 });
  if (h3.ok && h3.value.status === 200) row.hist3h = { points: ((h3.value.body as { data?: unknown[] }).data ?? []).length };
  const start = Math.min(...[toMs(m.startDate), toMs(m.createdAt)].filter((x) => Number.isFinite(x)));
  if (Number.isFinite(start)) {
    const t = await data.get("/v2/trades", { condition: b.conditionId, start: Math.floor(start / 1000), end: Math.floor(start / 1000) + 30 * 86400, limit: 1 });
    if (t.ok && t.value.status === 200) row.tradesFirst30d = (((t.value.body as { data?: unknown[] }).data) ?? []).length > 0;
  }
  const ta = await data.get("/v2/trades", { condition: b.conditionId, limit: 1 });
  if (ta.ok && ta.value.status === 200) row.tradesAny = (((ta.value.body as { data?: unknown[] }).data) ?? []).length > 0;
  return row;
}

for (let year = 2020; year <= 2026; year++) {
  for (let q = 1; q <= 4; q++) {
    const from = new Date(Date.UTC(year, (q - 1) * 3, 1)).toISOString();
    const to = new Date(Date.UTC(year, q * 3, 1)).toISOString();
    const r = await gamma.get("/markets", { closed: "true", end_date_min: from, end_date_max: to, volume_num_min: minVolume, order: "id", ascending: "true", limit: 100 });
    if (!r.ok || r.value.status !== 200) { console.error("gamma fail", year, q); continue; }
    const candidates = (r.value.body as unknown[])
      .filter((m) => (m as { outcomes?: string }).outcomes === '["Yes", "No"]' && !seenMarketIds.has(String((m as { id?: string }).id)))
      .slice(0, perQuarter);
    for (const m of candidates) seenMarketIds.add(String((m as { id?: string }).id));
    for (let i = 0; i < candidates.length; i += 5) {
      const batch = await Promise.all(candidates.slice(i, i + 5).map((m) => scanMarket(m, year, q).catch((e) => ({ year, quarter: q, marketId: String((m as { id?: string }).id), error: String(e) }) as unknown as Row)));
      rows.push(...batch);
    }
    console.error(`${year}Q${q}: ${candidates.length} markets (gamma returned ${(r.value.body as unknown[]).length})`);
  }
}

// ---------- aggregate per year
const byYear = [...new Set(rows.map((r) => r.year))].map((year) => {
  const rs = rows.filter((r) => r.year === year);
  const ok = rs.filter((r) => r.normalized);
  const withHist = ok.filter((r) => (r.hist?.points ?? 0) > 0);
  const cov = withHist.map((r) => r.coverage ?? 0).sort((a, b) => a - b);
  const delays = withHist.map((r) => r.firstPointDelayDays ?? NaN).filter(Number.isFinite).sort((a, b) => a - b);
  const firstPoint = withHist.map((r) => r.hist!.firstTs!).sort((a, b) => a - b)[0];
  return {
    year, sampled: rs.length, normalized: ok.length,
    versions: Object.fromEntries([...new Set(rs.map((r) => r.version))].map((v) => [String(v), rs.filter((r) => r.version === v).length])),
    rejectCodes: [...new Set(rs.flatMap((r) => r.rejectCodes))],
    outcome: { NO: ok.filter((r) => r.outcome === "NO").length, YES: ok.filter((r) => r.outcome === "YES").length, SPLIT: ok.filter((r) => r.outcome === "SPLIT_50_50").length, unresolved: ok.filter((r) => r.outcome === "UNRESOLVED").length, error: ok.filter((r) => r.outcomeError).length },
    priceHistoryAvailable: withHist.length,
    priceHistory3hAvailable: ok.filter((r) => (r.hist3h?.points ?? 0) > 0).length,
    coverageMedian: cov.length ? cov[Math.floor(cov.length / 2)] : null,
    coverageP10: cov.length ? cov[Math.floor(cov.length * 0.1)] : null,
    firstPointDelayDaysMedian: delays.length ? delays[Math.floor(delays.length / 2)] : null,
    earliestPricePoint: firstPoint ? new Date(firstPoint * 1000).toISOString() : null,
    tradesInFirst30d: ok.filter((r) => r.tradesFirst30d === true).length,
    tradesChecked: ok.filter((r) => r.tradesFirst30d !== null).length,
    tradesAny: ok.filter((r) => r.tradesAny === true).length,
  };
});
writeFileSync(`${outDir}/rows.json`, JSON.stringify(rows, null, 1));
writeFileSync(`${outDir}/by-year.json`, JSON.stringify({ generatedAt: new Date().toISOString(), perQuarter, minVolume, byYear }, null, 2));
console.log(JSON.stringify(byYear, null, 1));
