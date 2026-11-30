# API validation plan
Official reference https://docs.polymarket.com/ . Candidate hosts gamma-api.polymarket.com, clob.polymarket.com, data-api.polymarket.com; market WS wss://ws-subscriptions-clob.polymarket.com/ws/market. Existing WeatherEdge adapters are evidence of prior integration, not current contract verification. Test pagination, outcome/token alignment by label, book timestamp units, depth, batch limits, WS snapshots/deltas/reconnect, fee schedule, price history coverage, wallet activity pagination and settlement. Save sanitized fixtures and timestamps. Unknown fields fail closed. No authenticated trading endpoints. Historical price observations are not executable depth. Status: live tests pending.

## Sprint 01 live results — 2026-11-30

The paragraph above is the original plan. These observations supplement it. Full matrix: `docs/GROK_SPRINT_01_REPORT.md`. Sanitized responses: `tests/fixtures/polymarket/`.

- Gamma keyset pagination is `GET /markets/keyset` and `GET /events/keyset`. `offset` on a keyset URL returned HTTP 422, `offset is not allowed on keyset endpoints`. `GET /markets?limit=&offset=` still returned distinct ids.
- Data API v1 `GET /positions` returned HTTP 410, `Data API v1 has been retired`, and pointed at `/v2/`. Wallet, leaderboard, value, stats, and price-history calls that succeeded used `/v2`.
- CLOB book timestamps in the captured book were millisecond strings. Wire bids were ascending and wire asks were descending. Normalization sorts bids high-to-low and asks low-to-high.
- The market WebSocket accepted `{ "assets_ids": [...], "type": "market" }`, answered text `PING` with `PONG`, and sent the first book snapshot as a JSON array. No sequence field was present on the captured frames.
- `GET /fee-rate` returned `base_fee: 1000` for the sampled politics market while Gamma `feeSchedule.rate` was `0.01`. OpenAPI describes `base_fee` as basis points. Those two readings disagree, so cost-adjusted research stays blocked until the mapping is resolved.
- A 2020 closed market still has Gamma metadata and an empty CLOB price history. Historical prices are not historical depth.
- `https://polymarket.com/api/geoblock` reported `blocked: true` for this VM (US/OR). Public read endpoints still returned HTTP 200. No trading call and no geoblock bypass was attempted.
