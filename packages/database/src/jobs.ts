import type { Queryable } from "./pool.ts";

/**
 * Durable job queue on the `jobs` table.
 * - enqueue is idempotent on `idempotency_key` (e.g. "discover:2026-11-28T22:05Z" for one 5-minute slot).
 * - claim uses FOR UPDATE SKIP LOCKED plus a lease (`locked_until`): two workers never hold the same job,
 *   and a job whose worker died is reclaimed once its lease expires.
 * - complete / fail only succeed for the current lease holder, so a worker whose lease expired and
 *   was taken over cannot overwrite the new holder's result.
 */

export interface Job {
  readonly id: string;
  readonly kind: string;
  readonly idempotencyKey: string;
  readonly payload: Record<string, unknown>;
  readonly attempts: number;
  readonly maxAttempts: number;
}

export async function enqueueJob(
  q: Queryable, kind: string, idempotencyKey: string, payload: Record<string, unknown> = {}, runAfter?: Date, maxAttempts = 5,
): Promise<{ id: string; created: boolean }> {
  const r = await q.query(
    `INSERT INTO jobs (kind, idempotency_key, payload, run_after, max_attempts)
     VALUES ($1,$2,$3,COALESCE($4, now()),$5)
     ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
    [kind, idempotencyKey, JSON.stringify(payload), runAfter ?? null, maxAttempts],
  );
  if (r.rowCount) return { id: String(r.rows[0].id), created: true };
  const e = await q.query(`SELECT id FROM jobs WHERE idempotency_key = $1`, [idempotencyKey]);
  return { id: String(e.rows[0].id), created: false };
}

/** Claim one runnable job of the given kinds: queued and due, or running with an expired lease. */
export async function claimJob(q: Queryable, workerId: string, kinds: readonly string[], leaseMs: number): Promise<Job | null> {
  const r = await q.query(
    `UPDATE jobs SET status = 'running', locked_by = $1, locked_until = now() + ($3 || ' milliseconds')::interval,
            attempts = attempts + 1, updated_at = now()
     WHERE id = (
       SELECT id FROM jobs
       WHERE kind = ANY($2)
         AND ((status = 'queued' AND run_after <= now()) OR (status = 'running' AND locked_until < now()))
       ORDER BY run_after, id
       FOR UPDATE SKIP LOCKED
       LIMIT 1)
     RETURNING id, kind, idempotency_key, payload, attempts, max_attempts`,
    [workerId, kinds, String(leaseMs)],
  );
  if (!r.rowCount) return null;
  const x = r.rows[0];
  return { id: String(x.id), kind: x.kind, idempotencyKey: x.idempotency_key, payload: x.payload, attempts: x.attempts, maxAttempts: x.max_attempts };
}

/** Extend the lease of a long-running job. Returns false if this worker no longer holds it. */
export async function extendLease(q: Queryable, jobId: string, workerId: string, leaseMs: number): Promise<boolean> {
  const r = await q.query(
    `UPDATE jobs SET locked_until = now() + ($3 || ' milliseconds')::interval, updated_at = now()
     WHERE id = $1 AND locked_by = $2 AND status = 'running'`,
    [jobId, workerId, String(leaseMs)],
  );
  return (r.rowCount ?? 0) === 1;
}

export async function completeJob(q: Queryable, jobId: string, workerId: string): Promise<boolean> {
  const r = await q.query(
    `UPDATE jobs SET status = 'succeeded', locked_by = NULL, locked_until = NULL, last_error = NULL, updated_at = now()
     WHERE id = $1 AND locked_by = $2 AND status = 'running'`,
    [jobId, workerId],
  );
  return (r.rowCount ?? 0) === 1;
}

/** Record a failure: re-queue with backoff, or mark dead after max_attempts. */
export async function failJob(q: Queryable, jobId: string, workerId: string, error: string, retryInMs: number): Promise<"requeued" | "dead" | "not_holder"> {
  const r = await q.query(
    `UPDATE jobs SET
       status = CASE WHEN attempts >= max_attempts THEN 'dead' ELSE 'queued' END,
       run_after = now() + ($4 || ' milliseconds')::interval,
       locked_by = NULL, locked_until = NULL, last_error = left($3, 2000), updated_at = now()
     WHERE id = $1 AND locked_by = $2 AND status = 'running'
     RETURNING status`,
    [jobId, workerId, error, String(retryInMs)],
  );
  if (!r.rowCount) return "not_holder";
  return r.rows[0].status === "dead" ? "dead" : "requeued";
}

/**
 * Graceful hand-back (e.g. on SIGTERM): re-queue immediately without consuming an attempt.
 * Only the current lease holder can release.
 */
export async function releaseJob(q: Queryable, jobId: string, workerId: string): Promise<boolean> {
  const r = await q.query(
    `UPDATE jobs SET status = 'queued', run_after = now(), attempts = GREATEST(attempts - 1, 0),
            locked_by = NULL, locked_until = NULL, updated_at = now()
     WHERE id = $1 AND locked_by = $2 AND status = 'running'`,
    [jobId, workerId],
  );
  return (r.rowCount ?? 0) === 1;
}

/** True when a job of this kind is queued or running (used to avoid piling up periodic jobs). */
export async function hasPendingJob(q: Queryable, kind: string): Promise<boolean> {
  const r = await q.query(`SELECT 1 FROM jobs WHERE kind = $1 AND status IN ('queued','running') LIMIT 1`, [kind]);
  return (r.rowCount ?? 0) > 0;
}

export async function heartbeat(q: Queryable, workerId: string, startedAt: Date, version: string | null, detail: Record<string, unknown> = {}): Promise<void> {
  await q.query(
    `INSERT INTO worker_heartbeats (worker_id, started_at, last_beat_at, version, detail) VALUES ($1,$2,now(),$3,$4)
     ON CONFLICT (worker_id) DO UPDATE SET last_beat_at = now(), version = EXCLUDED.version, detail = EXCLUDED.detail`,
    [workerId, startedAt, version, JSON.stringify(detail)],
  );
}

export async function recordHealth(q: Queryable, component: string, status: "ok" | "degraded" | "down" | "unknown", detail: Record<string, unknown> = {}): Promise<void> {
  await q.query(`INSERT INTO system_health (component, status, detail, observed_at) VALUES ($1,$2,$3,now())`, [component, status, JSON.stringify(detail)]);
}
