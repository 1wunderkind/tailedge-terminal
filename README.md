# TailEdge Terminal

Quantitative prediction market research platform. Read-only market ingestion and paper trading only:
**no real-money trading capability exists or is planned.** Research question: are highly publicised,
low-probability events systematically overpriced on Polymarket after costs and correlated losses?

Status: Phase 0 complete, Phase 1 foundation implemented and tested, nothing deployed. See `PROJECT_STATUS.md`.

## Layout
```
packages/shared     reason codes, Result type, strict source-timestamp parsing, freshness
packages/core       pure quant core: binary No maths, Kelly, fees, order-book quality, VWAP walking
packages/providers  Polymarket adapters: HTTP client (retry/backoff), Gamma, CLOB REST, Data API v2
db/migrations       PostgreSQL schema (0001, 0002) + db/tests behavioural SQL checks
tests/              unit and integration tests; tests/fixtures/polymarket = real API responses (2026-11-28)
scripts/            smoke-live.ts (opt-in live check), test-db.sh, research/ experiments
docs/               specification, mandate, API validation, research findings, decisions, deployment
```

## Commands
```bash
npm ci
npm run typecheck
npm test                                    # unit + fixture integration tests, no network
npm run test:db                             # needs PostgreSQL binaries, or PG_TEST_URL pointing at an EMPTY database
NODE_USE_ENV_PROXY=1 npm run smoke:live     # live, read-only, opt-in
```

Agent instructions: `AGENTS.md` (all agents) and `CLAUDE.md` (Claude Code).
