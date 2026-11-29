import { DEFAULT_PROFILE } from "@tailedge/core";
import { getPool } from "../../lib/db.ts";
import { scannerMarkets } from "../../lib/queries.ts";
import { buildScannerRow, fmt, type ScannerRow } from "../../lib/scanner-core.ts";

const MAX_BOOK_AGE_MS = Number(process.env["WEB_BOOK_MAX_AGE_S"] ?? 900) * 1000;
type View = "candidates" | "rejected" | "all";

const STATUS_LABEL: Record<ScannerRow["filter"]["status"], { text: string; cls: string }> = {
  candidate: { text: "candidate", cls: "text-good" },
  candidate_unverified: { text: "candidate · unverified", cls: "text-warn" },
  rejected: { text: "rejected", cls: "text-muted" },
};

export default async function ScannerPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const view: View = sp["view"] === "rejected" || sp["view"] === "all" ? sp["view"] : "candidates";
  const category = typeof sp["category"] === "string" && sp["category"] ? sp["category"] : null;
  const pool = getPool();
  if (!pool) return <p className="text-bad">DATABASE_URL is not configured.</p>;
  const now = Date.now();
  const p = DEFAULT_PROFILE;
  const rows = (await scannerMarkets(pool, new Date(now), p)).map((m) => buildScannerRow(m, { nowMs: now, maxBookAgeMs: MAX_BOOK_AGE_MS }));
  const categories = [...new Set(rows.map((r) => r.category ?? "unknown"))].sort();
  const shown = rows
    .filter((r) => (view === "all" ? true : view === "rejected" ? r.filter.status === "rejected" : r.filter.status !== "rejected"))
    .filter((r) => category === null || (r.category ?? "unknown") === category)
    .sort((a, b) => (a.breakEvenYes ?? -1) === (b.breakEvenYes ?? -1) ? (b.volumeUsdc ?? 0) - (a.volumeUsdc ?? 0) : (b.breakEvenYes ?? -1) - (a.breakEvenYes ?? -1));
  const counts = { candidates: rows.filter((r) => r.filter.status !== "rejected").length, rejected: rows.filter((r) => r.filter.status === "rejected").length, all: rows.length };
  const link = (v: View, c: string | null = category) => `/scanner?view=${v}${c ? `&category=${encodeURIComponent(c)}` : ""}`;

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-lg font-semibold">Market Scanner</h1>
        <p className="max-w-4xl text-muted">
          Profile <span className="num text-text">{p.name}@{p.version}</span>: executable No {p.minNoPrice}–{p.maxNoPrice} (all-in, ${p.executionNotionalUsdc} from the stored book),
          {" "}{p.minDaysRemaining}–{p.maxDaysRemaining} days, volume ≥ ${p.minVolumeUsdc.toLocaleString("en-US")}, spread ≤ {p.maxSpread * 100} pp, excluding {p.excludedCategories.join(", ")}.
          {" "}Thresholds are <b>unvalidated research assumptions</b>. No forecasts exist yet, so no market is a verified opportunity: <b>break-even P(Yes)</b> is the
          probability below which buying No at the shown all-in price would have positive expected value, not an estimate of that probability.
        </p>
      </header>

      <nav className="flex flex-wrap items-center gap-2 text-[12px]">
        {(["candidates", "rejected", "all"] as View[]).map((v) => (
          <a key={v} href={link(v)} className={`border px-2 py-1 ${view === v ? "border-accent text-accent" : "border-line text-muted hover:text-text"}`}>{v} ({counts[v]})</a>
        ))}
        <span className="ml-3 text-muted">category:</span>
        <a href={link(view, null)} className={category === null ? "text-accent" : "text-muted hover:text-text"}>all</a>
        {categories.map((c) => <a key={c} href={link(view, c)} className={category === c ? "text-accent" : "text-muted hover:text-text"}>{c}</a>)}
      </nav>

      <div className="max-h-[75vh] overflow-auto border border-line">
        <table className="datatable">
          <thead>
            <tr>
              <th>Market</th><th>Category</th><th className="text-right">Days</th><th className="text-right">No bid</th><th className="text-right">No ask</th>
              <th className="text-right">Spread</th><th className="text-right">All-in No (${p.executionNotionalUsdc})</th><th className="text-right">Break-even P(Yes)</th>
              <th className="text-right">Forecast</th><th className="text-right">Volume</th><th>Book</th><th>Status · reasons</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <td className="max-w-[28rem]"><a className="text-accent hover:underline" href={`/markets/${r.id}`}>{r.question ?? r.sourceMarketId}</a></td>
                <td className="text-muted">{r.category ?? "unknown"}</td>
                <td className="num text-right">{fmt.days(r.daysRemaining)}</td>
                <td className="num text-right">{fmt.price(r.bestBid, 3)}</td>
                <td className="num text-right">{fmt.price(r.bestAsk, 3)}</td>
                <td className="num text-right">{r.spread === null ? "—" : `${(Number(r.spread) * 100).toFixed(1)} pp`}</td>
                <td className="num text-right">{fmt.price(r.allInNoPrice, 5)}</td>
                <td className="num text-right">{fmt.pct(r.breakEvenYes)}</td>
                <td className="num text-right text-muted" title="No independent forecast exists (Phase 3)">—</td>
                <td className="num text-right">{fmt.usd(r.volumeUsdc)}</td>
                <td className={`whitespace-nowrap ${r.freshness === null ? "text-muted" : r.freshness.status === "CONFIRMED" ? "text-good" : "text-bad"}`}>
                  {r.freshness === null ? "none" : `${r.freshness.status.toLowerCase()} ${fmt.ago(r.freshness.sinceConfirmedMs)}`}
                </td>
                <td>
                  <span className={STATUS_LABEL[r.filter.status].cls}>{STATUS_LABEL[r.filter.status].text}</span>
                  {r.filter.failures.length ? <div className="text-[11px] text-muted">{r.filter.failures.map((f) => f.code.replace(/^FILTER_/, "")).join(", ")}</div> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 ? <p className="p-4 text-muted">No markets in this view.</p> : null}
      </div>
      <p className="text-[11px] text-muted">Books: REST snapshots refreshed by the worker (≤ 3,000 candidates per cycle), confirmed when received within {fmt.ago(MAX_BOOK_AGE_MS)}. The midpoint is never used as a price.</p>
    </div>
  );
}
