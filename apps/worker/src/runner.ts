import {
  claimJob, completeJob, enqueueJob, extendLease, failJob, hasPendingJob, heartbeat, recordHealth, releaseJob, type Job, type Pool,
} from "@tailedge/database";

/**
 * Lease-based job loop. Safe with any number of worker processes (restarts, accidental duplicates):
 * coordination lives entirely in PostgreSQL (`jobs` + SKIP LOCKED + leases).
 */
export type JobHandler = (job: Job, keepAlive: () => Promise<boolean>) => Promise<void>;

export interface PeriodicJob {
  readonly kind: string;
  readonly intervalMs: number;
}

export interface RunnerOptions {
  readonly pool: Pool;
  readonly workerId: string;
  readonly version: string | null;
  readonly handlers: Readonly<Record<string, JobHandler>>;
  readonly periodic: readonly PeriodicJob[];
  readonly leaseMs: number;
  readonly pollIntervalMs: number;
  readonly heartbeatIntervalMs: number;
  readonly now?: () => number;
  readonly log?: (event: string, detail?: Record<string, unknown>) => void;
}

export interface RunnerState {
  running: boolean;
  startedAt: Date;
  lastBeatAt: Date | null;
  lastLoopAt: Date | null;
  currentJob: { id: string; kind: string; since: Date } | null;
  lastError: string | null;
  completed: number;
  failed: number;
}

/** Slot key: one job per kind per interval window, so duplicated schedulers cannot double-enqueue. */
export function slotKey(kind: string, intervalMs: number, nowMs: number): string {
  const slot = Math.floor(nowMs / intervalMs) * intervalMs;
  return `${kind}:${new Date(slot).toISOString()}`;
}

/** Retry backoff for failed jobs: 30 s, 60 s, 120 s, ... capped at 15 min. */
export function retryDelayMs(attempts: number): number {
  return Math.min(15 * 60_000, 30_000 * 2 ** Math.max(0, attempts - 1));
}

export class JobRunner {
  readonly state: RunnerState;
  private stopRequested = false;
  private loopPromise: Promise<void> | null = null;
  private wake: (() => void) | null = null;
  private readonly now: () => number;
  private readonly log: (event: string, detail?: Record<string, unknown>) => void;

  private readonly o: RunnerOptions;

  // No parameter properties: Node's type stripping (used to run the worker) does not support them.
  constructor(o: RunnerOptions) {
    this.o = o;
    this.now = o.now ?? Date.now;
    this.log = o.log ?? ((e, d) => console.log(JSON.stringify({ t: new Date().toISOString(), worker: o.workerId, event: e, ...d })));
    this.state = { running: false, startedAt: new Date(this.now()), lastBeatAt: null, lastLoopAt: null, currentJob: null, lastError: null, completed: 0, failed: 0 };
  }

  start(): void {
    if (this.loopPromise) return;
    this.state.running = true;
    this.loopPromise = this.loop();
  }

  /** Stop claiming; give the current job `graceMs` to finish, then hand it back (lease released). */
  async stop(graceMs: number): Promise<void> {
    this.stopRequested = true;
    this.wake?.();
    const p = this.loopPromise;
    if (!p) return;
    await Promise.race([p, new Promise((r) => setTimeout(r, graceMs))]);
    this.state.running = false;
  }

  /** One scheduling + claiming + execution cycle. Exposed for tests. */
  async tick(): Promise<"ran" | "idle"> {
    this.state.lastLoopAt = new Date(this.now());
    await this.beatIfDue();
    for (const p of this.o.periodic) {
      if (!(await hasPendingJob(this.o.pool, p.kind))) {
        const key = slotKey(p.kind, p.intervalMs, this.now());
        const e = await enqueueJob(this.o.pool, p.kind, key);
        if (e.created) this.log("job_enqueued", { kind: p.kind, key });
      }
    }
    const job = await claimJob(this.o.pool, this.o.workerId, Object.keys(this.o.handlers), this.o.leaseMs);
    if (!job) return "idle";
    await this.execute(job);
    return "ran";
  }

  private async execute(job: Job): Promise<void> {
    const handler = this.o.handlers[job.kind]!;
    this.state.currentJob = { id: job.id, kind: job.kind, since: new Date(this.now()) };
    this.log("job_started", { id: job.id, kind: job.kind, attempt: job.attempts });
    const keepAlive = async () => {
      await this.beatIfDue();
      if (this.stopRequested) return false; // treat shutdown like a lost lease: stop at the next page
      return extendLease(this.o.pool, job.id, this.o.workerId, this.o.leaseMs);
    };
    try {
      await handler(job, keepAlive);
      const done = await completeJob(this.o.pool, job.id, this.o.workerId);
      this.state.completed++;
      this.log(done ? "job_completed" : "job_completed_after_lease_loss", { id: job.id, kind: job.kind });
    } catch (e) {
      const msg = (e as Error).message ?? String(e);
      this.state.lastError = msg;
      if (this.stopRequested) {
        const released = await releaseJob(this.o.pool, job.id, this.o.workerId);
        this.log("job_released_on_shutdown", { id: job.id, released });
      } else {
        const outcome = await failJob(this.o.pool, job.id, this.o.workerId, msg, retryDelayMs(job.attempts));
        this.state.failed++;
        this.log("job_failed", { id: job.id, kind: job.kind, outcome, error: msg.slice(0, 300) });
        await recordHealth(this.o.pool, `job:${job.kind}`, outcome === "dead" ? "down" : "degraded", { jobId: job.id, error: msg.slice(0, 300) }).catch(() => undefined);
      }
    } finally {
      this.state.currentJob = null;
    }
  }

  private async beatIfDue(): Promise<void> {
    const last = this.state.lastBeatAt?.getTime() ?? 0;
    if (this.now() - last < this.o.heartbeatIntervalMs) return;
    await heartbeat(this.o.pool, this.o.workerId, this.state.startedAt, this.o.version, {
      currentJob: this.state.currentJob, completed: this.state.completed, failed: this.state.failed,
    });
    this.state.lastBeatAt = new Date(this.now());
  }

  private async loop(): Promise<void> {
    while (!this.stopRequested) {
      let result: "ran" | "idle" = "idle";
      try {
        result = await this.tick();
      } catch (e) {
        // Database unavailable or similar: record, back off, keep the process alive (fail closed: no work happens).
        this.state.lastError = (e as Error).message;
        this.log("loop_error", { error: this.state.lastError });
      }
      if (this.stopRequested) break;
      if (result === "idle") await new Promise<void>((r) => { this.wake = r; setTimeout(r, this.o.pollIntervalMs); });
    }
    this.state.running = false;
  }
}
