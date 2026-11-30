import { getPool } from "../lib/db.ts";
import { commandCenter } from "../lib/queries.ts";
import { fmt } from "../lib/scanner-core.ts";

const MAX_BOOK_AGE_MS = Number(process.env["WEB_BOOK_MAX_AGE_S"] ?? 900) * 1000;
const WORKER_STALE_MS = 60_000;

function Stat({ label, value, note, tone }: { label: string; value: string; note?: string | undefined; tone?: "good" | "warn" | "bad" | undefined }) {
  const color = tone === "good" ? "text-good" : tone === "warn" ? "text-warn" : tone === "bad" ? "text-bad" : "text-text";
  return (
    <div className="border border-line bg-panel px-4 py-3">
      <div className="text-[10px] tracking-widest text-muted">{label}</div>
      <div className={`num mt-1 text-xl ${color}`}>{value}</div>
      {note ? <div className="mt-1 text-[11px] text-muted">{note}</div> : null}
    </div>
  );
}

export default async function CommandCenterPage() {
  const pool = getPool();
  if (!pool) return <p className="text-bad">DATABASE_URL is not configured.</p>;
  const now = new Date();
  const c = await commandCenter(pool, now, MAX_BOOK_AGE_MS);
  const worker = c.workers[0] ?? null;
  const workerAge = worker ? now.getTime() - worker.lastBeatAt.getTime() : null;
  const run = c.lastRun;
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-lg font-semibold">Command Center</h1>
        <p className="text-muted">Measured values from the database at {now.toISOString().slice(0, 19)}Z. Data mode: <span className="num">{c.dataMode ?? "—"}</span>; schema {c.schemaVersion ?? "—"}.</p>
      </header>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="MARKETS STORED" value={c.markets.toLocaleString("en-US")} note={`${c.openMarkets.toLocaleString("en-US")} open`} />
        <Stat label="LAST DISCOVERY SEEN" value={run ? run.seen.toLocaleString("en-US") : "—"} note={run ? `${run.outOfScope.toLocaleString("en-US")} out of scope (not stored)` : "no completed run"} />
        <Stat label="REJECTED STRUCTURES" value={c.rejections.toLocaleString("en-US")} note="inspect under Data Quality" />
        <Stat label="50/50 CLAUSE (REVIEW)" value={c.splitClauseMarkets.toLocaleString("en-US")} tone={c.splitClauseMarkets ? "warn" : undefined} note="blocked from qualifying" />
        <Stat label="CANDIDATE BOOKS" value={c.currentBooks.toLocaleString("en-US")} note={`${c.freshBooks.toLocaleString("en-US")} confirmed ≤ ${fmt.ago(MAX_BOOK_AGE_MS)}`} tone={c.currentBooks && c.freshBooks === c.currentBooks ? "good" : c.currentBooks ? "warn" : undefined} />
        <Stat label="ARCHIVED BOOK SNAPSHOTS" value={c.archivedBookSnapshots.toLocaleString("en-US")} note="hourly per candidate" />
        <Stat label="WORKER" value={worker ? (workerAge! <= WORKER_STALE_MS ? "alive" : "stale") : "none"} tone={worker ? (workerAge! <= WORKER_STALE_MS ? "good" : "bad") : "bad"} note={worker ? `${worker.workerId} · beat ${fmt.ago(workerAge)} ago` : "no heartbeat recorded"} />
        <Stat label="FORECAST COVERAGE" value="0" note="Phase 3 not built: no forecasts exist" />
      </section>

      <section className="border border-line bg-panel p-4">
        <h2 className="mb-2 text-sm font-semibold">Last discovery run</h2>
        {run ? (
          <div className="grid gap-4 md:grid-cols-2">
            <table className="datatable">
              <tbody>
                <tr><td className="text-muted">Window</td><td className="num">{run.startedAt.toISOString().slice(11, 19)} → {run.finishedAt?.toISOString().slice(11, 19) ?? "—"} UTC</td></tr>
                <tr><td className="text-muted">Complete pagination</td><td className={run.complete ? "text-good" : "text-bad"}>{String(run.complete)}</td></tr>
                <tr><td className="text-muted">New / changed / unchanged</td><td className="num">{run.persistedNew} / {run.changed} / {run.unchanged}</td></tr>
                <tr><td className="text-muted">Rejected / out of scope</td><td className="num">{run.rejected} / {run.outOfScope}</td></tr>
              </tbody>
            </table>
            <table className="datatable">
              <thead><tr><th>Category (seen)</th><th className="text-right">Markets</th></tr></thead>
              <tbody>
                {Object.entries(run.byCategory).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
                  <tr key={k}><td>{k}</td><td className="num text-right">{v.toLocaleString("en-US")}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="text-muted">No completed discovery run yet.</p>}
      </section>

      {c.recentFailures.length ? (
        <section className="border border-bad/40 bg-panel p-4">
          <h2 className="mb-2 text-sm font-semibold text-bad">Recent job failures</h2>
          <table className="datatable"><tbody>
            {c.recentFailures.map((f, i) => (
              <tr key={i}><td className="num">{f.observedAt.toISOString().slice(0, 19)}</td><td>{f.component}</td><td>{f.status}</td><td className="text-muted">{String(f.detail["error"] ?? "")}</td></tr>
            ))}
          </tbody></table>
        </section>
      ) : null}
    </div>
  );
}
