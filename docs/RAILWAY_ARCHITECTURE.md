# Railway architecture (prepared, not provisioned)

Status: no Railway CLI, token, or project access was available in the Sprint 01 execution environment. Nothing was created in Railway. This document is the deployment design for a later approval. It does not authorize spend.

The infrastructure ceiling remains USD 35 per month. The provisional split is web USD 10, worker USD 15, and PostgreSQL USD 10. Those are planning figures, not Railway prices and not a billing cap.

## Services

One new Railway project named `tailedge`, separate from WeatherEdge and CryptoEdge. Prefer an EU region when the account can select one.

| Service | Image | Process | Health |
|---|---|---|---|
| web | `Dockerfile.web` | Next.js standalone server | `GET /api/health` |
| worker | `Dockerfile.worker` | Node health server, research mode | `GET /health` |
| PostgreSQL | Railway Postgres plugin | Private network only | Railway service health |

The worker and web services do not receive trading keys. `EXECUTION_MODE` stays `research`. `AI_ENABLED` stays `false`.

## Runtime

- Build: `npm ci`, then `npm run build` for web and `npm run build:packages` for the worker.
- Start web: `node apps/web/server.js` inside the standalone image.
- Start worker: `node apps/worker/dist/index.js`.
- Migrations: apply `db/migrations` in filename order with a migration lock before the worker accepts work. Sprint 01 does not ship a live runner because PostgreSQL was not installed in the execution environment.
- One worker lease: `jobs.locked_by` and `jobs.locked_until`. A second instance must not claim an unexpired lease.
- Restart: idempotency keys on snapshots and ledger writes. The in-memory ledger primitive rejects a repeated key; the database unique constraints do the same once persistence exists.
- Internal connectivity: web reads PostgreSQL. The worker writes it. Public ingress is the web service only.
- Logs: structured JSON to stdout. No secrets in log fields.
- Backups: daily logical backup of PostgreSQL, retain until the owner sets a policy. Restore is a new database plus a migration check, then a traffic switch. Roll back a bad release by redeploying the previous image; do not edit applied migration history in place.
- Resource watch: stop ingestion before the monthly estimate approaches USD 35. No autoscale in the pilot.

## Not done

Images were not built or pushed. No service, database, domain, or variable was created. Deployment waits for an explicit approval after one implementation is chosen.
