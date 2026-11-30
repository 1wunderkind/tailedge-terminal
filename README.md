# TailEdge Terminal

Quantitative prediction market research platform. Read-only market ingestion and paper trading only:
**no real-money trading capability exists or is planned.** Research question: are highly publicised,
low-probability events systematically overpriced on Polymarket after costs and correlated losses?

Status: Phase 1 complete on `claude/sprint-02-ingestion` (worker, database, WebSocket adapter); Phase 2 scanner started; nothing deployed. See `PROJECT_STATUS.md`.

## Layout
```
packages/shared     reason codes, Result type, strict source-timestamp parsing, freshness
packages/core       pure quant core: binary No maths, Kelly, fees, order-book quality, VWAP walking
packages/providers  Polymarket adapters: HTTP client (retry/backoff), Gamma, CLOB REST + WebSocket, Data API v2
packages/database   PostgreSQL pool, migration runner, idempotent repositories, job leases, current books
apps/worker         ingestion worker: leased discovery + candidate book jobs, heartbeat, /health
apps/web            Next.js terminal: Command Center, Market Scanner, market detail, Data Quality (Basic auth)
db/migrations       PostgreSQL schema (0001-0005) + db/tests behavioural SQL checks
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

Run locally (needs PostgreSQL; `SCANNER_MODE=demo` serves the captured fixture with no network access):
```bash
DATABASE_URL=postgresql://... SCANNER_MODE=demo npm run start -w @tailedge/worker
```
```bash
DATABASE_URL=postgresql://... WEB_AUTH_USER=you WEB_AUTH_PASSWORD_SHA256=$(printf %s 'your password' | sha256sum | cut -d' ' -f1) npm run build -w @tailedge/web
```
The second command builds the web app; start it with `npm run start -w @tailedge/web` and the same environment.

Agent instructions: `AGENTS.md` (all agents) and `CLAUDE.md` (Claude Code).
