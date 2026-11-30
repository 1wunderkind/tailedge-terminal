import { getPool } from "../../lib/db.ts";
import { dataQuality } from "../../lib/queries.ts";

export default async function DataQualityPage() {
  const pool = getPool();
  if (!pool) return <p className="text-bad">DATABASE_URL is not configured.</p>;
  const q = await dataQuality(pool);
  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-lg font-semibold">Data Quality</h1>
        <p className="text-muted">Rejected market structures and book issues are kept with reason codes; nothing is silently dropped.</p>
      </header>
      <section className="grid gap-4 md:grid-cols-2">
        <div className="border border-line bg-panel p-4">
          <h2 className="mb-2 text-sm font-semibold">Market rejections by reason</h2>
          <table className="datatable"><thead><tr><th>Reason code</th><th className="text-right">Markets</th></tr></thead>
            <tbody>{q.rejectionCodes.map((r) => <tr key={r.code}><td className="num">{r.code}</td><td className="num text-right">{r.markets.toLocaleString("en-US")}</td></tr>)}</tbody>
          </table>
          {q.rejectionCodes.length === 0 ? <p className="text-muted">None.</p> : null}
        </div>
        <div className="border border-line bg-panel p-4">
          <h2 className="mb-2 text-sm font-semibold">Current-book issues</h2>
          <table className="datatable"><thead><tr><th>Issue code</th><th className="text-right">Books</th></tr></thead>
            <tbody>{q.bookIssueCodes.map((r) => <tr key={r.code}><td className="num">{r.code}</td><td className="num text-right">{r.books.toLocaleString("en-US")}</td></tr>)}</tbody>
          </table>
          {q.bookIssueCodes.length === 0 ? <p className="text-muted">None recorded.</p> : null}
        </div>
      </section>
      <section className="border border-line bg-panel p-4">
        <h2 className="mb-2 text-sm font-semibold">Discovery runs</h2>
        <table className="datatable">
          <thead><tr><th>#</th><th>Started (UTC)</th><th>Duration</th><th>Complete</th><th className="text-right">Pages</th><th className="text-right">Seen</th><th className="text-right">New</th><th className="text-right">Changed</th><th className="text-right">Unchanged</th><th className="text-right">Rejected</th><th className="text-right">Out of scope</th></tr></thead>
          <tbody>{q.runs.map((r) => (
            <tr key={r.id}>
              <td className="num">{r.id}</td><td className="num">{r.startedAt.toISOString().slice(0, 19)}</td>
              <td className="num">{r.finishedAt ? `${Math.round((r.finishedAt.getTime() - r.startedAt.getTime()) / 1000)} s` : "running"}</td>
              <td className={r.complete ? "text-good" : "text-bad"}>{String(r.complete)}</td>
              {[r.pages, r.seen, r.persistedNew, r.changed, r.unchanged, r.rejected, r.outOfScope].map((n, i) => <td key={i} className="num text-right">{n.toLocaleString("en-US")}</td>)}
            </tr>
          ))}</tbody>
        </table>
      </section>
      <section className="border border-line bg-panel p-4">
        <h2 className="mb-2 text-sm font-semibold">Most recently seen rejections</h2>
        <table className="datatable"><thead><tr><th>Gamma id</th><th>Question</th><th>Reasons</th><th>Last seen (UTC)</th></tr></thead>
          <tbody>{q.recentRejections.map((r) => (
            <tr key={`${r.sourceMarketId}-${r.codes.join()}`}><td className="num">{r.sourceMarketId}</td><td>{r.question ?? "—"}</td><td className="num text-[11px]">{r.codes.join(", ")}</td><td className="num">{r.lastSeenAt?.toISOString().slice(0, 16) ?? "—"}</td></tr>
          ))}</tbody>
        </table>
      </section>
    </div>
  );
}
