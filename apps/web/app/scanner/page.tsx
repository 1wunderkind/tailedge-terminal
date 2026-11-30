import { Client } from "pg";

export const dynamic = "force-dynamic";

interface ScannerRow {
  externalId: string;
  title: string;
  category: string;
  deadline: string | null;
  volume: string | null;
  feeStatus: string;
  noTokenIndex: number | null;
  executableNoAsk: string | null;
  bookSource: string | null;
}

interface ScannerData {
  state: "rows" | "empty" | "unavailable";
  total: number | null;
  rows: ScannerRow[];
}

export default async function ScannerPage() {
  const data = await loadScanner();
  return (
    <main>
      <p className="muted">TailEdge Terminal · Scanner</p>
      <h1>Market scanner</h1>
      <p>None of these rows is a verified opportunity. No independent forecast is attached.</p>
      <p>The executable No price is the best ask on the latest stored book. A missing book stays unavailable.</p>
      {data.state === "unavailable" ? <p>Stored markets are unavailable.</p> : null}
      {data.state === "empty" ? <p>No stored markets are loaded for this screen.</p> : null}
      {data.state === "rows" ? (
        <>
          <p>{data.total} markets are stored. Showing {data.rows.length}.</p>
          <table>
            <thead>
              <tr>
                <th>Market</th>
                <th>Category</th>
                <th>Deadline</th>
                <th>Volume</th>
                <th>Fee</th>
                <th>No ask</th>
                <th>Book time</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={row.externalId}>
                  <td>{row.title}</td>
                  <td>{row.category}</td>
                  <td>{row.deadline ?? "unavailable"}</td>
                  <td>{row.volume ?? "unavailable"}</td>
                  <td>{row.feeStatus}</td>
                  <td>{row.executableNoAsk ?? "unavailable"}</td>
                  <td>{row.bookSource ?? "unavailable"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}
    </main>
  );
}

function formatDeadline(value: Date | string | null): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

async function loadScanner(): Promise<ScannerData> {
  if (!process.env.DATABASE_URL) return { state: "unavailable", total: null, rows: [] };
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  try {
    await client.connect();
    const total = await client.query<{ n: number }>("select count(*)::int as n from markets");
    const listed = await client.query<{
      external_id: string;
      title: string;
      category: string | null;
      deadline_source: Date | null;
      volume: string | null;
      fee_rate_status: string;
      source_index: number | null;
      best_ask: string | null;
      book_source: Date | string | null;
    }>(
      `select m.external_id, m.title, m.category, m.deadline_source, m.volume::text as volume,
              m.fee_rate_status, t.source_index, ask.best_ask, book.source_timestamp as book_source
       from markets m
       left join outcome_tokens t on t.market_id = m.id and t.label_normalized = 'no'
       left join lateral (
         select bs.id, bs.source_timestamp
         from book_snapshots bs
         where bs.token_id = t.token_id and bs.quality = 'ok'
         order by bs.source_timestamp desc
         limit 1
       ) book on true
       left join lateral (
         select min(price)::text as best_ask
         from book_levels
         where snapshot_id = book.id and side = 'ask'
       ) ask on true
       order by m.volume desc nulls last, m.external_id
       limit 40`,
    );
    const count = total.rows[0]?.n ?? 0;
    return {
      state: count === 0 ? "empty" : "rows",
      total: count,
      rows: listed.rows.map((row) => ({
        externalId: row.external_id,
        title: row.title,
        category: row.category ?? "other",
        deadline: formatDeadline(row.deadline_source),
        volume: row.volume,
        feeStatus: row.fee_rate_status,
        noTokenIndex: row.source_index,
        executableNoAsk: row.best_ask,
        bookSource: formatDeadline(row.book_source),
      })),
    };
  } catch {
    return { state: "unavailable", total: null, rows: [] };
  } finally {
    await client.end().catch(() => undefined);
  }
}
