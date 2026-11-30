# Decisions
2026-11-28: private standalone repo; separate Railway project; TypeScript/npm workspace; Next.js API/UI and independent worker; PostgreSQL SQL migrations; no Redis initially; research/paper only; $35 monthly infrastructure ceiling; no paid provisioning yet. Architecture and retention are provisional pending tests and measured costs.

2026-11-30, owner: the repository stays public. The infrastructure ceiling of $35 per month is the approved maximum. Paid AI and premium data remain a separate approval. No Railway resources were created with this decision.

2026-11-30: created empty Railway project `tailedge-grok` (`df27a4d8-640b-4c27-865f-8b891f426af9`) for the Grok implementation. Claude's project `tailedge` was left as deployed. No services were added, and no workspace-wide usage limit was set.

2026-11-30, owner: pause CryptoEdge and Augen Scanner without deleting them. Running deployments were stopped and the two Augen cron schedules were cleared. Projects, services, and database volumes remain. Reactivation steps are in `docs/RAILWAY_PAUSED_PROJECTS.md`.

2026-11-30, owner: start the services for `tailedge-grok`. Postgres, worker, and web were created in `europe-west4` from `grok/sprint-02-ingestion`. Research mode only. Claude's `tailedge` project was not changed.

2026-11-30 observations from Sprint 01:
- Data API v1 is retired. New wallet and history calls should use Data API v2.
- A missing source timestamp is a hard rejection. WeatherEdge's CLOB adapter still falls back to `Date.now()`; TailEdge does not copy that behavior.
- When Gamma `feeSchedule.rate` and CLOB `base_fee` disagree, the fee stays unknown.
- Tailwind and Playwright wait for the Phase 2 terminal. Sprint 01 ships a dark health shell and Vitest.
