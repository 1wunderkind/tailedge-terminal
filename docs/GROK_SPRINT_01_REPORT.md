# Grok Sprint 01 report

Project: TailEdge Terminal  
Owner: Marc Schwarzlose (GitHub `1wunderkind`)  
Branch: `grok/sprint-01`  
Report date: 2026-11-30  
Execution: Cursor cloud agent on a remote VM. Coordination for this assignment came from the owner's Grok Bot, which has no Railway access.

## Executive summary

Sprint 01 completed the Phase 0 read-only checks that this environment could actually run, and it landed a tested Phase 1 foundation on `grok/sprint-01`. `main` was not modified. Claude's branches were not modified and were not used as a source to copy.

What ran for real:

- Public Gamma, CLOB, Data API v2, and market WebSocket reads on 2026-11-30. Responses that are committed are the bodies returned by those calls, with two disclosed reductions: the large search payload keeps the verbatim `profiles` array, and the long price-history series keeps the first and last real points plus the real count. The geoblock fixture keeps `blocked`, `country`, and `region`; the egress IP was removed.
- The reference profile `momom` resolved to one full proxy wallet, `0x3c8ac6a99d9c7a41860aec2ae7520c7aaa68b45a`. Closed-position accounting reconstructs the published case-study totals. That is a reconciliation, not evidence of a durable edge.
- A TypeScript npm-workspace monorepo now has binary market parsing, label-based No-token alignment, CLOB book normalization, notional VWAP, the section 14 contract formulas, Kelly, strict source timestamps, and Vitest coverage. Lint, typecheck, tests, and the production build passed. Counts are in Testing.

What did not happen:

- No Railway project, database, or deploy.
- No authenticated trading call, wallet signature, or private key.
- No paid API and no paid model.
- PostgreSQL was not available. `apt-get install postgresql` failed with `Unable to locate package postgresql` after `archive.ubuntu.com` and `security.ubuntu.com` connection failures. `db/migrations/0001_phase1_core.sql` was checked statically and was not applied.
- The fee field disagreement between Gamma and CLOB is unresolved. Cost-adjusted signals stay blocked when both fields are present and disagree.
- The scanner, forecasts, durable ingestion, and paper ledger persistence are not built. The web app is a health shell and does not invent statistics.

## Execution environment

- Where: a Cursor cloud agent on a remote Linux VM (`hostname` `cursor`, user `ubuntu`), not the owner's laptop and not a local sandbox session. The run continues if the owner closes the laptop. The VM is the agent machine for this run. It is not a TailEdge production host. Persistent memory was not used as a substitute for these commands.
- Tools that worked: filesystem, bash, git 2.43, GitHub authentication for `1wunderkind/tailedge-terminal`, Node.js v22.23.4, npm 10.9.9, Vitest 3.2.7, TypeScript 5.7, public HTTPS, and the public market WebSocket.
- Tools that were missing: Railway CLI, Railway credentials, Docker, and `psql`. Installing PostgreSQL failed: apt could not refresh Ubuntu package indexes (`Connection failed` to archive.ubuntu.com and security.ubuntu.com) and then reported `Unable to locate package postgresql`. Docker images were not built.
- Network: public Polymarket reads returned HTTP 200 from this VM. `https://polymarket.com/api/geoblock` returned `blocked: true`, `country: US`, `region: OR`. The IP is omitted here. No bypass was attempted. Trading routes were not called.
- WeatherEdge was readable through the Cursor GitHub connection. The `gh` CLI token received HTTP 404 for the same private repository, so that token was not treated as access.

## GitHub status

- Starting commit, and the commit this branch was created from: `b2eee4822d9d0f3590ed0f05d244addbf27be704` (`Initialize .env.example` on `main`).
- Development branch: `grok/sprint-01`.
- Foundation commit: `ebb1099ab251dc0e292e0bb6b335d5503c0f8522` (`Add the Sprint 01 research foundation.`).
- Report commit: `ebb800e3538b8850156614b69c963c7eadea7a38` (`Record the Sprint 01 completion report.`).
- Draft pull request: https://github.com/1wunderkind/tailedge-terminal/pull/3
- Push: `git push -u origin grok/sprint-01` succeeded. `main` was not updated. The tip commit after this section records the pull request URL.
- Remote branches left untouched: `main`, `claude/sprint-01-foundation` (`e62a2e0d3a1149555cdd55044907d1e690d9df21`), `claude/sprint-02-ingestion` (`430430b01fb96ed5bf7c2159c07ad5968a56cf45`). Their files were not read.
- Visibility check: `gh repo view 1wunderkind/tailedge-terminal` reported `visibility: PUBLIC` and `isPrivate: false`. The approved decision log says private. Visibility was not changed.
- WeatherEdge paths confirmed on `main` by directory listing, read-only: `packages/providers/src/polymarket/gamma.ts`, `clob.ts`, `mapper.ts`; `packages/core/src/vwap.ts`, `paper.ts`; `apps/web/src/server/runtime.ts`; `apps/web/src/components/Sidebar.tsx`; `docs/ARCHITECTURE.md`. `gamma.ts`, `clob.ts`, and `vwap.ts` were read. `clob.ts` substitutes `Date.now()` when a book timestamp does not parse. TailEdge rejects that book instead. Nothing was written to WeatherEdge or CryptoEdge.

Changed areas on this branch: `GROK.md`, `docs/GROK_MASTER_MANDATE.md` (byte-for-byte copy of the issued mandate, SHA-256 `7d68766dc482a26ec9d34c6c2ce8b8cdb8adffd230de22a5ca619c94ae3eb3b0`), this report, API and status docs, `packages/*`, `apps/web`, `apps/worker`, `db/migrations/0001_phase1_core.sql`, `tests/`, `scripts/polymarket-readonly-smoke.mjs`, `Dockerfile.web`, `Dockerfile.worker`, `.github/workflows/ci.yml`, `package.json`, `package-lock.json`.

## API validation matrix

Documentation source unless noted: `https://docs.polymarket.com/llms.txt` and the linked pages fetched on 2026-11-30. Observation time for the first sweep: `2026-11-30T12:36:27.655Z`. Wallet and full-book follow-ups: `2026-11-30T12:41:27Z` through `2026-11-30T12:41:37Z`. WebSocket full frames: `2026-11-30T12:42:18.880Z`.

| Endpoint | Documentation | Test | Observed | Coverage and limits |
|---|---|---|---|---|
| `GET https://gamma-api.polymarket.com/markets?closed=false&limit=3&offset=0` | List markets | HTTP 200 | JSON array of 3 markets | Offset paging still works on this route |
| `GET /markets?closed=false&limit=2&offset=0` and `offset=2` | List markets | HTTP 200 | Ids `559651`, `559652` then `559653`, `559654` | Pages did not overlap in this sample |
| `GET /markets?closed=true&limit=2` | Closed markets | HTTP 200 | Includes market `12`, Biden/coronavirus, `closedTime` `2020-11-02 16:31:01+00` | Metadata reaches 2020. `outcomePrices` were both `"0"` |
| `GET /events?closed=false&limit=2` | List events | HTTP 200 | Array of 2 events with nested markets and tags | Tags were on the event in this sample |
| `GET /markets/keyset?closed=false&limit=2` | Keyset markets | HTTP 200 | `{ markets, next_cursor }` | Cursor length 216 on page 1 |
| `GET /markets/keyset?...&after_cursor=` | Keyset page 2 | HTTP 200 | Next two markets, new cursor | Used as the discovery walk |
| `GET /events/keyset?closed=false&limit=2` | Keyset events | HTTP 200 | `{ events, next_cursor }` | Tested one page |
| `GET /markets/keyset?...&offset=1` | Offset rejected on keyset | HTTP 422 | `offset is not allowed on keyset endpoints` | Do not send `offset` to keyset |
| `GET /tags?limit=5` | List tags | HTTP 200 | Array of 5 | Sample only |
| `GET /public-search?q=momom&search_profiles=true` | Search | HTTP 200 | 7 profiles, events also returned | Fixture keeps profiles only. Events omitted for size and disclosed |
| `GET /public-profile?address=0x3c8ac6a99d9c7a41860aec2ae7520c7aaa68b45a` | Public profile | HTTP 200 | `name` `momom`, pseudonym `Massive-Phase`, created `2024-06-29T05:33:31.374391Z` | Address required by the schema. A shortened address was not queried |
| `GET https://clob.polymarket.com/book?token_id=` | Order book | HTTP 200 | 15 bids, 181 asks, timestamp ms string, `tick_size` `0.001` | Bids low to high, asks high to low on the wire |
| `POST /books` body `[{ token_id }]` | Batch books | HTTP 200 | Array of 1 book | One token only. Batch limits and HTTP 429 were not observed |
| `GET /midpoint`, `/spread`, `/price?side=BUY`, `/last-trade-price` | Prices | HTTP 200 | Mid `0.016`, spread `0.002`, buy `0.015`, last `0.018` / `BUY` | Midpoint is not used as an executable price |
| `GET /fee-rate`, `/tick-size` | Market parameters | HTTP 200 | `base_fee` 1000, `minimum_tick_size` 0.001 | See fee disagreement below |
| `GET /time` | Server time | HTTP 200 | Unix seconds `1796042191` | Seconds, not milliseconds |
| `GET /book?token_id=not-a-token` | Missing book | HTTP 404 | `No orderbook exists for the requested token id` | Not fabricated as an empty book |
| `GET /prices-history?interval=1d&fidelity=60` | CLOB history | HTTP 200 | 26 points, `t`/`p` | About one day |
| `GET /prices-history?interval=max&fidelity=10080` | CLOB history | HTTP 200 | 68 points, first `t` 1752105608 (`2025-07-10`) | Weekly grain for the sampled token |
| Same history for the 2020 market token | CLOB history | HTTP 200 | `{ "history": [] }` | Empty is the real body |
| `GET https://data-api.polymarket.com/v2/status` | Freshness | HTTP 200 | `age_seconds` 16, Polygon chain 137 | Serving lag was a few seconds |
| `GET /v2/prices-history` without a window | Token history | HTTP 400 | `provide a time component` | Not retried as success |
| `GET /v2/prices-history?start=2020&end=now&bucket_seconds=43200` | Token history | HTTP 400 | span must be at most 15 days | Hard window when `start`/`end` are set |
| `GET /v2/prices-history?interval=max` | Token history | HTTP 200 | 952 points, first timestamp 1751587200 (`2025-07-04`), 12-hour grain | Fixture stores the ends and the count |
| `GET /v2/leaderboard?time_period=all&limit=3` | Leaderboard | HTTP 200 | Page of 3 | Not a wallet search |
| `GET /v2/leaderboard?user=<momom>` | One wallet | HTTP 200 | `user_name` `momom`, `pnl` 98997.909904, `rank_pnl` 2047 | `volume` is in shares |
| `GET /v2/user-stats?user=` | Profile stats | HTTP 200 | `trades` 50, `trade_count` 2385, deposits and withdrawals `null` | Definitions differ from a fill count |
| `GET /v2/value`, `/v2/user-volume`, `/v2/user-pnl?interval=all` | Portfolio | HTTP 200 | Value 599252.9609. PnL series was about 13 MB and was not committed | Series was not fully analyzed |
| `GET /v2/positions?status=OPEN` and `CLOSED` | Positions | HTTP 200 | 7 open, 43 closed, `has_more` false | Accounting columns saved |
| `GET /v2/activity?limit=20` | Activity | HTTP 200 | `YIELD` and `TRADE`, `has_more` true | Not walked to the end |
| `GET /positions` on the v1 host path | Retired | HTTP 410 | `Data API v1 has been retired` | Do not use v1 |
| `GET https://polymarket.com/api/geoblock` | Geographic check | HTTP 200 | `blocked: true`, US/OR | Reads still succeeded |
| `GET https://polymarket.com/@momom` | Public page | HTTP 200 | Title `@momom on Polymarket`. Same proxy wallet repeated in the HTML | `/profile/momom` did not contain that address |
| `wss://ws-subscriptions-clob.polymarket.com/ws/market` | Market channel | Connected | JSON array book snapshot, text `PONG`. An earlier 8-second session also received `price_change` | No sequence field. Disconnect, resubscribe, and REST reconciliation were not executed live |

Documented and intentionally not called: order placement, cancel, authenticated user channel, relayer, bridge, and any signing route.

Documented and not exercised in this sprint: rewards-by-date, `/v2/resolutions`, holders, open interest, combo routes, path-style fee and tick endpoints, and a live HTTP 429. No rate-limit response was observed, so retry behavior is unit-tested with an injected failure rather than a captured 429 body.

### Fees and settlement

The fees page states `fee = C × feeRate × p × (1 - p)`, rounded to 5 decimal places, with makers unpaid. Geopolitics is listed at fee rate 0. Category is not inferred from a title.

The sampled market "Xi Jinping out before 2027?" returned Gamma `feeType` `politics_fees`, `feeSchedule.rate` `0.01`, `takerOnly` true, and both `makerBaseFee` and `takerBaseFee` `1000`. CLOB `base_fee` was `1000`. The fee-rate OpenAPI schema calls `base_fee` basis points and shows an example of 30. `1000 / 10000 = 0.10`, which is not `0.01`. The research fee is therefore `uncertain` and is not defaulted to zero.

Resolution documentation describes UMA proposal, a two-hour challenge, dispute and DVM paths, a 50/50 unknown payout, and Chainlink TWAP for up/down markets. Those flows were read. They were not replayed against chain state. The 2020 closed market's `umaResolutionStatuses` was an empty array.

### Historical coverage

- Gamma still returns 2020 market metadata.
- CLOB and Data API price history for that 2020 token were empty arrays. Absence was stored as absence.
- For the July 2025 market, Data API `interval=max` started `2025-07-04` and CLOB weekly history started `2025-07-10`. The market `createdAt` was `2025-07-03T20:25:56.889606Z`.
- A pinned `start`/`end` wider than 15 days is rejected. `interval=max` is a different query and returned 952 points.
- No public route tested here returned historical order-book depth. A historical price is not an executable fill.

## Application implementation

### Modules

- `packages/shared`: categories, filter profile `provisional-v1`, domain types.
- `packages/core`: timestamps, No-token alignment, pagination, book normalization, VWAP, contract math, Kelly, fees, settlement, screening, concentration, structural checks, in-memory ledger, job lease, backoff.
- `packages/providers`: Gamma keyset discovery, CLOB REST, Data API stats/positions, WebSocket frame parser. No trading client.
- `packages/database`: reads `db/migrations/0001_phase1_core.sql` and checks required tables and the absence of zero defaults on price columns.
- `apps/worker`: HTTP `/health`. Refuses `EXECUTION_MODE=live`.
- `apps/web`: Next.js shell and `GET /api/health`. No dashboard numbers.
- `tests/unit`, `tests/integration`, `tests/fixtures/polymarket`.

### Architecture choices

- Node 22, TypeScript strict, npm workspaces, Zod on provider payloads, Vitest.
- Pure functions do not call `Date.now()` or `Math.random()`. Receipt time and jitter inputs are arguments.
- Discovery returns accepted binary markets and named rejections. HTTP failures throw. An empty page is not invented after an error.
- No contracts are identified by the label `yes` / `no` after trim and case fold. Any other shape is rejected, including a fixed assumption that No is index 1.
- Books with a missing timestamp, a non-instant date, an invalid level, a duplicate price, a cross, or age beyond the caller-supplied limit are not tradable.
- VWAP walks asks for buys and bids for exits. Partial fills stay partial. An empty book has `vwap: null`.
- A price-filter pass is not a verified opportunity. Verification requires an independent forecast with evidence, a known fee, fresh depth, and positive conservative expected value. No forecast model is wired, so verified opportunities are not produced from live data in this sprint.
- Phase 1 SQL covers events, markets, outcome tokens, snapshots, books, price history, resolution rules, jobs, health, audit, settings, and alerts. Forecast, wallet, and paper-trading tables stay in `docs/DATABASE_SCHEMA.md` until those phases.
- Tailwind and Playwright are deferred to the Phase 2 terminal. The shell uses a small stylesheet so the page is readable. That is a scope cut, not a rejection of the baseline.

### Dependencies

Runtime: `zod`, `next`, `react`, `react-dom`. Development: `typescript`, `vitest`, `eslint`, `typescript-eslint`, `@types/node`. No Redis, no trading SDK, no paid client.

### Outstanding

Durable ingestion, WebSocket session management, Postgres apply, fee reconciliation, forecasts, scanner, paper portfolios backed by a database, wallet activity reconstruction beyond the position snapshot, and authentication.

## Testing

Commands run in `/workspace` after the implementation was in place:

```text
npm run lint
```

ESLint completed with exit code 0. No errors were reported on the second run (the smoke script is excluded from lint; it is the capture script, not library code).

```text
npm run typecheck
```

`tsc -p tsconfig.json --noEmit` and `tsc -p apps/web --noEmit` completed with exit code 0.

```text
npm test
```

Vitest 3.2.7:

- Test files: 5 passed, 0 failed
- Tests: 36 passed, 0 failed, 0 skipped
- Files: `tests/unit/quantitative.test.ts` (10), `tests/unit/market-structure.test.ts` (14), `tests/unit/ledger-retry.test.ts` (2), `tests/unit/worker-health.test.ts` (1), `tests/integration/polymarket-fixtures.test.ts` (9)

```text
npm run build
```

Package builds and `next build` (Next.js 15.5.29) completed with exit code 0. Routes: `/` static, `/api/health` dynamic.

Skipped tests: none. PostgreSQL migration apply was not a Vitest case because no server was available. The SQL file is checked by `migrationProblems` and that test passed. WebSocket reconnect, worker restart against a database, and UI end-to-end tests were not written because those behaviors are not implemented. They are not counted as passes.

The live smoke script is `scripts/polymarket-readonly-smoke.mjs`. It is not part of CI. CI (`.github/workflows/ci.yml`) runs lint, typecheck, test, and build on Node 22. The first Actions run on `b40f609` failed lint on the generated `apps/web/next-env.d.ts` triple-slash reference. That file is now ignored by ESLint because Next.js rewrites it.

## Quantitative research findings

### Wallet verification

Verified. The full proxy wallet was returned by the public APIs. It was not guessed.

- Gamma search profile with exact `name` `momom` and `proxyWallet` `0x3c8ac6a99d9c7a41860aec2ae7520c7aaa68b45a`.
- Gamma `public-profile` for that address: same name, pseudonym `Massive-Phase`, public username flag true.
- `https://polymarket.com/@momom` contained the same address.
- Data API user stats and leaderboard `user_name` `momom` use the same wallet.

Other names in the same search (`Momomo`, `Momom-486`, `momoml`, and three more) have different wallets. They were not used. The abbreviated form `0x3c8a…b45a` matches this address and none of those neighbors in the search result.

### What the position snapshot supports

Pulled `2026-11-30T12:41:37.149256Z`. Both position queries returned `has_more: false`.

- 50 positions: 43 closed, 7 open.
- Outcomes: 42 closed No, 1 closed Yes, 7 open No. That is 49 No positions.
- Closed positions with `realized_pnl > 0`: 42. The one non-positive closed position is No on "Will a nuclear weapon detonate in 2024?" at average price 0.914, realized PnL -11719.2901.
- Sum of closed `realized_pnl`: 98098.5608.
- Closed `entry_cost_usdc` sums to about 0. The field is not remaining deployed capital after close.
- Estimated entry notional `total_size * avg_price` on closed rows: 1313875.8666.
- Capital-weighted days from `first_entry_at` to `last_event_at`, weighted by that estimate: 185.99.
- Entry-price buckets on that estimate, profitable/count, notional, realized PnL:
  - Below 0.90: 8/8, 490405.09, 62665.33
  - 0.90 to below 0.95: 13/14, 573773.88, 28484.88
  - 0.95 and above: 21/21, 249696.89, 6948.35

Those figures match the case study's 50 markets, 49 No, 43 closed, 42 profitable, about $1,313,876 deployed, about $98,099 realized, about 186 days, and the three entry-price rows. The match uses the reconstruction above. It is not a raw "deployed capital" field.

All-time `realized_pnl` on user stats was 98997.909904. That is larger than the closed sum by about the realized PnL still attached to open rows. `trades` is 50 and `trade_count` is 2385. Those are different counts. `volume_usdc` was 2122545.742062, which is not the case-study deployed capital.

`deposits` and `withdrawals` were null. Cash accounting is incomplete. `yield_income` was 6597.793, `reward_income` 230.1286, and `wallet_income` 6827.9216. None of those equals the reported extra rewards of 6,557. The rewards line is not verified. `fees_paid` was -134.61847, which is small relative to the notional and is consistent with many fee-free or lightly charged markets, not with a reconstructed fee audit.

Open positions are all No. One sample is "Will China invade Taiwan by end of 2026?" This report does not turn that into a signal.

### Unsupported hypotheses

- One reconciled wallet does not show a persistent market inefficiency.
- High win rate at prices above 0.90 does not show positive expected value after a large loss. The nuclear-detonation No lost about 11,719 against many small wins.
- Historical prices without depth are not proof of executable entries.
- No independent forecast was produced. Nothing in the system is a verified positive-EV opportunity.
- Social or attention data was not collected. Grok/X research remains an optional later module and is not a dependency.

## Infrastructure

- Railway access: none. No CLI, no token, no project created. The owner's Grok Bot also has no Railway access. Estimated split remains web 10 / worker 15 / PostgreSQL 10 USD per month inside a 35 USD ceiling. Those are not measured prices.
- Prepared and not deployed: `Dockerfile.web` (Next standalone; build output is `apps/web/.next/standalone/apps/web/server.js`), `Dockerfile.worker`, health endpoints, `docs/RAILWAY_ARCHITECTURE.md`.
- Actual resources provisioned: none.
- PostgreSQL: not applied. `apt-get install postgresql` failed (`Unable to locate package postgresql` after index connection failures). The migration file is in the repo and the static invariant test passed.

## Independent architectural recommendations

Agreed with the baseline: TypeScript workspaces, separate core math and providers, PostgreSQL migrations, no Redis at the start, research-only mode, label-based outcome alignment, executable VWAP rather than midpoints, fail closed on stale or missing data, and a draft branch instead of committing to `main`.

Changes proposed, with the evidence above:

1. Treat Data API v2 as the wallet and history contract. v1 returned HTTP 410.
2. Use Gamma keyset cursors. Do not send `offset` to `/markets/keyset` or `/events/keyset`.
3. Do not copy the WeatherEdge book timestamp fallback to `Date.now()`.
4. Hold cost-adjusted research when `feeSchedule.rate` and CLOB `base_fee` disagree. Resolve the unit with a written mapping and a fixture per category before using either number alone.
5. Do not classify a market from its title. The Xi market's embedded event had `tags: null`, so the classifier returned `other`. A later tag lookup can fill that. It should not guess geopolitics from the question text, including for the fee waiver.
6. Keep the repository decision "private" only if GitHub is actually private. The API currently says public. That is an owner decision. This sprint did not change it.
7. Defer Tailwind, Playwright, and the full navigation shell until the scanner has real rows to show.

## Remaining blockers

- Repository visibility was an open conflict at sprint close. The owner later confirmed that the repository stays public. See the decision section below.
- Railway credentials were absent at sprint close. The owner later approved USD 35 per month as the maximum. No project has been created. See the decision section below.
- PostgreSQL was not installed here, so the migration is unapplied.
- Gamma versus CLOB fee units disagree on the sampled market.
- Many sampled markets have no tags, so category filters do not yet see a real category.
- Historical prices are missing for at least one 2020 market, and historical depth was not found.
- Wallet deposits, withdrawals, and the 6,557 reward figure are not reconciled. Activity pagination was not finished.
- WebSocket disconnect, resubscribe, and REST reconciliation were not run live. Captured frames had no sequence number.
- No forecast model, no durable worker loop, no persisted paper ledger.
- This VM is geoblocked for Polymarket trading. Research reads worked. A production host in another region still needs its own geoblock check. Do not bypass it.
- CI on GitHub has not run until the branch is pushed.
- Claude's parallel branches are uncompared. They were not opened or copied.

## Next sprint

Ordered backlog. Each item is done only when its acceptance check passes in this repository.

1. Apply `0001_phase1_core.sql` to a disposable PostgreSQL, then insert and re-read one market and one book with an idempotency key. Acceptance: a second insert with the same key does not duplicate the row, and a missing source timestamp is stored as null or rejected, never replaced with `now()`.
2. Resolve the fee mapping on at least three live markets with different `feeType` values. Acceptance: a table shows Gamma rate, CLOB `base_fee`, and the formula result, and any disagreement remains `uncertain` in code.
3. Run a market-discovery backfill with keyset cursors and persist rejections. Acceptance: duplicate market ids across pages are counted, non-binary markets are rejected with a reason, and No token ids match labels rather than a fixed index.
4. Add a WebSocket reader with PING, snapshot apply, and REST repair. Acceptance: a dropped socket resubscribes, a book older than the configured age is not a signal, and the test uses a captured frame plus a simulated disconnect.
5. Finish the momom activity walk and separate yield, rewards, and trades. Acceptance: the report states whether 6,557 can be reproduced from activity rows, and it leaves the number unverified if the rows do not sum to it.
6. Measure price-history coverage by year on a sample of closed markets. Acceptance: empty histories stay empty in the table, with the token id and the endpoint status.
7. Phase 2 shell: scanner fed only by stored rows, with an explicit empty state. Acceptance: the page shows no numeric example data, and a market without a forecast is not labeled as positive expected value.
8. Create the Railway project only after the owner selects which implementation to host. The approved maximum is USD 35 per month. Acceptance: one web service, one worker, and one PostgreSQL database, with the measured monthly estimate inside that cap, and no second copy of the stack.

The pull request that carries this report is a draft. It is not a request to merge.

## Owner decisions after this report

On 2026-11-30 the owner confirmed two items that this report had left open:

- `1wunderkind/tailedge-terminal` stays public.
- The infrastructure ceiling of USD 35 per month is the approved maximum.

No Railway project was created with that approval. This environment still has no Railway CLI or credentials. Hosting this draft waits until the owner selects the implementation to run and this agent can reach a Railway account. Spend then stays inside the cap.
