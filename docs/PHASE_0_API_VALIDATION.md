# Phase 0 — Polymarket API contract validation

Observation date: **2026-11-28 (UTC)**, from a Claude Code cloud session via the session's HTTPS proxy.
All calls were read-only and unauthenticated. Raw responses: `tests/fixtures/polymarket/raw/`
(response headers removed — they carried Cloudflare cookies; the 13 MB P&L series was trimmed).
Request log with timestamps and status codes: `tests/fixtures/polymarket/smoke-log.txt`.

Documentation sources: `https://docs.polymarket.com/llms.txt` index; OpenAPI specs
`/api-spec/gamma-openapi.yaml`, `/api-spec/clob-openapi.yaml`, `https://data-api.polymarket.com/v2/openapi.json`;
pages `market-data/*`, `concepts/*`, `trading/fees`, `trading/wallet-activity`,
`migrate/data-api-v1-to-v2`, `api-reference/rate-limits`.

## Material changes since the original (ChatGPT-era) architecture

| # | Change | Impact on TailEdge |
|---|---|---|
| 1 | **Data API v1 retired 2026-11-02.** Live v1 routes return `410 {"error":"Data API v1 has been retired"}`. | All wallet/position/trade/history code must use `/v2/*`. Any v1 code reused from WeatherEdge must be migrated. |
| 2 | `/v1/accounting/snapshot` retired with **no v2 equivalent**. | Wallet accounting must be reconstructed from `/v2/positions`, `/v2/activity`, `/v2/user-pnl`. |
| 3 | **Polymarket Protocol V2** markets (`version: "v2"`) use `positionIds`; v1 (CTF) uses `clobTokenIds`. Both can be populated. | Asset id selection keyed on `version`, never on field presence (implemented in `mapper.ts`). |
| 4 | Collateral is **pUSD**. | Ledger currency labelling; treat 1 pUSD = 1 USD as an explicit assumption. |
| 5 | Taker fees are formula-based and category-dependent; **geopolitics is fee-free**. | Fee model per market from Gamma `feesEnabled`/`feeSchedule`. Material to the TE-01 hypothesis, which centres on geopolitics. |
| 6 | Price history moved to `/v2/prices-history` with explicit resolution/retention rules. | Fine-grained history is short-lived; the worker must archive it prospectively. |

## Validation matrix

Status key: **PASS** = called live, response validated against the adapter schema · **DOC** = documented, not exercised ·
**N/A** = deliberately not called.

### Market discovery (Gamma, `https://gamma-api.polymarket.com`, no auth)

| Endpoint | Status | Observations |
|---|---|---|
| `GET /markets/keyset?closed=false&limit=…` | PASS | `{markets[], next_cursor}`. **Max limit 100** (spec), larger values silently capped. Full open universe paginated: **1,449 pages, 144,804 markets, 0 duplicate ids, 0 schema failures, terminated cleanly** (~7.3 min, unthrottled). |
| `GET /events/keyset?closed=false` | PASS | Same cursor pattern. `closed` omitted ⇒ both states. |
| `GET /markets?closed=true&order=createdAt&ascending=true` | PASS | Offset-style listing still works; oldest market id 12, created **2020-10-02**. `limit` is silently capped at 100. `end_date_min`/`end_date_max` are both inclusive. |
| `GET /tags` | PASS | Tag list for category classification (not yet used). |
| `GET /public-search?q=…` | PASS | Returns `profiles[]` with `proxyWallet`; used for wallet identification. |
| `GET /public-profile?address=…` | PASS | Profile metadata (`createdAt`, `name`, `pseudonym`). |
| `GET /market-clarifications?market_id=…` | PASS | Returns `[]` for the Xi market (no clarifications). Shape per docs: `{id, marketId, content, clearBook, txTimestamp}`. |

Open-universe structure (2026-11-28):

| Property | Count |
|---|---:|
| Markets (open, active) | 144,804 |
| `version` v1 / v2 | 142,775 / 2,029 |
| Outcome labels exactly `["Yes","No"]` | 78,855 (always in that order in this snapshot) |
| `["Over","Under"]` / `["Up","Down"]` / other team names | 41,064 / 3,452 / remainder |
| `feeType = sports_fees_v3` | 116,685 |
| `zero_fees` | 602 |
| `feeType` null | 1,173 → must be treated as **fee configuration unknown** |
| v1 markets with no `clobTokenIds` | 44 → rejected `MARKET_ASSET_IDS_MISSING` |
| Missing `endDate` | 218 |
| `negRisk = true` | 55,476 |
| Rough candidates: Yes bid 1–25¢, volume ≥ USD 10k, accepting orders | 2,543 (indicative Gamma quotes only; not a signal) |

Gamma `bestBid`/`bestAsk` refer to the **Yes** outcome (Xi market: 0.013/0.014 vs No book 0.986/0.987).

### Order books (CLOB, `https://clob.polymarket.com`, public)

| Endpoint | Status | Observations |
|---|---|---|
| `GET /book?token_id=` | PASS | Fields `market, asset_id, timestamp, hash, bids, asks, min_order_size, tick_size, neg_risk, last_trade_price`. **Bids ascending, asks descending (best last)**. Prices/sizes are decimal strings. `timestamp` is an epoch-ms string. `hash` is 40 hex chars (docs example shows 64). |
| `GET /book` unknown/closed token | PASS | `404 {"error":"No orderbook exists for the requested token id"}` → `BOOK_NOT_FOUND`. Resolved markets have **no** book: there are no historical order books. |
| `POST /books` (JSON array of `{token_id}`) | PASS | Returns an array of book objects; docs: ≤ 500 items/request. |
| `GET /price?side=BUY`, `/midpoint`, `/spread` | PASS | Consistent with our normalised book (`0.986`, `0.9865`, `0.001`). |
| `GET /tick-size` | PASS | `{"minimum_tick_size":0.001}`; Xi market tick is 0.001, not 0.01. Never assume tick size. |
| `GET /fee-rate` | PASS | `{"base_fee":1000}` for a market whose Gamma `feeSchedule.rate` is 0.01. **Unit/semantics undocumented**; Gamma `feeSchedule` is used as the source of truth until reconciled. |
| `GET /prices-history` (legacy CLOB) | PASS | Still returns `{history:[{t,p}]}`; prefer Data API v2. |

**Book `timestamp` = time of the last book change (VERIFIED, Sprint 02 item 4).** Over 1,897 observed hash changes
the timestamp changed exactly with the hash (0 exceptions); unchanged quiet books kept a frozen timestamp for hours.
Freshness is judged on confirmation time (`assessBookFreshness`). See `docs/research/BOOK_TIMESTAMP_SEMANTICS.md`.

### WebSocket (`wss://ws-subscriptions-clob.polymarket.com/ws/market`)

| Check | Status | Observations |
|---|---|---|
| Subscribe `{"assets_ids":[…],"type":"market"}` | PASS | Connected in ~600 ms via Node 22 global `WebSocket`. |
| Initial snapshot | PASS | `event_type: "book"` with the full book. |
| Incremental updates | PASS | `event_type: "price_change"` with `price_changes[]` (`asset_id, price, size, side, hash, best_bid, best_ask`); one message covers both outcomes of the market. |
| Heartbeat | PASS | Text `PING` → text `PONG`, sent every 10 s. |
| Sequence numbers | — | **None.** Only per-asset `hash`. Gap detection requires REST reconciliation. |
| Other event types (docs) | DOC | `last_trade_price`, `tick_size_change`, `best_bid_ask`, `new_market`, `market_resolved`. |
| **Subscription size limit** | MEASURED | **750 asset ids in the initial subscription message** (dynamic `subscribe` operations are not capped at 750: 751 in one operation and 1,250 per connection worked). At 751+ in the initial message the initial `book` snapshots are silently not delivered while `price_change` deltas still flow; reproduced on two disjoint token sets. Undocumented. |
| Disconnect / resubscribe / soak | MEASURED | See `docs/research/WEBSOCKET_SOAK.md`. |

Capture: `tests/fixtures/polymarket/raw/ws_market_xi_no_25s.json` (25 s, 5 messages).

### Data API v2 (`https://data-api.polymarket.com`, public)

| Endpoint | Status | Observations |
|---|---|---|
| `GET /v2/status` | PASS | Freshness/lag of the indexer (`lag_seconds`, synced blocks). Use as a data-quality input. |
| `GET /v2/positions?user=&status=CLOSED` | PASS | Envelope `{data, pagination}`; rows include `avg_price, total_size, realized_pnl, first_entry_at, last_event_at, outcome, outcome_index, token_id`. |
| `GET /v2/activity?user=` | PASS | Full history of the reference wallet: **29 pages, 2,805 rows, 0 duplicates**, types `TRADE, YIELD, REWARD, REDEEM`. Deposits/withdrawals not returned in this call. |
| `GET /v2/user-stats`, `/v2/value`, `/v2/user-pnl` | PASS | P&L decomposition (realized, unrealized, yield, reward, fees). `user-pnl?interval=all` is ~13 MB for an active wallet. |
| `GET /v2/leaderboard` | PASS | Ranked by P&L; candidate-wallet source (survivor-biased by construction). |
| `GET /v2/resolutions?condition=` | PASS | **Two shapes**: CTF `payouts` vector (2020–2022; may be fractional, e.g. [44510, 955490]) and UMA record with `price` (2023+). UMA `price` 0 / 5e17 / 1e18 = No / 50-50 / Yes, corroborated against `/v2/tokens`; `"69"` seen on an emergency-resolved market. |
| `GET /v2/tokens?condition=` | PASS | Per-token `resolved`, `final_price`, `outcome`, `outcome_index`: the cleanest outcome source. |
| `GET /v2/prices-history?token_id=&interval=max` | PASS | 12 h buckets for full history; **final point is off-grid with `resolution_seconds: 0`**. |
| `GET /v2/trades?condition=` | PASS | Trades only for markets **closed from about Dec 2023** (0/52 sampled markets closed Jan–Nov 2023; 59/59 from Dec 2023, with trades back to 2022). |
| `GET /v2/holders?condition=` | PASS | Top holders. |
| v1 routes (`/positions` …) | PASS (410) | Retired. |

### Rate limits (documented; not load-tested)
Cloudflare IP-based, **throttled (delayed) rather than rejected**, sliding windows. Examples:
Gamma `/markets` 300 req/10 s; Data v2 general 800/10 s, `/v2/positions` 200/10 s, `/v2/prices-history` 200/10 s;
CLOB `/book` 1,500/10 s, `/books` 500/10 s. No rate-limit headers were observed (headers expose only `retry-after`).
The client therefore uses request timeouts plus backoff with jitter, and honours `Retry-After`.
We did not deliberately trigger throttling.

### Fees and resolution (docs)
- `fee = C × feeRate × p × (1 − p)`; takers only. Rates: geopolitics 0; politics (non-election), economics, culture,
  weather, mentions 0.01; elections, finance, tech, sports, other 0.05; crypto 0.01 (BTC 5/15-min 0.05).
- Gamma `feeSchedule.exponent` is described only as "applied to the price component". All observed values were 1.
  Implementation assumes `(p(1−p))^exponent` (recorded assumption).
- Resolution: UMA Optimistic Oracle; 2 h challenge window; disputes go to the DVM (4–6 days total).
  **50/50 resolution is possible** (each share redeems at 0.5). Clarifications can be added after trading starts.

## Not yet validated (backlog)
- `/fee-rate` `base_fee` semantics vs Gamma `feeSchedule`; fee `exponent` semantics (all observed values = 1).
- UMA sentinel `"69"` meaning (also appears as `reproposed_price` on normal markets).
- `/v2/activity` deposit/withdrawal rows (`exclude_deposits_withdrawals` parameter).
- Protocol V2 (`positionIds`) books and WebSocket subscriptions: all samples so far were v1 markets.
- WebSocket per-connection asset ceiling above 1,250 (the 750 cap applies only to the initial subscription message).
