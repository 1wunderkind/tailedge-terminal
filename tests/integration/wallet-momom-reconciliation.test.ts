import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Reproduces the externally supplied "momom" case-study figures from the public
 * Data API v2 response captured on 2026-11-28 (GET /v2/positions?status=CLOSED).
 *
 * Methodology that reproduces the case study EXACTLY:
 *   deployed capital per position = avg_price * total_size
 *   bucket by avg_price: < 0.90, [0.90, 0.95), >= 0.95
 *   profit = realized_pnl ; holding period = last_event_at - first_entry_at, capital-weighted
 * Caveats (see docs/research/REFERENCE_WALLET_MOMOM.md): this is gross per-position
 * deployment, not peak capital; it ignores capital recycling, open positions,
 * and treats an early exit (the only loss) the same as a settlement.
 */
interface Pos {
  outcome: string;
  avg_price: number;
  total_size: number;
  realized_pnl: number;
  first_entry_at: number;
  last_event_at: number;
  title: string;
}
const closed = (
  JSON.parse(readFileSync(new URL("../fixtures/polymarket/raw/data_positions_closed_momom.json", import.meta.url), "utf8")) as { data: Pos[] }
).data;

const bucket = (p: number) => (p < 0.9 ? "<0.90" : p < 0.95 ? "0.90-0.95" : ">=0.95");

describe("momom case-study reconciliation", () => {
  it("has 43 closed positions, 42 No and 1 Yes, 42 profitable", () => {
    expect(closed).toHaveLength(43);
    expect(closed.filter((p) => p.outcome === "No")).toHaveLength(42);
    expect(closed.filter((p) => p.realized_pnl > 0)).toHaveLength(42);
  });

  it("reproduces the bucketed figures to the dollar", () => {
    const agg = new Map<string, { n: number; wins: number; deployed: number; pnl: number }>();
    for (const p of closed) {
      const k = bucket(p.avg_price);
      const a = agg.get(k) ?? { n: 0, wins: 0, deployed: 0, pnl: 0 };
      a.n++;
      a.wins += p.realized_pnl > 0 ? 1 : 0;
      a.deployed += p.avg_price * p.total_size;
      a.pnl += p.realized_pnl;
      agg.set(k, a);
    }
    const r = (k: string) => {
      const a = agg.get(k)!;
      return { n: a.n, wins: a.wins, deployed: Math.round(a.deployed), pnl: Math.round(a.pnl) };
    };
    expect(r("<0.90")).toEqual({ n: 8, wins: 8, deployed: 490405, pnl: 62665 });
    expect(r("0.90-0.95")).toEqual({ n: 14, wins: 13, deployed: 573774, pnl: 28485 });
    expect(r(">=0.95")).toEqual({ n: 21, wins: 21, deployed: 249697, pnl: 6948 });
    const deployed = closed.reduce((s, p) => s + p.avg_price * p.total_size, 0);
    const pnl = closed.reduce((s, p) => s + p.realized_pnl, 0);
    expect(Math.round(deployed)).toBe(1313876);
    expect(Math.round(pnl)).toBe(98099);
    expect(pnl / deployed).toBeCloseTo(0.0747, 4);
    const capDays = closed.reduce((s, p) => s + ((p.last_event_at - p.first_entry_at) / 86400) * p.avg_price * p.total_size, 0) / deployed;
    expect(Math.round(capDays)).toBe(186);
  });

  it("the only loss was an early exit, not an adverse resolution", () => {
    const losses = closed.filter((p) => p.realized_pnl <= 0);
    expect(losses).toHaveLength(1);
    expect(losses[0]!.title).toBe("Will a nuclear weapon detonate in 2024?");
    expect(losses[0]!.outcome).toBe("No"); // and the market resolved NO (see data_tokens_2024_nuke)
  });
});
