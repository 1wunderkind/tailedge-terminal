/**
 * WebSocket subscription-size probe (research, read-only).
 *   node --experimental-strip-types scripts/research/ws-sub-limit.ts <tokenIdsJsonFile> <outFile> [sizes=500,2000,5000] [waitSec=45]
 * For each size, opens a fresh connection, subscribes to that many asset ids in ONE message,
 * and counts distinct `book` snapshots, errors and close codes within the wait window.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { POLYMARKET_HOSTS } from "@tailedge/providers";

const ids = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as string[];
const outFile = process.argv[3]!;
const sizes = (process.argv[4] ?? "500,2000,5000").split(",").map(Number);
const waitSec = Number(process.argv[5] ?? 45);

const results = [];
for (const n of sizes) {
  const subset = ids.slice(0, n);
  const r = await new Promise<Record<string, unknown>>((resolve) => {
    const seen = new Set<string>();
    let msgs = 0, bytes = 0, nonJson: string[] = [], close: { code: number; reason: string } | null = null, firstSnapshotMs: number | null = null;
    const t0 = Date.now();
    const ws = new WebSocket(POLYMARKET_HOSTS.marketWs);
    const ping = setInterval(() => { try { ws.send("PING"); } catch { /* closed */ } }, 10_000);
    ws.onopen = () => ws.send(JSON.stringify({ assets_ids: subset, type: "market" }));
    ws.onmessage = (m) => {
      msgs++; const s = String(m.data); bytes += s.length;
      if (s === "PONG") return;
      try {
        const p = JSON.parse(s);
        for (const e of Array.isArray(p) ? p : [p]) if (e.event_type === "book") { seen.add(e.asset_id); firstSnapshotMs ??= Date.now() - t0; }
      } catch { if (nonJson.length < 3) nonJson.push(s.slice(0, 200)); }
    };
    ws.onclose = (e) => { close = { code: e.code, reason: e.reason }; };
    setTimeout(() => {
      clearInterval(ping);
      try { ws.close(); } catch { /* ignore */ }
      resolve({ requested: n, distinctSnapshots: seen.size, coverage: seen.size / n, messages: msgs, mb: +(bytes / 1e6).toFixed(1), firstSnapshotMs, closedEarly: close, nonJson });
    }, waitSec * 1000);
  });
  results.push(r);
  console.log(JSON.stringify(r));
}
writeFileSync(outFile, JSON.stringify({ at: new Date().toISOString(), waitSec, results }, null, 2));
