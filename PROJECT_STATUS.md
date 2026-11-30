# Project status

**Updated:** 2026-11-30 · **Phase:** 1 complete; Phase 2 (scanner terminal) first version **deployed on Railway** (web fails closed until the owner sets the password hash).
**Branches:** Sprint 01 and Sprint 02 merged into `main` on 2026-11-30 ([1wunderkind/tailedge-terminal#1](https://github.com/1wunderkind/tailedge-terminal/pull/1), [1wunderkind/tailedge-terminal#2](https://github.com/1wunderkind/tailedge-terminal/pull/2)); Railway deploys from `main`.

## Implemented and tested
- **Packages:** `shared` (reason codes, strict timestamps), `core` (binary No maths incl. 50/50, Kelly, fees, book quality,
  exact-decimal VWAP, deterministic research filter `default@1`), `providers` (Gamma, CLOB REST + WebSocket adapter,
  Data API v2, confirmation-based freshness), `database` (migration runner, change-driven repositories, job leases, current books).
- **Worker** (`apps/worker`): leased full-universe discovery every 5 min, candidate book refresh, heartbeats, `/health`,
  graceful shutdown, demo/live data-mode guard. Restart/duplicate-worker safety covered by tests.
- **Web terminal** (`apps/web`, Next.js 16): Command Center, Market Scanner, market detail, Data Quality; HTTP Basic auth failing closed.
- **Database:** migrations 0001–0005, additive only, checksummed.
- **Tests:** 105 unit/integration tests and 24 PostgreSQL tests passing; GitHub Actions: audit, typecheck, tests, web build, PostgreSQL 16 + 18. No linter is configured yet.

## Measured on live data (local run, 2026-11-28/29)
- Discovery: 143,096–143,670 open markets per cycle in 68 s – 3 min 42 s; 24,403 persisted (sports excluded by default: ~115k).
  After the first cycle, 99.5–100% of markets cause no write (one cycle saw 12% genuine changes). Database: 208 MB.
- Rejected structures: ~3,550 (mostly non-Yes/No outcomes); 999 persisted markets carry a 50/50 clause.
- Candidate books: 2,165 No books fetched in 3.7 s per refresh; 0 blocking issues. 83–90% of books change state within
  5 minutes; hourly archiving held (0 re-archived in the next two refreshes).
- Scanner (`default@1`, all-in executable No for USD 100): 835 unverified candidates, 1,925 rejected with reasons.
  No forecasts exist, so no market is presented as positive expected value.

## Not implemented
Forecasting (Phase 3), paper portfolios and ledger (Phase 4), wallet and structural research modules (Phase 5), backtesting (Phase 6),
category classification from event tags, versioned filter profiles in `settings`, WebSocket ingestion inside the worker
(adapter exists and is tested; REST refresh feeds the scanner today).

## Research status
- Reference wallet verified (`0x3c8ac6a99d9c7a41860aec2ae7520c7aaa68b45a`); case study reproduced exactly; not evidence of skill.
- No historical order books exist; price history from markets ending 2023; trades only for markets closed from about Dec 2023.
- Tail risks found in real data: rules-driven 50/50 resolutions and fractional payouts.
- CLOB book timestamp = last change (verified); WebSocket initial subscription capped at 750 assets (measured).
- WebSocket soak (research script, 60 + 20 min): ≈ 3 unsolicited drops/hour, ≈ 0.8 s reconnect, no unexplained divergence in 390 REST checks.
  Adapter soak (1,000 assets, 60 min): 5.45 M deltas, 0 dropped, 1 drop/reconnect; REST checks 542 match / 32 races / 1 divergent.
  It exposed a recovery gap (re-subscribing an already-subscribed asset is a no-op: `NO NEW ASSETS`), now fixed with
  unsubscribe + subscribe; see `docs/research/WEBSOCKET_SOAK.md` §6.

## Infrastructure
Railway project `tailedge` (europe-west4), provisioned 2026-11-30 with owner approval (D-O-03): Postgres 18, `worker`, `web`
(`web-production-22170ac0.up.railway.app`), deploying from `main`, plus a daily `backup` cron service and bucket.
First production cycle succeeded (24,454 markets, 2,203 candidate books). First-hour usage suggests ≈ USD 11/month
(re-measure after a week). Details: `docs/DEPLOYMENT.md`. Daily backups with an automated restore check run since 2026-11-30 (first run passed). Open: workspace usage alert (owner), cost re-measurement 2026-12-07.

## Blockers and open questions
1. WeatherEdge / CryptoEdge repos not readable by the session (code reuse audit pending).
2. Origin of the WebSocket's unsolicited 1006 drops not determined (handled by reconnects).
3. ~0.24% same-timestamp WS/REST mismatches unexplained (mitigation: REST reconciliation with re-seed before WS feeds the scanner).

Resolved 2026-11-30 by the owner: repository public (D-O-01), budget scope confirmed (D-O-02), Railway provisioning approved (D-O-03).

## Next
1. Production hygiene: owner sets the web password and a workspace usage alert; cost re-measurement on 2026-12-07.
2. Category classification from event tags; versioned filter profiles in `settings`.
3. WebSocket ingestion in the worker for candidate books, with REST reconciliation.
4. Phase 3 groundwork: forecast and evidence schema, model/prompt versioning, calibration tables (paid AI stays disabled).
