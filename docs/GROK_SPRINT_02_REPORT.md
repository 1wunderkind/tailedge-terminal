# Grok Sprint 02 report

Project: TailEdge Terminal  
Branch: `grok/sprint-02-ingestion`  
Base: `grok/sprint-01` at `693aba7b5dcbc1dd1c302d45b5b9cdcdc4105e42`  
Report date: 2026-11-30  
Mode: research and paper trading only. No Railway resources were created. The repository stays public. The infrastructure maximum remains $35 per month.

## Executive summary

Sprint 02 adds ingestion on top of the Sprint 01 foundation.

- Phase 1 SQL and the new `0002_ingestion.sql` rejection table were applied and tested in process with PGlite, a PostgreSQL engine. A repeated market write stays one row. A book with no source timestamp is not stored, and the receipt time is not written into `source_timestamp`.
- Eight live fee types were compared. CLOB `base_fee` was 1000 while Gamma rates were 0.01 or 0.05. Those markets stay `uncertain`. A market with `feesEnabled: false` and CLOB `base_fee` 0 is stored as an explicit zero fee.
- Discovery results can be written idempotently. No tokens stay aligned by label. Duplicate rejection keys do not multiply.
- The market socket sends the same subscription again after a disconnect, and a stale socket book is replaced only by a valid REST book.
- The momom activity feed was walked to the end: 29 pages, 2,807 rows, `has_more: false`. Yield is 6,597.793 and rewards are 230.1286. Neither equals the published extra rewards of 6,557, nor does their sum.
- One closed market per year from 2020 through 2026 was checked. 2020–2023 samples returned an empty price history. 2024–2026 samples returned points. Empty stays empty.
- `/scanner` renders an empty state and does not invent statistics.

## Execution environment

Same Cursor cloud VM as Sprint 01. Node.js v22.23.4. No Railway CLI or credentials. System `postgresql` still could not be installed from Ubuntu archives. PGlite ran the migrations inside the test process. Public Polymarket reads succeeded. No trading call was made.

## GitHub

- Branch: `grok/sprint-02-ingestion`, created from `693aba7b5dcbc1dd1c302d45b5b9cdcdc4105e42`.
- `main` and the Claude branches were not modified.
- Ingestion commit: `f76cbfec90b687b9f97b6383df5db191f9cc394b`.
- Draft pull request: https://github.com/1wunderkind/tailedge-terminal/pull/4, stacked on https://github.com/1wunderkind/tailedge-terminal/pull/3.
- Sprint 01 pull request https://github.com/1wunderkind/tailedge-terminal/pull/3 stays open. Its description was left as edited by the owner.

## What was tested live

Fee samples at `2026-11-30T13:42:51.874Z`, the disabled-fee market shortly after, activity from `2026-11-30T13:43:18.245Z` through the following pages, and price history at `2026-11-30T13:43:57.043Z`. Details are in `docs/FEE_MAPPING.md` and `docs/HISTORICAL_COVERAGE.md`.

The WebSocket reconnect and REST repair were exercised with the saved book fixture and a fresh REST book, not with a second live disconnect.

## Application

- `db/migrations/0002_ingestion.sql` adds `ingestion_rejections`.
- `@tailedge/database` applies the SQL files and upserts markets, tokens, books, and rejections.
- The worker command `discover` reads Gamma and writes `DATABASE_URL`. It exits if that variable is missing or if `EXECUTION_MODE=live`. It was not pointed at a live database in this run.
- `feesEnabled: false`, with no positive Gamma rate and no positive taker fee, is fee rate 0. Any other Gamma-versus-CLOB disagreement stays uncertain.
- `/scanner` is a static empty state.

## Testing

Commands run from `/workspace` after the Sprint 02 code was in place:

```text
npm run lint
```

Exit 0.

```text
npm run typecheck
```

Exit 0.

```text
npm test
```

Vitest 3.2.7: 7 files passed, 41 tests passed, 0 failed, 0 skipped. The new files are `tests/unit/ingestion.test.ts` (4) and `tests/integration/persistence.test.ts` (1). The persistence test applied both migrations on PGlite.

```text
npm run build
```

Exit 0. Next.js routes include `/scanner`.

## Wallet and history

Activity types for `0x3c8ac6a99d9c7a41860aec2ae7520c7aaa68b45a`:

| Type | Rows | usdc_size sum |
|---|---:|---:|
| YIELD | 322 | 6597.793 |
| REWARD | 62 | 230.1286 |
| TRADE | 2385 | 2122493.010992 |
| REDEEM | 38 | 1240038.162217 |

YIELD matches the earlier user-stats `yield_income`. REWARD matches `reward_income`. TRADE count matches `trade_count`. The published 6,557 is not any of those totals and is not YIELD plus REWARD (6,827.9216). It stays unverified. Deposits and withdrawals were still null on the earlier stats read and were not in this activity feed.

Price history for the sampled 2020–2023 markets came back as empty arrays with HTTP 200. Later samples have history. That does not prove every old market is empty or every new market is complete.

## Blockers

- Railway project `tailedge-grok` (`df27a4d8-640b-4c27-865f-8b891f426af9`) was created empty on 2026-11-30. Claude's project `tailedge` was not changed. No services were added. The workspace estimate for the current billing period is about $52, above the $35 TailEdge cap, so a second web, worker, and database were not started.
- No long-running worker is connected to a hosted database. `discover` is implemented and unrun against production.
- Fee units remain unresolved for markets that publish both a Gamma rate and CLOB `base_fee` 1000.
- The socket repair is tested with fixtures. A live drop-and-reconnect was not repeated.
- The scanner has no rows until discovery is run against a database.

## Next

1. Point `DATABASE_URL` at a database inside the $35 cap only after the implementation to host is chosen, then run `discover` with a page cap and confirm the rejection and market counts.
2. Keep cost-adjusted signals off for the unresolved fee types until Polymarket documents the `base_fee` unit.
3. Add the live socket loop to the worker once a database is available, with the same stale-book rejection the fixture test covers.
