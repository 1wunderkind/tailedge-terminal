# Decisions
2026-11-28: private standalone repo; separate Railway project; TypeScript/npm workspace; Next.js API/UI and independent worker; PostgreSQL SQL migrations; no Redis initially; research/paper only; $35 monthly infrastructure ceiling; no paid provisioning yet. Architecture and retention are provisional pending tests and measured costs.

2026-11-30 observations, not yet accepted as baseline changes:

- GitHub reported `1wunderkind/tailedge-terminal` as public. The 2026-11-28 decision says private. Visibility was not changed.
- Data API v1 is retired. New wallet and history calls should use Data API v2.
- A missing source timestamp is a hard rejection. WeatherEdge's CLOB adapter still falls back to `Date.now()`; TailEdge does not copy that behavior.
- When Gamma `feeSchedule.rate` and CLOB `base_fee` disagree, the fee stays unknown.
- Tailwind and Playwright wait for the Phase 2 terminal. Sprint 01 ships a dark health shell and Vitest.
