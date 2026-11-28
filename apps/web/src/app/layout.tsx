import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { getPool } from "../lib/db.ts";

export const metadata: Metadata = { title: "TailEdge Terminal", description: "Event probability and tail-risk research (paper trading only)" };

// Every page reads live database state; nothing is statically pre-rendered.
export const dynamic = "force-dynamic";

const NAV: { section: string; items: { href?: string; label: string }[] }[] = [
  { section: "MONITOR", items: [{ href: "/", label: "Command Center" }, { href: "/scanner", label: "Market Scanner" }, { label: "Opportunity Radar" }, { label: "Order Books" }] },
  { section: "INTELLIGENCE", items: [{ label: "Probability Lab" }, { label: "Resolution Analysis" }, { label: "Structural Research" }, { label: "Wallet Research" }] },
  { section: "PORTFOLIO", items: [{ label: "Paper Portfolio" }, { label: "Risk Clusters" }, { label: "Backtesting Lab" }] },
  { section: "SYSTEM", items: [{ href: "/data-quality", label: "Data Quality" }, { href: "/api/health", label: "Health (JSON)" }] },
];

async function dataMode(): Promise<string | null> {
  const pool = getPool();
  if (!pool) return null;
  try {
    const r = await pool.query(`SELECT value FROM settings WHERE key = 'data_mode' ORDER BY version DESC LIMIT 1`);
    return r.rowCount ? String(r.rows[0].value) : null;
  } catch {
    return null;
  }
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const mode = await dataMode();
  const badge =
    mode === "live" ? { text: "LIVE DATA", cls: "border-good text-good" }
    : mode === "demo" ? { text: "DEMO FIXTURES", cls: "border-warn text-warn" }
    : { text: "NO DATA", cls: "border-bad text-bad" };
  return (
    <html lang="en">
      <body className="min-h-screen text-[13px]">
        <div className="flex min-h-screen">
          <aside className="w-52 shrink-0 border-r border-line bg-panel px-3 py-4">
            <div className="mb-1 text-sm font-semibold tracking-wide text-text">TailEdge Terminal</div>
            <div className="mb-4 text-[11px] text-muted">Research · paper trading only</div>
            <div className={`mb-5 inline-block border px-2 py-0.5 text-[10px] font-semibold tracking-wider ${badge.cls}`}>{badge.text}</div>
            {NAV.map((g) => (
              <div key={g.section} className="mb-4">
                <div className="mb-1 text-[10px] tracking-widest text-muted">{g.section}</div>
                {g.items.map((i) =>
                  i.href ? (
                    <a key={i.label} href={i.href} className="block rounded px-2 py-1 text-text hover:bg-line">{i.label}</a>
                  ) : (
                    <div key={i.label} className="block px-2 py-1 text-muted/60" title="Not built yet">{i.label} <span className="text-[10px]">· planned</span></div>
                  ),
                )}
              </div>
            ))}
          </aside>
          <main className="min-w-0 flex-1 px-6 py-5">{children}</main>
        </div>
      </body>
    </html>
  );
}
