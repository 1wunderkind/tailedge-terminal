# Deployment plan
Private repo 1wunderkind/tailedge-terminal, main. Proposed Railway project tailedge, isolated web/worker/Postgres, European region if available. Docker builds, CI tests, health endpoints, secrets via environment, migration lock, backups and rollback. No paid resources authorized yet. Verify current pricing and obtain separate provisioning approval. Never touch WeatherEdge.

> **Repository visibility discrepancy (2026-11-28):** GitHub currently reports `1wunderkind/tailedge-terminal` as
> **public**, while this plan and the decision log describe it as private. Visibility has not been changed;
> it is the owner's decision (mandate §34). Until it is resolved, treat everything committed here as public.

---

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
- One multi-stage Dockerfile per app (Node 22 slim, `npm ci --omit=dev`, non-root user), written with `apps/*`.
- **Migrations run as a release step** before the new worker starts, one transaction per file, recorded in
  `schema_migrations`. Destructive migrations need approval.
- Worker: graceful SIGTERM shutdown (stop claiming, finish or release leases, write a final heartbeat).
- Restart policy: on-failure with backoff. A single worker replica; correctness never depends on that.
- WebSocket ingestion: initial subscription ≤ 750 assets, the rest via dynamic subscribes, a snapshot verified per asset,
  automatic reconnect (see `docs/research/WEBSOCKET_SOAK.md`).

## Environment variables (names only; values live in Railway, never in git)
From `.env.example`: `DATABASE_URL`, `SCANNER_MODE` (`demo` | `live`), `GAMMA_BASE_URL`, `CLOB_BASE_URL`,
`DATA_API_BASE_URL`, `AI_ENABLED=false`. To add with the apps: `NODE_ENV`, an auth secret, an allowed-users list,
log level and the discovery interval (default 300 s). No Polymarket credentials are required: every endpoint used is public and read-only.

## Backups and rollback
- Daily `pg_dump` to an object store (provider chosen after the cost check); weekly restore test into a scratch DB.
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
