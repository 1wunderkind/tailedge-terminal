import { DEFAULT_PROFILE, executionLadder, expectedReturn, simpleAnnualizedReturn, topOfBook } from "@tailedge/core";
import { notFound } from "next/navigation";
import { getPool } from "../../../lib/db.ts";
import { marketById } from "../../../lib/queries.ts";
import { buildScannerRow, feeConfig, fmt, sensitivityGrid, toOrderBook } from "../../../lib/scanner-core.ts";

const MAX_BOOK_AGE_MS = Number(process.env["WEB_BOOK_MAX_AGE_S"] ?? 900) * 1000;

export default async function MarketPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const pool = getPool();
  if (!pool) return <p className="text-bad">DATABASE_URL is not configured.</p>;
  const m = await marketById(pool, id);
  if (!m) notFound();
  const now = Date.now();
  const row = buildScannerRow(m.stored, { nowMs: now, maxBookAgeMs: MAX_BOOK_AGE_MS });
  const fees = feeConfig(m.stored);
  const book = m.stored.book ? toOrderBook(m.stored.sourceMarketId, m.stored.book) : null;
  const ladder = book && book.asks.length ? executionLadder(book, "BUY", [25, 100, 500, 1000, 5000, 10000], fees.feesEnabled === null ? {} : { fees }) : [];
  const a = row.allInNoPrice === null ? null : Number(row.allInNoPrice);
  const top = book ? topOfBook(book) : null;

  return (
    <div className="space-y-5">
      <header>
        <a href="/scanner" className="text-[12px] text-muted hover:text-text">← Scanner</a>
        <h1 className="mt-1 text-lg font-semibold">{m.stored.question ?? m.stored.sourceMarketId}</h1>
        <p className="num text-[11px] text-muted">
          Gamma {m.stored.sourceMarketId} · condition {m.conditionId.slice(0, 10)}… · {m.protocolVersion} · {m.stored.category ?? "unknown"} ·
          ends {m.stored.endDate?.toISOString().slice(0, 16) ?? "—"}Z ({fmt.days(row.daysRemaining)} days) · first seen {m.firstSeenAt.toISOString().slice(0, 16)}Z
          {m.events.length ? ` · event: ${m.events.map((e) => e.title).join(", ")}` : ""}
        </p>
      </header>

      {m.stored.splitClause ? (
        <div className="border border-warn/60 bg-panel p-3 text-warn">
          The rules contain a <b>50/50 resolution clause</b>. In some markets this is the default outcome (a No share then redeems at 0.50). Review the rules before treating this market as a candidate.
        </div>
      ) : null}

      <section className="grid gap-4 lg:grid-cols-3">
        <div className="border border-line bg-panel p-4">
          <h2 className="mb-2 text-sm font-semibold">Research status</h2>
          <div className="mb-2">{row.filter.status.replace("_", " · ")}</div>
          <ul className="space-y-1 text-[12px]">
            {row.filter.failures.map((f) => <li key={f.code} className="text-bad">✕ {f.code}: {f.message}</li>)}
            {row.filter.notes.map((f) => <li key={f.code} className="text-warn">• {f.code}: {f.message}</li>)}
            {row.warnings.map((f, i) => <li key={i} className="text-muted">• {f.code}: {f.message}</li>)}
          </ul>
        </div>
        <div className="border border-line bg-panel p-4">
          <h2 className="mb-2 text-sm font-semibold">No book (stored REST snapshot)</h2>
          {book && top ? (
            <table className="datatable"><tbody>
              <tr><td className="text-muted">Best bid / ask</td><td className="num">{fmt.price(top.bestBid, 3)} / {fmt.price(top.bestAsk, 3)}</td></tr>
              <tr><td className="text-muted">Spread</td><td className="num">{top.spread === null ? "—" : `${(Number(top.spread) * 100).toFixed(2)} pp`}</td></tr>
              <tr><td className="text-muted">Midpoint (display only)</td><td className="num text-muted">{fmt.price(top.midpoint, 4)}</td></tr>
              <tr><td className="text-muted">Levels (stored / total)</td><td className="num">{book.bids.length}/{m.bidLevels ?? "—"} bids · {book.asks.length}/{m.askLevels ?? "—"} asks</td></tr>
              <tr><td className="text-muted">Confirmed</td><td className={row.freshness?.status === "CONFIRMED" ? "text-good" : "text-bad"}>{row.freshness ? `${row.freshness.status.toLowerCase()} · ${fmt.ago(row.freshness.sinceConfirmedMs)} ago` : "—"}</td></tr>
              <tr><td className="text-muted">Last book change (provider)</td><td className="num">{m.bookSourceTs?.toISOString().slice(0, 19) ?? "—"}Z</td></tr>
              <tr><td className="text-muted">Fees</td><td>{fees.feesEnabled === null ? "unknown" : fees.feesEnabled ? `taker rate ${fees.schedule?.rate} × p(1−p)` : "none (fee-free)"}</td></tr>
            </tbody></table>
          ) : <p className="text-muted">No book stored for this market (not a book candidate, or not fetched yet).</p>}
        </div>
        <div className="border border-line bg-panel p-4">
          <h2 className="mb-2 text-sm font-semibold">Execution ladder (buy No)</h2>
          {ladder.length ? (
            <table className="datatable">
              <thead><tr><th>USD</th><th className="text-right">VWAP</th><th className="text-right">All-in</th><th className="text-right">Levels</th><th>Depth</th></tr></thead>
              <tbody>{ladder.map((l) => (
                <tr key={l.target.value}>
                  <td className="num">{Number(l.target.value).toLocaleString("en-US")}</td>
                  <td className="num text-right">{fmt.price(l.vwap, 5)}</td>
                  <td className="num text-right">{fmt.price(l.allInPricePerShare, 5)}</td>
                  <td className="num text-right">{l.levelsConsumed}</td>
                  <td className={l.insufficientLiquidity ? "text-bad" : "text-muted"}>{l.insufficientLiquidity ? "insufficient (stored depth)" : "ok"}</td>
                </tr>
              ))}</tbody>
            </table>
          ) : <p className="text-muted">—</p>}
        </div>
      </section>

      <section className="border border-line bg-panel p-4">
        <h2 className="mb-1 text-sm font-semibold">Expected-return sensitivity (hypothetical probabilities)</h2>
        <p className="mb-2 text-[12px] text-muted">
          At the all-in price a = {fmt.price(row.allInNoPrice, 5)} for ${DEFAULT_PROFILE.executionNotionalUsdc}, the position breaks even at P(Yes) = {fmt.pct(row.breakEvenYes, 3)}.
          The rows below are <b>illustrative values of P(Yes), not forecasts</b>, centred on break-even so that losses are as visible as gains; if the event occurs the stake is lost (−100%). Simple annualisation over the days remaining is not a repeatable yield. 50/50 and fractional outcomes are not modelled here.
        </p>
        {a !== null && row.daysRemaining !== null && row.daysRemaining > 0 ? (
          <table className="datatable max-w-2xl">
            <thead><tr><th>Hypothetical P(Yes)</th><th></th><th className="text-right">Expected return</th><th className="text-right">Simple annualised</th></tr></thead>
            <tbody>{sensitivityGrid(a, top?.midpoint === null || top?.midpoint === undefined ? null : Number(top.midpoint)).map(({ q, label }) => {
              const er = expectedReturn(q, a);
              return (
                <tr key={q} className={label ? "font-semibold" : ""}>
                  <td className="num">{(q * 100).toFixed(2)}%</td>
                  <td className="text-[11px] text-muted">{label === "market-implied" ? "market-implied (1 − No midpoint)" : label ?? ""}</td>
                  <td className={`num text-right ${er >= 0 ? "text-good" : "text-bad"}`}>{fmt.pct(er, 2)}</td>
                  {/* Annualising a total loss is meaningless; the stake is simply lost. */}
                  <td className="num text-right">{label === "event occurs" ? <span className="text-muted">n/a</span> : fmt.pct(simpleAnnualizedReturn(er, row.daysRemaining!), 1)}</td>
                </tr>
              );
            })}</tbody>
          </table>
        ) : <p className="text-muted">Not available: no executable all-in price.</p>}
      </section>

      <section className="border border-line bg-panel p-4">
        <h2 className="mb-2 text-sm font-semibold">Resolution rules (v{m.rules[0]?.version ?? "—"}{m.rules.length > 1 ? `, ${m.rules.length} versions observed` : ""})</h2>
        <p className="mb-2 text-[11px] text-muted">Untrusted text from the market description, shown verbatim. The title is not a description of the settlement conditions.</p>
        <pre className="whitespace-pre-wrap text-[12px] leading-relaxed">{m.description ?? "—"}</pre>
        <p className="mt-2 text-[11px] text-muted">Resolution source: {m.resolutionSource ?? "not stated"}</p>
        {m.rules.length > 1 ? <p className="mt-1 text-[11px] text-warn">Rules text changed {m.rules.length - 1} time(s) since first observed: versions {m.rules.map((r) => `v${r.version} ${r.observedAt.toISOString().slice(0, 16)}Z`).join(", ")}.</p> : null}
      </section>

      <section className="border border-line bg-panel p-4">
        <h2 className="mb-2 text-sm font-semibold">Indicative Gamma quotes (hourly, Yes outcome; not executable)</h2>
        <table className="datatable max-w-2xl">
          <thead><tr><th>Received (UTC)</th><th className="text-right">Yes bid</th><th className="text-right">Yes ask</th><th className="text-right">Volume</th></tr></thead>
          <tbody>{m.snapshots.slice(0, 24).map((s) => (
            <tr key={s.receivedAt.toISOString()}><td className="num">{s.receivedAt.toISOString().slice(0, 16)}</td><td className="num text-right">{fmt.price(s.yesBid, 3)}</td><td className="num text-right">{fmt.price(s.yesAsk, 3)}</td><td className="num text-right">{fmt.usd(s.volume === null ? null : Number(s.volume))}</td></tr>
          ))}</tbody>
        </table>
        <p className="mt-2 text-[11px] text-muted">Outcome tokens: {m.tokens.map((t) => `${t.side} "${t.label}" ${t.assetId.slice(0, 12)}…`).join(" · ")}</p>
      </section>
    </div>
  );
}
