# Deployment plan
Repo 1wunderkind/tailedge-terminal, branch main. Proposed Railway project tailedge, isolated web/worker/Postgres, European region if available. Docker builds, CI tests, health endpoints, secrets via environment, migration lock, backups and rollback. No paid resources authorized yet. Verify current pricing and obtain separate provisioning approval. Never touch WeatherEdge.

> **Repository visibility:** public since 2026-11-30 (owner decision D-O-01). The original plan above said private.

---

## Provisioned (2026-11-30, owner approval D-O-03)
Railway project **`tailedge`** (`d0ed2249-55c0-41bf-827c-29dabe22c684`), private, workspace "1wunderkind's Projects",
environment `production`, region **europe-west4**. PR deploys off.

| Service | Source | Config | Status |
|---|---|---|---|
| `Postgres` | template `postgres` (`ghcr.io/railwayapp-templates/postgres-ssl:18`), Railway-generated password | volume `postgres-volume` (50 GB cap; billed on used storage only) | deployed |
| `worker` | GitHub `1wunderkind/tailedge-terminal`, branch `main`, `apps/worker/Dockerfile` | `SCANNER_MODE=live`, `DATABASE_URL=${{Postgres.DATABASE_URL}}`, health `/health` on 8081, restart on failure (10), limits 1 vCPU / 1 GB, draining 30 s, watch: `apps/worker/**`, `packages/**`, `db/migrations/**`, lockfile | deployed; migrations 0001–0005 applied on first start |
| `web` | same repo/branch, `apps/web/Dockerfile` | `DATABASE_URL` reference, `WEB_AUTH_USER=owner`, **no password hash** (owner sets it), health `/api/health`, limits 1 vCPU / 1 GB, watch: `apps/web/**`, `packages/**`, lockfile; public domain `web-production-22170ac0.up.railway.app` | deployed; serves 503 (fail closed) until the hash is set |

- **Owner action:** set `WEB_AUTH_PASSWORD_SHA256` on the `web` service (Railway dashboard → web → Variables) to the hex SHA-256
  of a password of your choice, e.g. `printf %s 'your password' | sha256sum`. No password was chosen or seen by the agent.
- **Branch:** since 2026-11-30 15:05 UTC all services (`worker`, `web`, `backup`) deploy from **`main`** (after PRs #1 and #2 were
  merged). The switch caused no restart: `main` was identical to the deployed branch, so watch patterns skipped the rebuilds.
- **First deploy failed** because Railway's builder rejects BuildKit secret mounts (fixed in `f9907aa`, build arg instead).
- **First production cycle (2026-11-30 12:37–12:41 UTC):** migrations 0001–0005 applied; discovery complete in 3 min 44 s
  (1,238 pages, 123,740 markets seen, 24,454 stored, 4,002 rejected, 95,284 sports out of scope); book refresh 2,203 candidate
  No books in 8.4 s, 0 quality failures. Web `/api/health` 200; all other routes 503 until the password hash is set.
- **First-hour usage (first ~10 min of load, not representative):** worker 0.12 GB RAM max, CPU avg 0.03 (max 0.39) vCPU;
  web 0.08 GB max; Postgres 0.78 GB RAM, 1.41 GB disk, CPU avg 0.01. Sustained at these levels: RAM 0.98 GB ≈ USD 9.8,
  CPU ≈ 0.05 vCPU ≈ USD 1, disk ≈ USD 0.2 → **≈ USD 11/month**, below the 19–29 projection. Re-measure after a week.
- Backups: daily logical dump with automated restore check (§ Backups and rollback).
- **Usage alert (owner action):** Railway usage limits are **workspace-wide** (they cover WeatherEdge and the other projects), and
  the project has no observability dashboard to attach a monitor to, so the agent set none. Set a *custom email alert* (soft
  limit, no shutdown) on the workspace usage page at your usual monthly spend + USD 35. Do **not** set a hard limit for TailEdge's
  sake: it would take every project in the workspace offline.
- Cost re-measurement over 7 days is scheduled for 2026-12-07.

## Status (2026-11-28)
- **No TailEdge Railway resources exist.** `list-projects` shows 11 projects in workspace "1wunderkind's Projects"; none is named `tailedge`.
- Railway access is available through the Railway MCP integration (authenticated as `1wunderkind`). It was **not**
  available at the start of Sprint 01 and appeared later in the same session.
- **WeatherEdge Railway project inspected read-only** (`describe-environment` only; no variable values read, nothing changed):
  - environment `production`; region **europe-west4** (Netherlands);
  - service `weatheredge` built from GitHub `1wunderkind/weatheredge@main`, 1 replica, no cron; last successful deploy 2026-07-25;
  - service `Postgres` from image `ghcr.io/railwayapp-templates/postgres-ssl:18`, 1 replica, volume `postgres-volume`
    (20,000 MB) at `/var/lib/postgresql/data`; last successful deploy 2026-08-30;
  - no buckets, no shared variables. WeatherEdge runs ingestion inside its single app service; TailEdge separates web and worker.
- Railway prices were **not** verified yet, so the cost figures below remain estimates.

## Proposed topology — Railway project `tailedge` (europe-west4, matching WeatherEdge)
| Service | Source | Start | Health |
|---|---|---|---|
| `web` | `apps/web` (Next.js, Phase 2) | `npm run start -w apps/web` | `GET /api/health`: DB reachable, latest worker heartbeat age, schema version |
| `worker` | `apps/worker` (Phase 1) | `node apps/worker/dist/main.js` | heartbeat row in `worker_heartbeats`; `/health` on an internal port |
| `postgres` | Railway PostgreSQL (template image; WeatherEdge uses `postgres-ssl:18`) | managed | `pg_isready` |

Migrations are tested on PostgreSQL 16 locally. CI must also run them on 18 before provisioning to match Railway's template.
No Redis, queue or extra paid service. Job coordination uses the `jobs` table (lease + `FOR UPDATE SKIP LOCKED`),
which is tested in `scripts/test-db.sh`. This makes restarts and accidental double workers safe.

## Build and release
- Dockerfiles (built and smoke-tested locally 2026-11-29, Docker 29.9):
  - `apps/worker/Dockerfile`: Node 22 bookworm-slim, production dependencies only (21 packages), runs TypeScript via
    Node type stripping, non-root `node` user, `HEALTHCHECK` on `/health`. Image 338 MB. `docker stop` → graceful exit 0.
  - `apps/web/Dockerfile`: Next.js standalone output traced from the monorepo root, non-root, `HEALTHCHECK` on `/api/health`.
    Image 421 MB (to trim). The Next standalone server ends with code 143 on SIGTERM (no graceful handler); harmless for a
    stateless reader, noted for review.
  - Both accept an optional build arg `EXTRA_CA_PEM_B64` (base64 CA bundle, a public certificate) for builds behind a
    TLS-intercepting proxy. Empty by default. (A BuildKit secret mount was tried first; Railway's builder rejects secret mounts.)
  - Build from the repository root: `docker build -f apps/worker/Dockerfile .` and `docker build -f apps/web/Dockerfile .`.
- **Migrations run when the worker starts** (`RUN_MIGRATIONS=true`), under an advisory lock, one transaction per file, with
  checksums recorded in `schema_migrations` (D-S02-08). Destructive migrations need approval.
- Worker: graceful SIGTERM shutdown (stop claiming, hand the running job back without consuming an attempt).
- Restart policy: on-failure with backoff. A single worker replica; correctness never depends on that.
- WebSocket ingestion: initial subscription ≤ 750 assets, the rest via dynamic subscribes, a snapshot verified per asset,
  automatic reconnect (see `docs/research/WEBSOCKET_SOAK.md`).

## Environment variables (names only; values live in Railway, never in git)
Worker (`apps/worker/src/config.ts`, validated at start; errors name fields, never values): `DATABASE_URL` (required),
`SCANNER_MODE` (`demo` | `live`, default demo), `GAMMA_BASE_URL`, `DISCOVERY_INTERVAL_S` (300), `DISCOVERY_EXCLUDE_CATEGORIES`
(`sports`), `DISCOVERY_MAX_PAGES`, `BOOKS_INTERVAL_S` (300), `BOOKS_MAX_CANDIDATES` (3000), `BOOKS_ARCHIVE_INTERVAL_S` (3600),
`WORKER_ID`, `HEALTH_PORT` (8081), `JOB_LEASE_MS`, `HEARTBEAT_INTERVAL_MS`, `POLL_INTERVAL_MS`, `SHUTDOWN_GRACE_MS`, `RUN_MIGRATIONS` (true).
Web: `DATABASE_URL`, `WEB_AUTH_USER`, `WEB_AUTH_PASSWORD_SHA256` (hex SHA-256 of the password; without both the app serves 503),
`WEB_BOOK_MAX_AGE_S` (900), `PORT`. No Polymarket credentials are required: every endpoint used is public and read-only.
(`CLOB_BASE_URL`, `DATA_API_BASE_URL` and `AI_ENABLED` in `.env.example` are not read yet.)

## Backups and rollback
**In place since 2026-11-30 (D-S02-18).**
- **Logical backup:** Railway cron service `backup` (`3c2585fa-5432-4e8c-912b-c3ebbb6969cb`, `ops/backup/`), daily at
  **03:17 UTC**, restart policy never, watch `ops/backup/**`. It runs `pg_dump` (custom format), uploads the dump plus a
  `.sha256` sidecar to the Railway bucket **`backups`** (`249a80b9-31ce-4150-8b9d-80fea2e59b7d`, region ams) under
  `tailedge/daily/`, and keeps **14 days** (pruned by the job; Railway buckets have no lifecycle rules).
- **Restore check on every run:** the job downloads the object back from the bucket, verifies the checksum, restores it into
  the scratch database `tailedge_restore_check` on the same server, compares `schema_migrations` and per-table row counts
  (restored ≥ 98% of the live count taken after the dump), and drops the scratch database. Any failure makes the run fail.
- **First production run (2026-11-30 13:59 UTC):** dump 31.6 MB in 4 s, upload 2 s, restore check passed in 11 s
  (22 tables, 369,938 rows, schema `0005_current_books`).
- Variables are Railway references only (`${{Postgres.DATABASE_URL}}`, `${{backups.BUCKET}}`, `ENDPOINT`, `ACCESS_KEY_ID`,
  `SECRET_ACCESS_KEY`, `REGION`); no value was read or written by the agent.
- **Manual restore:** download a dump from the bucket (Railway dashboard → `backups` → Files), then
  `pg_restore --no-owner --no-privileges --dbname=<target> tailedge-<stamp>.dump`. Restore into a new database first;
  replacing production needs the owner's approval.
- **Optional (owner, dashboard only):** Railway native volume backups (Postgres → Backups → Daily, kept 6 days) as a second,
  block-level copy. Not configurable through the tools available to the agent.
- **Cost:** bucket $0.015/GB-month (14 × ~32 MB ≈ 0.45 GB ≈ USD 0.01); upload egress ≈ 1 GB/month ≈ USD 0.05; the job runs
  about 30 s per day.
- Rollback = redeploy the previous image; migrations are additive, so the previous code stays compatible.

## Cost
### Railway prices (from docs.railway.com/pricing/plans, read 2026-11-28)
Usage-based: **RAM $10 / GB-month, CPU $20 / vCPU-month, volume storage $0.15 / GB-month, egress $0.05 / GB; builds free.**
Plus a per-account subscription that is credited against usage: Free $0 (incl. $1), Hobby $5 (incl. $5), Pro $20 (incl. $20).
Hobby caps volume storage at 5 GB per service; WeatherEdge's Postgres volume is 20 GB, so the account is **probably on Pro**
(inferred, not verified). The subscription is shared across all 11 projects in the workspace, so TailEdge's *marginal* cost is
its usage alone. Whether the budget ceiling includes a share of the subscription is an owner decision.

### Reference: WeatherEdge actual usage (Railway metrics, 7-day averages to 2026-11-28, read-only)
| Service | CPU (avg / max) | RAM (avg / max) | Disk | ≈ USD / month |
|---|---|---|---|---|
| weatheredge app | 0.074 / 0.130 vCPU | 0.63 / 0.70 GB | — | 1.48 + 6.34 = **7.8** + egress |
| Postgres | 0.008 / 0.010 vCPU | 0.67 / 2.02 GB | 5.0 GB | 0.16 + 6.70 + 0.75 = **7.6** |

App egress: the metric reports an average of 0.11 GB per hourly sample. If that is per hour, it means ~78 GB/month (~USD 4);
the unit is not confirmed. **WeatherEdge total ≈ USD 15–19/month.** RAM dominates; CPU is negligible.

### TailEdge projection (ESTIMATE, to be replaced by measurement)
| Service | Assumption | ≈ USD / month |
|---|---|---|
| worker | like the WeatherEdge app: ~0.6–0.8 GB RAM, ~0.1 vCPU (WS parsing of a few thousand assets) | 8–10 |
| web | Next.js server, mostly idle: ~0.3–0.5 GB RAM | 3–5 |
| Postgres | ~0.7 GB RAM; 10–30 GB storage (top-N book archive for candidates, 90-day detail retention) | 8–12 |
| egress | dashboard traffic only (ingress is not billed) | 0–2 |
| **Total** | | **≈ 19–29** |

This fits the USD 35 ceiling, with a thin margin if memory grows (Postgres peaked at 2 GB on WeatherEdge, ≈ USD 20/month
if sustained). Controls before provisioning: memory limits per service, a book-archiving size budget, Railway usage alerts
below USD 35, and a weekly cost check against these numbers.
The book-archive driver remains: ~2,500 candidate books × ~20 levels every 5 min ≈ 14 M level rows per day must not be
stored in full; archive top-N levels for candidates only.
