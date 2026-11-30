# Project status
Phase 0 live checks and the Phase 1 foundation are on `grok/sprint-01`. `main` was not modified. See `docs/GROK_SPRINT_01_REPORT.md`.

Done on that branch: read-only Polymarket fixtures, binary discovery, No-token alignment, CLOB book normalization, VWAP, contract math, Kelly, strict source timestamps, Vitest, the Phase 1 SQL migration, CI, and undeployed Dockerfiles. The reference wallet momom is verified at `0x3c8ac6a99d9c7a41860aec2ae7520c7aaa68b45a`.

Owner decisions on 2026-11-30: the repository stays public, and the infrastructure ceiling of $35 per month is the approved maximum. No Railway resources have been created. This environment has no Railway CLI or credentials.

Sprint 02 ingestion is on `grok/sprint-02-ingestion`. See `docs/GROK_SPRINT_02_REPORT.md`. Migrations were applied in the PGlite test. Fee disagreements stay uncertain. The momom activity walk did not reproduce the published 6,557 rewards. `/scanner` is an empty state.

Not done: a hosted database, a running discovery loop, live socket reconnect, forecasts, and Railway. The cap remains $35 per month and no resources have been created.
