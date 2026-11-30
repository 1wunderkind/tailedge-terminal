import { writeFileSync, mkdirSync } from "node:fs";

const OUT = "/tmp/poly-smoke/out";
mkdirSync(OUT, { recursive: true });
const observedAt = new Date().toISOString();
const results = [];

function trimBook(body) {
  if (!body || typeof body !== "object") return body;
  const trimSide = (side) => {
    if (!Array.isArray(side)) return side;
    return {
      count: side.length,
      sample: side.slice(0, 3),
    };
  };
  if (Array.isArray(body)) {
    return body.map((b) => trimBook(b));
  }
  const copy = { ...body };
  if (copy.bids) copy.bids = trimSide(copy.bids);
  if (copy.asks) copy.asks = trimSide(copy.asks);
  return copy;
}

async function hit(name, url, opts = {}) {
  const started = Date.now();
  const rec = {
    name,
    url,
    method: opts.method ?? "GET",
    observedAt,
    ok: false,
  };
  try {
    const res = await fetch(url, {
      method: rec.method,
      headers: {
        accept: "application/json",
        ...(opts.body ? { "content-type": "application/json" } : {}),
        "user-agent": "tailedge-terminal-sprint01-readonly/0.1",
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    rec.status = res.status;
    rec.statusText = res.statusText;
    rec.retryAfter = res.headers.get("retry-after");
    rec.contentType = res.headers.get("content-type");
    const text = await res.text();
    rec.bytes = text.length;
    let json = null;
    try { json = JSON.parse(text); } catch { json = null; }
    rec.json = json !== null;
    rec.ok = res.ok;
    let saved = json ?? { rawText: text.slice(0, 2000) };
    if (opts.trimBooks) saved = trimBook(saved);
    if (opts.maxChars && JSON.stringify(saved).length > opts.maxChars) {
      rec.truncated = true;
      const s = JSON.stringify(saved);
      saved = { truncated: true, preview: s.slice(0, opts.maxChars) };
    }
    rec.summary = summarize(saved);
    writeFileSync(`${OUT}/${name}.json`, JSON.stringify({
      name, url, method: rec.method, observedAt, status: rec.status, body: saved,
    }, null, 2));
    results.push(rec);
    console.log(`${res.status} ${rec.method} ${name} bytes=${rec.bytes} ${rec.summary}`);
    return { rec, saved, json, text };
  } catch (err) {
    rec.error = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    results.push(rec);
    writeFileSync(`${OUT}/${name}.json`, JSON.stringify({ name, url, observedAt, error: rec.error }, null, 2));
    console.log(`ERR ${name} ${rec.error}`);
    return { rec, saved: null, json: null, text: null };
  }
}

function summarize(saved) {
  if (saved == null) return "null";
  if (Array.isArray(saved)) return `array[${saved.length}]`;
  if (typeof saved !== "object") return typeof saved;
  const keys = Object.keys(saved).slice(0, 8).join(",");
  const n = saved.data && Array.isArray(saved.data) ? ` data[${saved.data.length}]` : "";
  const c = saved.next_cursor ? " cursor" : "";
  return `keys=${keys}${n}${c}`;
}

function pickToken(markets) {
  const list = Array.isArray(markets) ? markets : markets?.data ?? markets?.markets ?? [];
  for (const m of list) {
    let outcomes = m.outcomes;
    let tokens = m.clobTokenIds;
    if (typeof outcomes === "string") { try { outcomes = JSON.parse(outcomes); } catch { outcomes = []; } }
    if (typeof tokens === "string") { try { tokens = JSON.parse(tokens); } catch { tokens = []; } }
    if (Array.isArray(outcomes) && Array.isArray(tokens) && outcomes.length === 2 && tokens.length === 2) {
      return { market: m, outcomes, tokens };
    }
  }
  return null;
}

const active = await hit("gamma-markets-active", "https://gamma-api.polymarket.com/markets?closed=false&limit=3&offset=0");
const closed = await hit("gamma-markets-closed", "https://gamma-api.polymarket.com/markets?closed=true&limit=2&offset=0");
const events = await hit("gamma-events-open", "https://gamma-api.polymarket.com/events?closed=false&limit=2");
const keyset1 = await hit("gamma-markets-keyset-page1", "https://gamma-api.polymarket.com/markets/keyset?closed=false&limit=2");
let cursor = keyset1.json?.next_cursor ?? keyset1.json?.pagination?.next_cursor;
if (cursor) {
  await hit("gamma-markets-keyset-page2", `https://gamma-api.polymarket.com/markets/keyset?closed=false&limit=2&after_cursor=${encodeURIComponent(cursor)}`);
} else {
  console.log("NO_KEYSET_CURSOR", JSON.stringify(keyset1.json)?.slice(0, 400));
}
await hit("gamma-events-keyset", "https://gamma-api.polymarket.com/events/keyset?closed=false&limit=2");
await hit("gamma-tags", "https://gamma-api.polymarket.com/tags?limit=5");
await hit("gamma-offset-rejected", "https://gamma-api.polymarket.com/markets/keyset?closed=false&limit=1&offset=1");
await hit("gamma-search-momom", "https://gamma-api.polymarket.com/public-search?q=momom&search_profiles=true&limit_per_type=10");
await hit("gamma-search-momom-page", "https://gamma-api.polymarket.com/public-search?q=momom&search_profiles=true&limit_per_type=20&page=1");

const chosen = pickToken(active.json) ?? pickToken(events.json);
let tokenId = null;
let conditionId = null;
if (chosen) {
  tokenId = String(chosen.tokens[0]);
  conditionId = chosen.market.conditionId ?? chosen.market.condition_id ?? null;
  writeFileSync(`${OUT}/chosen-market.json`, JSON.stringify({
    observedAt,
    id: chosen.market.id,
    question: chosen.market.question,
    conditionId,
    outcomes: chosen.outcomes,
    tokens: chosen.tokens,
    slug: chosen.market.slug,
    endDate: chosen.market.endDate,
    createdAt: chosen.market.createdAt ?? chosen.market.created_at ?? null,
  }, null, 2));
  console.log("CHOSEN", chosen.market.id, chosen.market.question, chosen.outcomes);
}

if (tokenId) {
  await hit("clob-book", `https://clob.polymarket.com/book?token_id=${encodeURIComponent(tokenId)}`, { trimBooks: true });
  await hit("clob-books", "https://clob.polymarket.com/books", { method: "POST", body: [{ token_id: tokenId }], trimBooks: true });
  await hit("clob-midpoint", `https://clob.polymarket.com/midpoint?token_id=${encodeURIComponent(tokenId)}`);
  await hit("clob-spread", `https://clob.polymarket.com/spread?token_id=${encodeURIComponent(tokenId)}`);
  await hit("clob-price-buy", `https://clob.polymarket.com/price?token_id=${encodeURIComponent(tokenId)}&side=BUY`);
  await hit("clob-last-trade", `https://clob.polymarket.com/last-trade-price?token_id=${encodeURIComponent(tokenId)}`);
  await hit("clob-fee-rate", `https://clob.polymarket.com/fee-rate?token_id=${encodeURIComponent(tokenId)}`);
  await hit("clob-tick-size", `https://clob.polymarket.com/tick-size?token_id=${encodeURIComponent(tokenId)}`);
  await hit("clob-prices-history-1d", `https://clob.polymarket.com/prices-history?market=${encodeURIComponent(tokenId)}&interval=1d&fidelity=60`);
  await hit("clob-prices-history-max", `https://clob.polymarket.com/prices-history?market=${encodeURIComponent(tokenId)}&interval=max&fidelity=1440`, { maxChars: 8000 });
  await hit("data-prices-history", `https://data-api.polymarket.com/v2/prices-history?token_id=${encodeURIComponent(tokenId)}&bucket_seconds=43200`, { maxChars: 8000 });
  const start = Math.floor(Date.parse("2020-01-01T00:00:00Z") / 1000);
  const end = Math.floor(Date.now() / 1000);
  await hit("data-prices-history-deep", `https://data-api.polymarket.com/v2/prices-history?token_id=${encodeURIComponent(tokenId)}&start=${start}&end=${end}&bucket_seconds=43200`, { maxChars: 4000 });
}
await hit("clob-time", "https://clob.polymarket.com/time");
await hit("clob-book-missing", "https://clob.polymarket.com/book?token_id=not-a-token");
await hit("data-status", "https://data-api.polymarket.com/v2/status");
await hit("data-leaderboard", "https://data-api.polymarket.com/v2/leaderboard?time_period=all&limit=3&category=overall&sort_by=PNL");
await hit("data-v1-positions-probe", "https://data-api.polymarket.com/positions?user=0x0000000000000000000000000000000000000001&limit=1");
await hit("geoblock", "https://polymarket.com/api/geoblock");

// profile page probes
for (const [name, url] of [
  ["web-profile-at", "https://polymarket.com/@momom"],
  ["web-profile-path", "https://polymarket.com/profile/momom"],
]) {
  try {
    const res = await fetch(url, { redirect: "follow", headers: { "user-agent": "tailedge-terminal-sprint01-readonly/0.1", accept: "text/html" } });
    const text = await res.text();
    const addrs = [...text.matchAll(/0x[a-fA-F0-9]{40}/g)].map((m) => m[0]);
    const prefix = addrs.filter((a) => a.toLowerCase().startsWith("0x3c8a") && a.toLowerCase().endsWith("b45a"));
    const rec = { name, url, status: res.status, finalUrl: res.url, bytes: text.length, addressCount: addrs.length, prefixMatches: prefix, title: (text.match(/<title>([^<]+)<\/title>/i) || [])[1] ?? null };
    writeFileSync(`${OUT}/${name}.json`, JSON.stringify({ observedAt, ...rec, addressSample: addrs.slice(0, 15) }, null, 2));
    console.log(`${res.status} ${name} addrs=${addrs.length} prefixMatches=${prefix.length} title=${rec.title}`);
    results.push({ name, url, status: res.status, ok: res.ok, summary: `addrs=${addrs.length} prefix=${prefix.length}` });
  } catch (err) {
    console.log("ERR", name, err.message);
    results.push({ name, url, error: err.message, ok: false });
  }
}

// websocket
if (tokenId) {
  const wsResult = await new Promise((resolve) => {
    const messages = [];
    let settled = false;
    const finish = (extra) => {
      if (settled) return;
      settled = true;
      try { ws.close(); } catch {}
      resolve({ ...extra, messages });
    };
    let ws;
    try {
      ws = new WebSocket("wss://ws-subscriptions-clob.polymarket.com/ws/market");
    } catch (err) {
      resolve({ error: String(err), messages });
      return;
    }
    const timer = setTimeout(() => finish({ closedBy: "timeout-8s" }), 8000);
    ws.addEventListener("open", () => {
      ws.send(JSON.stringify({ assets_ids: [tokenId], type: "market", custom_feature_enabled: true }));
      setTimeout(() => { try { ws.send("PING"); } catch {} }, 1500);
    });
    ws.addEventListener("message", (ev) => {
      const data = typeof ev.data === "string" ? ev.data : Buffer.from(ev.data).toString("utf8");
      let parsed = null;
      try { parsed = JSON.parse(data); } catch { parsed = { nonJson: data.slice(0, 200) }; }
      const eventType = parsed?.event_type ?? parsed?.type ?? (data === "PONG" ? "PONG" : "unknown");
      const entry = {
        eventType,
        bytes: data.length,
        keys: parsed && typeof parsed === "object" ? Object.keys(parsed) : [],
      };
      if (parsed?.event_type === "book") {
        entry.market = parsed.market;
        entry.asset_id = parsed.asset_id;
        entry.timestamp = parsed.timestamp;
        entry.bidCount = Array.isArray(parsed.bids) ? parsed.bids.length : null;
        entry.askCount = Array.isArray(parsed.asks) ? parsed.asks.length : null;
        entry.bidSample = Array.isArray(parsed.bids) ? parsed.bids.slice(0, 2) : null;
        entry.askSample = Array.isArray(parsed.asks) ? parsed.asks.slice(0, 2) : null;
      } else if (data === "PONG" || data === "PING") {
        entry.raw = data;
      } else {
        entry.preview = data.slice(0, 500);
      }
      messages.push(entry);
      if (messages.length >= 6) {
        clearTimeout(timer);
        finish({ closedBy: "enough-messages" });
      }
    });
    ws.addEventListener("error", (ev) => {
      clearTimeout(timer);
      finish({ error: ev.message ?? "websocket error" });
    });
    ws.addEventListener("close", (ev) => {
      clearTimeout(timer);
      finish({ closeCode: ev.code, closeReason: ev.reason });
    });
  });
  writeFileSync(`${OUT}/ws-market.json`, JSON.stringify({ observedAt, url: "wss://ws-subscriptions-clob.polymarket.com/ws/market", tokenId, ...wsResult }, null, 2));
  console.log("WS messages", wsResult.messages?.length, wsResult.error ?? wsResult.closedBy ?? wsResult.closeCode);
  results.push({ name: "ws-market", ok: (wsResult.messages?.length ?? 0) > 0, summary: `msgs=${wsResult.messages?.length ?? 0}`, error: wsResult.error });
}

writeFileSync(`${OUT}/index.json`, JSON.stringify({ observedAt, results }, null, 2));
console.log("DONE", observedAt);
