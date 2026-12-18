import "server-only";
import { one } from "./db";
import { clockOf, track } from "./track";
import type { Quota } from "./types";

// There is no daily limit and no daily goal any more (DEC-017): nothing is refused or asked for by count. What stays is the
// fact the pages may say: how many applications the user marked as sent today, and how many wanted jobs are not sent yet.
// (profiles.daily_limit is still a column in old data; nothing reads it.)

export async function quotaOf(userId: string): Promise<Quota> {
  const r = await one<{ queued: number }>(
    `select count(*)::int as queued from cards c where c.user_id = $1 and card_counts(c.decision, c.prep, c.prep_error) and c.applied_at is null`, [userId]);
  return { applied: await track.appliedToday(userId, await clockOf(userId)), queued: r?.queued ?? 0 };
}
