import "server-only";
import { one } from "./db";
import type { Quota } from "./types";

// How many applications the user can prepare a day: 10 by default (profiles.daily_limit overrides it; the test tools
// use that). What counts is what we prepare: cards the user wants, decided on this computer's local day, from the
// feed, a search or a pasted link. Undoing a want frees the place; regenerating a pack does not use one; a job that
// turned out to be closed does not count. The count and the write of a want happen together in the database function
// want_card (db/parts/30_packs.sql), which uses the same test as the count below (card_counts).

export const DAILY_LIMIT = 10;

export async function quotaOf(userId: string): Promise<Quota> {
  // the database session counts days in this computer's time zone (lib/db.ts), so ::date is the local day
  const r = await one<{ used: number; lim: number | null; applied: number; queued: number; day: string }>(
    `select p.daily_limit as lim, current_date::text as day,
            (select count(*)::int from cards c where c.user_id = p.user_id and card_counts(c.decision, c.prep, c.prep_error)
                and c.applied_at is not null and c.applied_at::date = current_date) as applied,
            (select count(*)::int from cards c where c.user_id = p.user_id and card_counts(c.decision, c.prep, c.prep_error)
                and c.applied_at is null) as queued,
            (select count(*)::int from cards c
              where c.user_id = p.user_id and card_counts(c.decision, c.prep, c.prep_error) and c.decided_at is not null
                and c.decided_at::date = current_date) as used
       from profiles p where p.user_id = $1`, [userId]);
  const used = r?.used ?? 0;
  const limit = r?.lim ?? DAILY_LIMIT;
  return { limit, used, left: Math.max(0, limit - used), applied: r?.applied ?? 0, queued: r?.queued ?? 0,
    // what a browser keeps "don't ask again today" under: this user (one per data folder) and this local day
    scope: userId, day: r?.day ?? "" };
}

/** Thrown when a new want would go past today's limit; the routes answer 429 with the quota. */
export class QuotaFull extends Error {
  constructor(public quota: Quota) {
    super("quota_full");
  }
}
