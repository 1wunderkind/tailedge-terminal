# Changelog
## 2026-11-28
Phase 0 repository and documentation initialization; no runtime release.

## 2026-11-28 — Sprint 01 (branch `claude/sprint-01-foundation`, not released)
- Added TypeScript workspace: shared, core (research maths, fees, VWAP, book quality) and providers (Gamma, CLOB, Data API v2).
- Added PostgreSQL migrations 0001 and 0002 with behavioural tests; GitHub Actions CI.
- Added Phase 0 API validation, reference-wallet verification and historical-coverage research with real fixtures.
- Added research findings: book timestamp = last change; 750-asset WS cap on initial subscriptions; 50/50 and fractional settlements;
  80-minute WebSocket soak with REST reconciliation (`docs/research/WEBSOCKET_SOAK.md`).
- Added CLAUDE.md and the verbatim expanded mandate; reconciled the existing documentation.
