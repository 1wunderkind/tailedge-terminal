# Changelog
## 2026-11-30 — Production (Railway project `tailedge`)
- Deployed worker, web and PostgreSQL 18 on Railway (europe-west4); first live cycle stored 24,454 markets.
- Added `ops/backup`: daily `pg_dump` to a Railway bucket with 14-day retention and an automated restore check (first run passed).
- Fixed Dockerfiles for Railway's builder (optional CA build arg instead of a BuildKit secret mount).

## 2026-11-28
Phase 0 repository and documentation initialization; no runtime release.

## 2026-11-28 — Sprint 02 (branch `claude/sprint-02-ingestion`, not released)
- Added `@tailedge/database`: migration runner (advisory lock, checksums, out-of-order refusal), change-driven idempotent
  repositories, job leases, current books with hourly archiving. Migrations 0003–0005 (additive).
- Added `apps/worker`: leased full-universe discovery and candidate book refresh, heartbeats, `/health`, graceful shutdown,
  demo/live data-mode guard.
- Added the CLOB market WebSocket adapter (`MarketStream`) with 750-asset initial sharding, liveness, reconnects and REST reconciliation.
- Added the deterministic research filter `default@1` and the Phase 2 web terminal (`apps/web`): Command Center,
  Market Scanner, market detail, Data Quality; private access via HTTP Basic auth failing closed.
- CI now tests PostgreSQL 16 and 18.

## 2026-11-28 — Sprint 01 (branch `claude/sprint-01-foundation`, not released)
- Added TypeScript workspace: shared, core (research maths, fees, VWAP, book quality) and providers (Gamma, CLOB, Data API v2).
- Added PostgreSQL migrations 0001 and 0002 with behavioural tests; GitHub Actions CI.
- Added Phase 0 API validation, reference-wallet verification and historical-coverage research with real fixtures.
- Added research findings: book timestamp = last change; 750-asset WS cap on initial subscriptions; 50/50 and fractional settlements;
  80-minute WebSocket soak with REST reconciliation (`docs/research/WEBSOCKET_SOAK.md`).
- Added CLAUDE.md and the verbatim expanded mandate; reconciled the existing documentation.
