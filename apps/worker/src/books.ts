import { DEFAULT_PROFILE, type FilterProfile } from "@tailedge/core";
import { selectBookCandidates, upsertCurrentBook, withTransaction, type Pool } from "@tailedge/database";
import { CLOB_BOOKS_BATCH_MAX, type ClobClient } from "@tailedge/providers";
import { hasBlockingIssue } from "@tailedge/shared";
import { LeaseLostError } from "./discovery.ts";

/**
 * Candidate book refresh (one job run): fetch REST books for the No tokens of markets that pass the
 * structural pre-filter, overwrite current_books (confirmation time = receipt) and archive at most hourly.
 * The profile itself is evaluated later on these real books (scanner); this job only decides which books
 * are worth fetching, with a price margin so no candidate is missed because of a stale indicative quote.
 */
export interface BookRefreshOptions {
  readonly pool: Pool;
  readonly clob: ClobClient;
  readonly profile?: FilterProfile;
  readonly maxCandidates: number;
  readonly archiveIntervalMs?: number;
  readonly keepAlive: () => Promise<boolean>;
  readonly now?: () => number;
}

export interface BookRefreshResult {
  readonly candidates: number;
  readonly fetched: number;
  readonly notFound: number;
  readonly blocking: number;
  readonly changed: number;
  readonly archived: number;
  readonly unknownToken: number;
}

export async function runBookRefresh(o: BookRefreshOptions): Promise<BookRefreshResult> {
  const p = o.profile ?? DEFAULT_PROFILE;
  const now = o.now ?? Date.now;
  const candidates = await selectBookCandidates(o.pool, {
    minNoPrice: Math.max(0, p.minNoPrice - 0.05),
    maxNoPrice: Math.min(0.999, p.maxNoPrice + 0.009),
    minDaysRemaining: p.minDaysRemaining,
    maxDaysRemaining: p.maxDaysRemaining,
    minVolumeUsdc: p.minVolumeUsdc,
    excludedCategories: p.excludedCategories,
    limit: o.maxCandidates,
  }, new Date(now()));

  const t = { fetched: 0, notFound: 0, blocking: 0, changed: 0, archived: 0, unknownToken: 0 };
  const byAsset = new Map(candidates.map((c) => [c.assetId, c]));
  for (let i = 0; i < candidates.length; i += CLOB_BOOKS_BATCH_MAX) {
    const chunk = candidates.slice(i, i + CLOB_BOOKS_BATCH_MAX);
    const books = await o.clob.getBooks(chunk.map((c) => c.assetId));
    await withTransaction(o.pool, async (c) => {
      for (const [assetId, r] of books) {
        const cand = byAsset.get(assetId);
        if (!cand) { t.unknownToken++; continue; } // response for an asset we did not request
        if (!r.ok) { t.notFound++; continue; }
        t.fetched++;
        if (hasBlockingIssue(r.value.issues)) t.blocking++;
        const u = await upsertCurrentBook(c, cand.tokenId, r.value, "rest", o.archiveIntervalMs === undefined ? {} : { archiveIntervalMs: o.archiveIntervalMs });
        if (u.changed) t.changed++;
        if (u.archived) t.archived++;
      }
    });
    if (!(await o.keepAlive())) throw new LeaseLostError("Book refresh lease lost; aborting without completing");
  }
  return { candidates: candidates.length, ...t };
}
