/**
 * Is the 750-asset WebSocket cap per subscription message or per connection? (research, read-only)
 *   node --experimental-strip-types scripts/research/ws-sub-scope.ts <tokenIdsJsonFile> <outFile>
 * Scenario A: initial subscribe 500, then dynamic `subscribe` of 500 more (total 1,000) on the same connection.
 * Scenario B: initial subscribe 100, then ONE dynamic `subscribe` of 751.
 * Scenario C: initial subscribe 500, then dynamic subscribes of 250 three times (total 1,250).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { POLYMARKET_HOSTS } from "@tailedge/providers";

const ids = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as string[];
const outFile = process.argv[3]!;

function run(name: string, initial: string[], later: string[][], waitSec = 25): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const seen = new Set<string>();
    const ws = new WebSocket(POLYMARKET_HOSTS.marketWs);
    const ping = setInterval(() => { try { ws.send("PING"); } catch { /* closed */ } }, 10_000);
    let closed: unknown = null;
    ws.onopen = () => {
      ws.send(JSON.stringify({ assets_ids: initial, type: "market" }));
      later.forEach((batch, i) => setTimeout(() => ws.send(JSON.stringify({ operation: "subscribe", assets_ids: batch })), 5_000 * (i + 1)));
    };
    ws.onmessage = (m) => {
      const s = String(m.data);
      if (s === "PONG") return;
      try { const p = JSON.parse(s); for (const e of Array.isArray(p) ? p : [p]) if (e.event_type === "book") seen.add(e.asset_id); } catch { /* ignore */ }
    };
    ws.onclose = (e) => { closed = { code: e.code, reason: e.reason }; };
    setTimeout(() => {
      clearInterval(ping); try { ws.close(); } catch { /* ignore */ }
      const groups = [initial, ...later].map((g, i) => ({ group: i === 0 ? "initial" : `dynamic#${i}`, requested: g.length, snapshots: g.filter((x) => seen.has(x)).length }));
      resolve({ scenario: name, groups, totalSnapshots: seen.size, closedEarly: closed });
    }, (waitSec + 5 * later.length) * 1000);
  });
}

const results = [];
results.push(await run("A: 500 + dynamic 500", ids.slice(0, 500), [ids.slice(500, 1000)]));
console.log(JSON.stringify(results.at(-1)));
results.push(await run("B: 100 + dynamic 751", ids.slice(1000, 1100), [ids.slice(1100, 1851)]));
console.log(JSON.stringify(results.at(-1)));
results.push(await run("C: 500 + dynamic 250 x3", ids.slice(2000, 2500), [ids.slice(2500, 2750), ids.slice(2750, 3000), ids.slice(3000, 3250)]));
console.log(JSON.stringify(results.at(-1)));
writeFileSync(outFile, JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
