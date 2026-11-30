# Decisions
2026-11-28: private standalone repo; separate Railway project; TypeScript/npm workspace; Next.js API/UI and independent worker; PostgreSQL SQL migrations; no Redis initially; research/paper only; $35 monthly infrastructure ceiling; no paid provisioning yet. Architecture and retention are provisional pending tests and measured costs.

## Sprint 01 (Claude Code, 2026-11-28)

| ID | Date | Decision | Rationale | Status |
|---|---|---|---|---|
| D-S01-01 | 2026-11-28 | Build Sprint 01 in a local staging repo because the session could not read `1wunderkind/tailedge-terminal`. | Keep Phase 0/1 work moving; the code depends only on the mandate. | Done: reconciled with the existing 20 docs on branch `claude/sprint-01-foundation` once read access appeared |
| D-S01-02 | 2026-11-28 | Use Data API **v2** exclusively. | v1 retired 2026-11-02 (live 410). | Final |
| D-S01-03 | 2026-11-28 | Select asset ids by `version` (v1 → `clobTokenIds`, v2 → `positionIds`); identify No by label. | Docs: both arrays may be populated. Mandate forbids index assumptions. | Final |
| D-S01-04 | 2026-11-28 | Fee model `rate × (p(1−p))^exponent × shares` from Gamma `feeSchedule`; unknown config blocks signals. | Matches documented formula for exponent = 1 (all observed). Exponent semantics undocumented. | Assumption, re-verify |
| D-S01-05 | 2026-11-28 | `decimal.js` for book/VWAP/fees; plain `number` for probability research maths. | Exact money arithmetic. Probabilities do not need exact decimals. | Final |
| D-S01-06 | 2026-11-28 | Resolution primary source `/v2/tokens` (`final_price`). `/v2/resolutions` is audit only; UMA `price` mapping marked `inferred`. | Tokens endpoint is label-explicit; UMA encoding is undocumented by Polymarket. | Final |
| D-S01-07 | 2026-11-28 | Do not use the CLOB book `timestamp` alone for freshness. | Observed 2.6–25 s lag on quiet books; likely last-change time. | Hypothesis, verify Sprint 02 |
| D-S01-08 | 2026-11-28 | PostgreSQL job leases + `SKIP LOCKED`; no Redis. | Mandate §9; verified with concurrent claim test. | Final |
| D-S01-09 | 2026-11-28 | Vitest 5.1, TypeScript 5.9, Zod 4.6. | Earlier Vitest/Zod versions had open advisories (critical tinypool, high zod). `npm audit`: 0 vulnerabilities. TS 7 avoided (new compiler, not needed). | Final |
| D-S01-10 | 2026-11-28 | Live API calls never run in the default test suite; `scripts/smoke-live.ts` is opt-in. | Deterministic CI; avoids unintended load. | Final |
| D-S01-11 | 2026-11-28 | Reference wallet `momom` = `0x3c8ac6a99d9c7a41860aec2ae7520c7aaa68b45a` (verified). | Unique profile name match, address prefix/suffix match, exact numeric reconciliation. | Final |

## Sprint 02 (research items run in the Sprint 01 session, 2026-11-28)

| ID | Date | Decision | Rationale | Status |
|---|---|---|---|---|
| D-S02-01 | 2026-11-28 | Book freshness = time since last **confirmation** (`assessBookFreshness`); provider book timestamp kept as "last change". | Experiment: timestamp changed with the hash in 1,897/1,897 cases and stayed frozen for hours on unchanged books (`docs/research/BOOK_TIMESTAMP_SEMANTICS.md`). Supersedes hypothesis D-S01-07. | Final |
| D-S02-02 | 2026-11-28 | WebSocket adapter: initial subscription ≤ 750 assets, further assets via dynamic `subscribe` batches; verify a snapshot per asset; never apply deltas without one. | Measured: 751+ in the initial message silently drops snapshots while deltas continue; dynamic subscribes are not capped at 750. | Final; per-connection ceiling > 1,250 untested |
| D-S02-03 | 2026-11-28 | Resolution model adds `FRACTIONAL` with an explicit `noPayout`; migration 0002 (additive) adds a consistency-checked `no_payout` column. | Observed real payouts of 0.9/0.1, 0.04451/0.95549 and 0.2/0.8. | Final |
| D-S02-04 | 2026-11-28 | Flag rules containing a 50/50 clause (`RESOLUTION_SPLIT_CLAUSE`, warning) and require review before a market can qualify. | 13.3% of open Yes/No markets have such a clause. In "X before Y" race markets the split is the default outcome (China–Taiwan before GTA VI: No 0.82 → redeemed 0.50). | Final; edge-case vs default classification is Phase 3 |
| D-S02-05 | 2026-11-28 | Do not infer category from `feeType`. | `zero_fees` covered ~470 GPU-rental markets, not only geopolitics. | Final; tag-based classification in backlog |
| D-S02-06 | 2026-11-28 | Historical price studies start with markets ending 2023; trade-level studies with markets closed from Dec 2023. | Coverage scan of 376 markets (`docs/research/HISTORICAL_DATA_COVERAGE.md`). | Final |
| D-S02-07 | 2026-11-28 | UMA `price` mapping 0 / 5e17 / 1e18 kept but still labelled `inferred`; `/v2/tokens` remains authoritative. | Corroborated on 5 markets; undocumented by Polymarket; sentinel `"69"` seen on an emergency resolution. | Final |

## Sprint 02 — Phase 1 completion and Phase 2 start (Claude Code, 2026-11-28, branch `claude/sprint-02-ingestion`)

| ID | Date | Decision | Rationale | Status |
|---|---|---|---|---|
| D-S02-08 | 2026-11-28 | Migration runner with advisory lock, SHA-256 checksums (refuse edited applied files) and out-of-order detection; the worker migrates on start. | Two Railway instances may start together; applied migrations must be immutable. | Final |
| D-S02-09 | 2026-11-28 | Change-driven market writes: structural hash of the raw payload (volatile trading fields excluded); volatile fields and snapshots refreshed at most hourly; rejection rows likewise. | Full rewrites would cost ~400 MB of writes per 5-min cycle. Measured on live data: second cycle wrote 121 of 24,392 markets (0.5%). | Final |
| D-S02-10 | 2026-11-28 | Discovery pages the whole universe but does not persist `sports` (configurable `DISCOVERY_EXCLUDE_CATEGORIES`); excluded markets are counted per run, not stored as rejections. | 115,625 of 143,574 open markets (80%) are sports; mandate allows category exclusions; keeps storage at ~208 MB. | Final; revisit if a sports study is wanted |
| D-S02-11 | 2026-11-28 | Demo and live data never share a database (`settings.data_mode`, enforced at worker start). Demo mode uses the captured Gamma fixture only and has no book job. | ARCHITECTURE: "Separate demo fixtures from live data". | Final |
| D-S02-12 | 2026-11-28 | Books for research candidates: one overwritten `current_books` row per token; archive into `book_snapshots` at most hourly (top 20 levels). | ~1.2 M archived level rows/day instead of ~29 M; the scanner reads only current rows. | Final |
| D-S02-13 | 2026-11-28 | The default research profile `default@1` excludes sports, crypto and weather, and evaluates the No price on the **all-in executable** price for USD 100, not on indicative quotes. | Mandate §11 (exclusion of sister-project categories allowed) and §14 (displayed ≠ executable). | Final; thresholds remain unvalidated |
| D-S02-14 | 2026-11-28 | Without a forecast a passing market is only `candidate_unverified`; the scanner shows the deterministic break-even P(Yes) = 1 − a instead of any expected value. | Mandate §12: no market without an independent forecast may be presented as positive-EV. | Final |
| D-S02-15 | 2026-11-28 | WebSocket confirmation time = latest liveness on the connection that delivered the asset's snapshot. | Quiet books receive no messages; supported by 390 reconciliation checks with no unexplained divergence. REST reconciliation stays as backstop. | Assumption, monitored |
| D-S02-16 | 2026-11-28 | Web access via HTTP Basic auth in `proxy.ts`, failing closed (503 without configured credentials); only `/api/health` is public. Password stored as SHA-256 in the environment. | Mandate §29 private access; minimal moving parts for a single-owner terminal. | Final for now; revisit before any multi-user use |
| D-S02-17 | 2026-11-28 | `erasableSyntaxOnly` in TypeScript config. | The worker runs via Node type stripping, which cannot execute parameter properties or enums; caught by an end-to-end run. | Final |

## Owner decisions (2026-11-30)

| ID | Date | Decision | Rationale | Status |
|---|---|---|---|---|
| D-O-01 | 2026-11-30 | The repository is **public** (owner changed visibility "to make access easier"). Supersedes the "private standalone repo" entry above. | Owner decision. Consequence: everything committed, including research findings and the reference-wallet analysis (public on-chain data), is public; secrets must never be committed (unchanged). | Final |
| D-O-02 | 2026-11-30 | Budget scope confirmed by the owner ("the budget scope is okay") for the projected ≈ USD 19–29/month (web + worker + PostgreSQL) under the USD 35/month ceiling. | Answer to the open question whether the ceiling includes a share of the Railway subscription. | Final |
| D-O-03 | 2026-11-30 | Railway provisioning **approved** for project `tailedge` (web, worker, PostgreSQL). | Owner approval required by mandate §26/§34. | Final |
| D-S02-18 | 2026-11-30 | Backups are **logical** (`pg_dump` → Railway bucket, 14 days) with a **restore check on every run** into a scratch database, run by a Railway cron service. | Native volume backups can only be scheduled in the dashboard and restore by swapping the production volume; a logical dump is portable, can be restored into a scratch database automatically, and so proves restorability daily. Cost ≈ USD 0.1/month. | Final |
| D-S02-19 | 2026-11-30 | No usage limit set by the agent. | Railway usage limits are workspace-wide and would also affect WeatherEdge and other projects (a hard limit shuts all of them down). Owner sets a soft email alert. | Final |
