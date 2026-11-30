# Engineering Sprint 01 — completion report

Date: 2026-11-28 · Author: Claude Code (cloud session) · Scope: Phase 0 and the tested Phase 1 foundation (mandate §35),
plus three Sprint 02 research items (book timestamp semantics, historical coverage, WebSocket soak) done in the same session.

## Executive summary
- **Phase 0 done.** Every candidate Polymarket endpoint was validated live, with real fixtures. Material changes since the
  original architecture work: **Data API v1 retired (2026-11-02)**, Protocol V2 `positionIds`, a per-market fee schedule,
  and fee-free geopolitics.
- **Reference wallet verified.** `momom` = `0x3c8ac6a99d9c7a41860aec2ae7520c7aaa68b45a`; the case-study figures reproduce to the dollar.
  The reproduction depends on a gross per-position "deployed" definition and a selection-biased wallet, so it is **not evidence of skill**.
- **Phase 1 foundation built and tested.** TypeScript workspace (shared, core, providers), PostgreSQL migrations 0001–0002, 75 tests, CI green on GitHub.
- **New tail risks found in real data:** rules-driven 50/50 resolutions (a No bought at 0.82 redeemed at 0.50 without the
  event occurring), fractional payouts (No paid 0.10 or 0.80), and a mark-to-market exit loss in the reference wallet.
- **Data-path facts measured:** book timestamp = last change (1,897/1,897 cases); WebSocket initial subscription capped at
  750 assets (silent failure above); unsolicited WebSocket drops about every 15–20 min, recovered automatically.
- **Nothing provisioned; spend USD 0.** Railway prices verified and a cost projection made from WeatherEdge's measured usage.

## Repository status
| Item | Status |
|---|---|
| Access | Read access appeared late in the session; push worked after the owner installed the Claude GitHub App |
| Branch | `claude/sprint-01-foundation`, on top of the 20 original commits on `main`; no history rewritten |
| Commits | `5240731` code, tests, migrations, CI · `6e16e74` reconciled documentation · final commit: WebSocket report and this report |
| CI | GitHub Actions run 46201171664: green (npm ci, audit, typecheck, tests, PostgreSQL tests) |
| Pull request | opened for review against `main` |
| Visibility | GitHub reports the repository as **public**; the docs describe it as private. Not changed (owner decision) |
| WeatherEdge / CryptoEdge repos | not accessible to the session; no code reused or modified |

The existing 20 documents were short summaries (≈ 11 KB in total). Each keeps its original text and gains a dated status
section. `DECISION_LOG.md` and `DEPLOYMENT.md` absorbed the Sprint 01 decision and deployment drafts.

## API validation matrix
Full matrix: `docs/PHASE_0_API_VALIDATION.md`.

| Area | Docs | Live | Key finding |
|---|---|---|---|
| Gamma keyset discovery | ✔ | PASS | 144,804 open markets paginated; 0 duplicates; `limit` ≤ 100 |
| Binary structure / ids | ✔ | PASS | v1 `clobTokenIds` vs v2 `positionIds`; both may be present; No identified by label |
| CLOB `/book`, `/books`, price/mid/spread/tick | ✔ | PASS | bids asc / asks desc; `timestamp` = **last change** (verified); tick 0.001 exists |
| CLOB book on a closed market | ✔ | PASS (404) | no historical order books |
| Market WebSocket | ✔ | PASS (80 min soak) | `book` snapshot + `price_change` deltas; no sequence numbers; **750-asset initial-subscription cap** |
| Data API v1 | ✔ | 410 | retired 2026-11-02 |
| Data API v2 positions/activity/stats/pnl/leaderboard | ✔ | PASS | cursor pagination; snake_case |
| Data API v2 resolutions/tokens | ✔ | PASS | tokens give `final_price`; YES / NO / 50-50 / fractional observed |
| Data API v2 prices-history / trades | ✔ | PASS | prices from markets ending 2023; trades only for markets closed from ~Dec 2023 |
| Fees | ✔ | fields observed | `rate · p(1−p)`; geopolitics fee-free; `/fee-rate` units unclear |
| Rate limits | ✔ | not load-tested | throttling rather than rejection |

## Application implementation
| Module | Contents |
|---|---|
| `@tailedge/shared` | persisted reason codes; `Result`; strict source-timestamp parsing (no unit/zone guessing, never "now"); freshness |
| `@tailedge/core` | binary No maths (EV incl. 50/50, edge, break-even, simple annualisation, Kelly, sensitivity); fee model; book quality gates; exact-decimal VWAP with per-level fees and liquidity reporting |
| `@tailedge/providers` | HTTP client (timeouts, retry, jittered backoff, Retry-After); Gamma keyset paginator (dedupe, cursor-loop guard); version-aware label-aligned normaliser with explicit rejections and a 50/50-clause flag; CLOB books; confirmation-based `assessBookFreshness`; Data API v2 incl. fractional resolutions; measured WS cap constant |
| `db/migrations` | 0001 foundation (market data, books, resolution versions, rejections, blocked signals, jobs/leases, health, audit; append-only triggers); 0002 fractional outcomes |
| CI | npm ci, `npm audit --audit-level=high`, typecheck, tests, PostgreSQL migration and behaviour tests |

Dependencies: runtime `decimal.js` 10.6, `zod` 4.6; dev `typescript` 5.9, `vitest` 5.1, `@types/node` 22. `npm audit`: 0 vulnerabilities.
Decisions: `docs/DECISION_LOG.md` (D-S01-01 … 11, D-S02-01 … 07).

## Test results (commands executed)
| Command | Result |
|---|---|
| `npm run typecheck` (strict, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`) | pass |
| `npm test` | **8 files, 75 tests passed, 0 failed, 0 skipped** |
| `bash scripts/test-db.sh` (PostgreSQL 16, throwaway cluster) | pass: migrations, re-apply rejected, behavioural SQL tests for 0001 and 0002, concurrent SKIP LOCKED claims |
| `NODE_USE_ENV_PROXY=1 npm run smoke:live` | pass: 300 markets / 0 rejected, 20/20 batch books, live resolution |
| GitHub Actions (run 46201171664) | pass, all steps |

Real bugs found by tests and fixed: non-numeric book prices made `assessBook`/`sortLevels` throw instead of reporting
`BOOK_LEVEL_INVALID`; a uniform-spacing assumption contradicted by the off-grid final price-history point; resolutions with
fractional payouts were refused instead of represented.

## Research findings
- **Reference wallet** (`docs/research/REFERENCE_WALLET_MOMOM.md`): exact reconciliation. The "USD 6,557 rewards" is collateral
  *yield*. The only loss was an election-night sale at 0.75 of a No position that later won. All 7 open positions (~USD 586k) expire 2027-01-01.
- **Historical coverage** (`docs/research/HISTORICAL_DATA_COVERAGE.md`, 376 markets): outcomes available for all;
  price history for 0 of 136 markets ending 2020–2022 (1 partial), 72% for 2023, 100% for 2024–2026; trades only for markets
  closed from ~Dec 2023; **10 markets (2.7%) resolved 50/50 and 3 resolved fractionally**.
- **50/50 clauses**: 10,478 of 78,855 open Yes/No markets (13.3%). Flagged at ingestion for review.
- **Book timestamp** (`docs/research/BOOK_TIMESTAMP_SEMANTICS.md`): last-change time; freshness now uses confirmation time.
- **WebSocket** (`docs/research/WEBSOCKET_SOAK.md`): 750-asset initial cap; 3 unsolicited drops in 60 min (≈ 0.8 s reconnect);
  2.3–2.4 s full recovery; locally maintained books matched REST in every non-race check (390 checks).
- **Data quality**: 1,173 open markets lack `feeType`; 44 v1 markets lack token ids; 218 lack `endDate`; `zero_fees` is not a geopolitics proxy.
- **Quantitative observation** (illustrative, not a signal): on the Xi Jinping market (politics, fee 0.01) the executable
  No all-in price for USD 100–1,000 was 0.98713 against a 0.9865 midpoint, so the break-even P(Yes) was ≈ 1.29%.

## Infrastructure status
| Item | Status |
|---|---|
| Railway access | via MCP, authenticated as `1wunderkind`; 11 projects; no `tailedge` project |
| WeatherEdge (read-only) | production, europe-west4; app service from `weatheredge@main` + Postgres 18 (20 GB volume, 5.0 GB used) |
| Prices (docs.railway.com) | RAM $10/GB-mo, CPU $20/vCPU-mo, volume $0.15/GB-mo, egress $0.05/GB; plan fee credited against usage |
| WeatherEdge measured cost | ≈ USD 15–19/month (7-day averages; RAM dominates) |
| TailEdge projection | ≈ USD 19–29/month for web + worker + Postgres (estimate; `docs/DEPLOYMENT.md`) |
| Resources provisioned | **none** |

## Remaining blockers and open questions
1. WeatherEdge / CryptoEdge repositories are not accessible to the session, so the code reuse audit is still pending.
2. Repository visibility: public on GitHub vs private in the docs (owner decision).
3. Whether the USD 35 ceiling includes a share of the Railway subscription fee (owner decision).
4. Unverified contract points: fee `exponent`, `/fee-rate` units, UMA sentinel `"69"`, V2 (`positionIds`) books, the WS per-connection ceiling above 1,250, and the origin of the WS drops.

## Next sprint (Sprint 02, in progress on `claude/sprint-02-ingestion`)
| # | Item | Acceptance criteria |
|---|---|---|
| 1 | `@tailedge/database` | migration runner with checksums and advisory lock; change-driven idempotent upserts; job leases; tests on real PostgreSQL (**done on the branch**) |
| 2 | `apps/worker` discovery | full-universe discovery every 5 min under a lease; out-of-scope categories counted, not stored; restart test proves no duplicate jobs or rows; heartbeat + `/health` |
| 3 | WebSocket adapter | requirements in `WEBSOCKET_SOAK.md` §5; tests with a fake socket; 1-hour soak through the adapter |
| 4 | Book archiving for candidates | REST/WS snapshots for filtered candidates within the storage budget |
| 5 | Category classification from event tags | every Yes/No market gets a category or `unknown` with a reason |
| 6 | Filter profiles (mandate §12), versioned in `settings` | failing markets inspectable with reasons |
| 7 | Phase 2 scanner (`apps/web`) | command center with measured counts; scanner over persisted data; blocked reasons visible |
| 8 | Dockerfiles + provisioning request | images build; cost check against `DEPLOYMENT.md`; explicit owner approval before any paid resource |
