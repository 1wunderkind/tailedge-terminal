# Project status
Phase 0 live checks and the Phase 1 foundation are on `grok/sprint-01`. `main` was not modified. See `docs/GROK_SPRINT_01_REPORT.md`.

Done on that branch: read-only Polymarket fixtures, binary discovery, No-token alignment, CLOB book normalization, VWAP, contract math, Kelly, strict source timestamps, Vitest, the Phase 1 SQL migration, CI, and undeployed Dockerfiles. The reference wallet momom is verified at `0x3c8ac6a99d9c7a41860aec2ae7520c7aaa68b45a`.

Owner decisions on 2026-11-30: the repository stays public, and the infrastructure ceiling of $35 per month is the approved maximum. No Railway resources have been created. This environment has no Railway CLI or credentials.

Sprint 02 ingestion is on `grok/sprint-02-ingestion`. See `docs/GROK_SPRINT_02_REPORT.md`. Migrations were applied in the PGlite test. Fee disagreements stay uncertain. The momom activity walk did not reproduce the published 6,557 rewards. `/scanner` is an empty state.

Railway project `tailedge-grok` (`df27a4d8-640b-4c27-865f-8b891f426af9`) is running Postgres, worker, and web. Two discovery passes with a two-page cap stored 200 markets and 400 outcome tokens. The second pass did not add rows. 196 markets have an uncertain fee and 4 have a known fee. The worker keeps a market socket for those No tokens and the scanner shows the best ask from the latest stored book. Public health: https://web-production-eb443c7f.up.railway.app/api/health. Claude's project `tailedge` was not changed.

Not done: services on `tailedge-grok`, a hosted database for this implementation, a running discovery loop, live socket reconnect, and forecasts. The TailEdge cap remains $35 per month.
