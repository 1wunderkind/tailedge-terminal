import { GammaClient, GammaMarketSchema, newSummary, normalizeBinaryMarket, feeTypeCategory } from "@tailedge/providers";
import { recordRejection, upsertMarket, withTransaction, type Pool } from "@tailedge/database";

/**
 * Full-universe market discovery (one job run).
 * Pages every open market via Gamma keyset pagination. For each market:
 *  - category in the exclusion list -> counted as out of scope, not persisted;
 *  - fails normalisation            -> persisted as a rejection with reason codes;
 *  - otherwise                      -> change-driven upsert.
 * Each page is one transaction, so a crash loses at most the current page, and re-running is idempotent.
 * The lease is extended after every page; if it was lost, the run aborts without completing the job.
 */
export class LeaseLostError extends Error {}

export interface DiscoveryOptions {
  readonly pool: Pool;
  readonly gamma: GammaClient;
  readonly excludeCategories: readonly string[];
  readonly maxPages: number;
  readonly jobId: string | null;
  /** Called after every page; return false if the lease was lost. */
  readonly keepAlive: () => Promise<boolean>;
}

export interface DiscoveryResult {
  readonly runId: string;
  readonly complete: boolean;
  readonly pages: number;
  readonly seen: number;
  readonly inserted: number;
  readonly changed: number;
  readonly refreshed: number;
  readonly unchanged: number;
  readonly rejected: number;
  readonly outOfScope: number;
  readonly byCategory: Record<string, number>;
  readonly rejectCodes: Record<string, number>;
}

export async function runDiscovery(o: DiscoveryOptions): Promise<DiscoveryResult> {
  const startedAt = new Date();
  const run = await o.pool.query(`INSERT INTO discovery_runs (job_id, started_at) VALUES ($1, $2) RETURNING id`, [o.jobId, startedAt]);
  const runId = String(run.rows[0].id);
  const t = { pages: 0, seen: 0, inserted: 0, changed: 0, refreshed: 0, unchanged: 0, rejected: 0, outOfScope: 0 };
  const byCategory: Record<string, number> = {};
  const rejectCodes: Record<string, number> = {};
  const summary = newSummary();
  const exclude = new Set(o.excludeCategories);

  try {
    for await (const page of o.gamma.listMarkets({ closed: false, limit: 100, maxPages: o.maxPages }, summary)) {
      const observedAt = new Date(page.receivedAtMs);
      await withTransaction(o.pool, async (c) => {
        for (const bad of page.invalid) {
          const id = String((bad.raw as { id?: unknown })?.id ?? "unknown");
          await recordRejection(c, id, [bad.issue], bad.raw, observedAt);
          t.rejected++;
          rejectCodes[bad.issue.code] = (rejectCodes[bad.issue.code] ?? 0) + 1;
        }
        for (const raw of page.markets) {
          t.seen++;
          const cat = feeTypeCategory(raw.feeType ?? null);
          byCategory[cat] = (byCategory[cat] ?? 0) + 1;
          if (exclude.has(cat)) {
            t.outOfScope++;
            continue;
          }
          const n = normalizeBinaryMarket(GammaMarketSchema.parse(raw));
          if (!n.ok) {
            await recordRejection(c, raw.id, n.error, raw, observedAt);
            t.rejected++;
            for (const e of n.error) rejectCodes[e.code] = (rejectCodes[e.code] ?? 0) + 1;
            continue;
          }
          const u = await upsertMarket(c, n.value, raw, observedAt);
          if (!u.ok) {
            await recordRejection(c, raw.id, [u.issue], raw, observedAt);
            t.rejected++;
            rejectCodes[u.issue.code] = (rejectCodes[u.issue.code] ?? 0) + 1;
            continue;
          }
          t[u.action]++;
        }
      });
      t.pages++;
      if (!(await o.keepAlive())) throw new LeaseLostError("Discovery lease lost; aborting without completing");
    }
  } finally {
    await o.pool.query(
      `UPDATE discovery_runs SET finished_at = now(), complete = $2, pages = $3, seen = $4, persisted_new = $5,
         persisted_changed = $6, unchanged = $7, rejected = $8, out_of_scope = $9, by_category = $10, reject_codes = $11, issues = $12
       WHERE id = $1`,
      [runId, summary.complete, t.pages, t.seen, t.inserted, t.changed, t.unchanged + t.refreshed, t.rejected, t.outOfScope,
        JSON.stringify(byCategory), JSON.stringify(rejectCodes), JSON.stringify(summary.issues)],
    ).catch(() => undefined);
  }
  return { runId, complete: summary.complete, ...t, byCategory, rejectCodes };
}
