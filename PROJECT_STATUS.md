# Project status

**Updated:** 2026-11-28 · **Phase:** 0 complete; Phase 1 foundation implemented and tested; nothing deployed.
**Branch:** `claude/sprint-01-foundation` (not yet pushed; see Blockers). Full report: `docs/sprints/SPRINT_01_REPORT.md`.

## Implemented and tested
- npm workspace: `@tailedge/shared`, `@tailedge/core`, `@tailedge/providers` (strict TypeScript, Node 22).
- Polymarket adapters (Gamma keyset discovery, CLOB books, Data API v2) validated against live endpoints.
- Quant core: binary No maths incl. 50/50 settlement, Kelly, fees, order-book quality gates, exact-decimal VWAP.
- Confirmation-based book freshness; 50/50-clause flag; fractional resolution payouts.
- PostgreSQL migrations 0001–0002 with behavioural tests (idempotency, append-only provenance, SKIP LOCKED leases).
- Tests: 75 unit/integration tests passing; DB tests passing; live smoke test passing; `npm audit` 0 vulnerabilities.
- CI workflow written; **not yet run on GitHub**.

## Not implemented
`apps/web`, `apps/worker`, WebSocket adapter, persistence layer, filter profiles, category classification, forecasting,
paper trading, wallet module, backtesting, Dockerfiles, deployment.

## Research status
- Reference wallet **verified** (`0x3c8ac6a99d9c7a41860aec2ae7520c7aaa68b45a`); case study reproduced exactly; not evidence of skill.
- No historical order books exist; price history from markets ending 2023; trades only for markets closed from about Dec 2023.
- Tail risks found in real data: rules-driven 50/50 resolutions (13.3% of open Yes/No markets have the clause) and fractional payouts.
- CLOB book timestamp = last change (verified). WebSocket: initial subscription capped at 750 assets (measured).
- WebSocket soak results: WEBSOCKET_SOAK_PENDING

## Infrastructure
No TailEdge Railway resources. Spend: USD 0. Railway reachable via MCP; WeatherEdge inspected read-only (europe-west4,
app + Postgres 18). Railway prices verified from its docs; WeatherEdge measured at ≈ USD 15–19/month; TailEdge projected
at ≈ USD 19–29/month (estimate; `docs/DEPLOYMENT.md`).

## Blockers
1. **Push access:** the Claude GitHub App is not installed for this repository, so the session can read but not push.
2. **WeatherEdge / CryptoEdge repos** not readable by the session (reuse audit of their code still pending).
3. **Repository visibility:** GitHub reports this repo as public; the docs describe it as private. Owner decision.
4. Provisioning not requested yet: prices are verified and a usage projection exists (`docs/DEPLOYMENT.md`), but the apps do not exist yet. Open question for the owner: does the budget include a share of the Railway subscription?

## Next
Sprint 02 backlog with acceptance criteria: `docs/sprints/SPRINT_01_REPORT.md`.
