# Engineering Sprint 01 — completion report

Date: 2026-11-28 · Author: Claude Code (cloud session) · Scope: Phase 0 + tested Phase 1 foundation

## Executive summary
- **Blocked:** the session's GitHub credential could not access `1wunderkind/tailedge-terminal`, `weatheredge` or
  `cryptoedge`. Clone failed (`git ls-remote`: no credentials; `add_repo`: no access). So mandate steps 1–3
  (clone, read the existing 20 documents, inspect WeatherEdge) and step 25 (push) were **not done**.
  No other repository was touched.
- **Done independently of the repo:** full Phase 0 API due diligence against live Polymarket endpoints,
  real fixtures, historical-coverage findings, **reference-wallet identification and exact reconciliation**,
  and a tested Phase 1 foundation (TypeScript workspace, quant core, Polymarket adapters, PostgreSQL migration, CI).
- Work is committed locally on branch `claude/sprint-01-foundation` and delivered as a git bundle, ready to push once access is granted.

## Repository status
| Item | Status |
|---|---|
| Target repo access | **Not available** in this session (private; Claude GitHub App not installed / not granted) |
| Branch | `claude/sprint-01-foundation` (local staging repository, root commit; **not pushed**) |
| Commits | see `git log` in the bundle |
| Pull request | none (cannot push) |
| Merge plan | fetch the bundle into the real repo, rebase/merge onto `main`, resolve against existing docs (`PROJECT_STATUS.md`, `CHANGELOG.md`, `.gitignore`, `README.md`, `.env.example`, `docs/DECISION_LOG.md`, `docs/POLYMARKET_API_CONTRACTS.md`, `docs/DATABASE_SCHEMA.md`) |

## API validation matrix
Full matrix: `docs/PHASE_0_API_VALIDATION.md`. Summary:

| Area | Docs | Live | Key finding |
|---|---|---|---|
| Gamma keyset discovery | ✔ | PASS | 144,804 open markets paginated; 0 duplicates; limit ≤ 100 |
| Binary structure / ids | ✔ | PASS | v1 `clobTokenIds` vs v2 `positionIds`; both may be present |
| CLOB `/book`, `/books`, price/mid/spread/tick | ✔ | PASS | bids asc / asks desc; ms timestamp; tick 0.001 exists |
| CLOB book on closed market | ✔ | PASS (404) | no historical order books |
| Market WebSocket | ✔ | PASS (25 s) | `book` snapshot, `price_change`, PING/PONG; **no sequence numbers** |
| Data API v1 | ✔ | 410 | **retired 2026-11-02** |
| Data API v2 positions/activity/stats/pnl/leaderboard | ✔ | PASS | cursor pagination; snake_case |
| Data API v2 resolutions/tokens | ✔ | PASS | two resolution schemas; tokens give `final_price` |
| Data API v2 prices-history / trades | ✔ | PASS | 12 h permanent; nothing for the 2020 AMM era |
| Fees | ✔ | fields observed | `rate·p(1−p)`; geopolitics fee-free; `/fee-rate` semantics unclear |
| Rate limits | ✔ | not load-tested | throttling, not rejection |
| WS reconnect / limits | ✔ | not tested | Sprint 02 |

## Application implementation
| Module | Contents |
|---|---|
| `@tailedge/shared` | `ReasonCode` (persisted, append-only), `Issue`, `Result`; `parseSourceTimestamp` (no unit/zone guessing, never "now"); `assessFreshness` |
| `@tailedge/core` | binary maths (gross/expected return, split-resolution EV, edge, break-even, simple annualisation, full/fractional Kelly, sensitivity grid); Polymarket fee model; book normalisation and quality gates (crossed/locked/empty/invalid/duplicate/off-tick); exact-decimal VWAP walk (notional or share targets, per-level fees, all-in price, depth, insufficient liquidity, research ladder) |
| `@tailedge/providers` | `HttpClient` (timeouts, retry on 408/425/429/5xx/network, full-jitter backoff, Retry-After, receipt time); `GammaClient.listMarkets` (keyset, dedupe, cursor-loop guard, invalid records retained); `normalizeBinaryMarket` (version-aware ids, label-aligned No token, explicit rejections, null-preserving); `ClobClient` (`/book`, batched `/books` with per-token results); `DataApiClient` (v2 envelope, tokens, resolutions, generic cursor pagination); resolution normalisers |
| `db/migrations/0001_foundation.sql` | events, markets, market_events, outcome_tokens, market_rejections, market_snapshots, price_history, book_snapshots, book_levels, resolution_rules (append-only versions), market_clarifications, market_outcomes, resolution_audit (append-only), blocked_signals, settings (versioned), jobs (lease + SKIP LOCKED), worker_heartbeats, system_health, audit_log (append-only) |
| CI | `.github/workflows/ci.yml`: npm ci, audit (high), typecheck, tests, DB tests on a Postgres 16 service |

Dependencies introduced: runtime `decimal.js` 10.6, `zod` 4.6; dev `typescript` 5.9, `vitest` 5.1, `@types/node` 22. `npm audit`: 0 vulnerabilities.
Architecture decisions: `docs/DECISION_LOG.md` (D-S01-01 … 11, D-S02-01 … 07).
Not built yet (by design): apps/web, apps/worker, WebSocket adapter, persistence layer, filters/profiles, Docker images.

## Test results (commands actually executed in this session)
| Command | Result |
|---|---|
| `npm run typecheck` (`tsc --noEmit`, strict + `exactOptionalPropertyTypes` + `noUncheckedIndexedAccess`) | pass, 0 errors |
| `npm test` (`vitest run`) | **7 files, 65 tests passed, 0 failed, 0 skipped** |
| `bash scripts/test-db.sh` (PostgreSQL 16.15, throwaway cluster) | pass: migration applies, re-apply rejected, behavioural checks, concurrent SKIP LOCKED claim |
| `NODE_USE_ENV_PROXY=1 node --experimental-strip-types scripts/smoke-live.ts` | pass (exit 0): 300 markets normalised / 0 rejected, 20/20 batch books, 0 blocking issues, live resolution NO; report in `tests/fixtures/polymarket/smoke-live-report-2026-11-28.json` |
| CI workflow | **not run** (cannot push) |

Two real bugs were found by tests and fixed: (1) a non-numeric book price made `assessBook`/`sortLevels`
throw instead of reporting `BOOK_LEVEL_INVALID`; (2) the off-grid final price-history point (`resolution_seconds: 0`) contradicted a uniform-spacing assumption.

## Research findings
- **Reference wallet verified:** `momom` = `0x3c8ac6a99d9c7a41860aec2ae7520c7aaa68b45a`. The case-study figures reproduce to the dollar
  using `avg_price × total_size` as "deployed". The "USD 6,557 rewards" is collateral *yield*. Profit on closed
  positions is 98,099; total realized is 98,998. The **only loss was an election-night exit at 0.75 from a No position whose market later resolved NO**.
  All 7 open positions (~USD 586k) share the **2027-01-01 deadline**, a correlated geopolitical cluster.
  Methodology is gross-deployment-based and selection-biased; this is **not evidence of skill**. Details: `docs/research/REFERENCE_WALLET_MOMOM.md`.
- **Historical data:** outcomes back to 2020; CLOB-era 12 h price history and individual trades; **no historical order books**;
  fine-grained history expires (1-minute data ≥ 7 days). Historical *executable* backtests are impossible, so prospective archiving is essential.
  Details: `docs/research/HISTORICAL_DATA_COVERAGE.md`.
- **Data quality:** 1,173 open markets lack `feeType`; 44 v1 markets lack token ids; 218 lack `endDate`; Gamma `outcomePrices` is `["0","0"]` on old resolved markets;
  book `timestamp` probably = last change (2.6–25 s lag observed).
- **Quantitative observation (evidence-based, not a signal):** about 2,543 open Yes/No markets show indicative Yes bids of 1–25¢ with ≥ USD 10k volume.
  On the Xi Jinping market (politics, fee 0.01) the executable No all-in price at USD 100–1,000 was 0.98713 against a 0.9865 midpoint.
  Break-even P(Yes) is therefore ≈ 1.29%. At that price, the No buyer needs the true probability below ~1.3% to make money.

## Infrastructure status
| Item | Status |
|---|---|
| Railway access | **None in this session** (no CLI, no MCP, no token). WeatherEdge Railway project not inspected |
| Proposed services | web, worker, PostgreSQL in project `tailedge` (EU region): `docs/DEPLOYMENT.md` |
| Deployment readiness | schema + CI ready; apps, Dockerfiles and migrate runner are Sprint 02 |
| Cost estimate | owner's allocation 10 / 15 / 10 USD; **Railway prices not verified** |
| Resources provisioned | **none** |

## Remaining blockers
1. GitHub access to `tailedge-terminal` (push) and read access to `weatheredge` / `cryptoedge`. Install the Claude GitHub App on those repos.
2. Existing 20 docs and AGENTS.md unread, so reconciliation is pending.
3. Railway credentials/integration for read-only inspection and pricing verification.
4. Unverified contract points: fee `exponent`, `/fee-rate` units, UMA price encoding beyond "0", book timestamp semantics, WS limits/reconnect, v2 books.

## Next sprint (Sprint 02) — prioritised backlog
| # | Item | Acceptance criteria |
|---|---|---|
| 1 | Merge Sprint 01 into the real repo; reconcile docs and AGENTS.md | branch pushed, PR open, CI green, conflicts documented |
| 2 | WeatherEdge read-only reuse review | reuse/reject list per file named in mandate §4 recorded in `WEATHEREDGE_REUSE_AUDIT.md` |
| 3 | Persistence layer + migrate runner | idempotent upserts for markets/tokens/rejections/books; migration runner records versions; tests against Postgres |
| 4 | `apps/worker` discovery job | full-universe discovery every 5 min under a lease; restart test proves no duplicate jobs; heartbeat + health |
| 5 | WebSocket adapter with REST reconciliation | reconnect with backoff, resubscribe, hash-mismatch triggers REST refresh; 1-hour soak test logged |
| 6 | Book freshness semantics | experiment confirming/refuting "timestamp = last change"; freshness gate based on the result |
| 7 | Category classification from event tags | every Yes/No market gets a category or `unknown` with reason |
| 8 | Filter profiles (mandate §12), versioned in `settings` | deterministic price/duration/volume/spread filters; failing markets inspectable with reasons |
| 9 | Historical coverage scan by creation year | table of first available price/trade per year in `HISTORICAL_DATA_COVERAGE.md` |
| 10 | Dockerfiles + Railway plan with verified pricing | images build locally; cost estimate from Railway's published pricing; approval request |
