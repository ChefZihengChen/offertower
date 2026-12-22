import "server-only";
import { one, q } from "./db";
import { getFacts, getProfile, localDay, safeZone } from "./feed";
import { keepSentWith } from "./keep-sent";
import { trackWith, type Clock } from "./track-core";

// Following the jobs the user applied to: see track-core.ts for what each function does. Here it is bound to the app's
// database, plus the user's clock (the day and the time zone come from their profile).
export * from "./track-core";

export const track = trackWith({ q, one, onApplied: keepSentWith({ q, one }, async (userId) => ({ facts: await getFacts(userId), who: await getProfile(userId) })) });

/** Today and the time zone of this user: the day the daily question and the reminders count in. */
export async function clockOf(userId: string): Promise<Clock> {
  const p = await one<{ timezone: string | null }>("select timezone from profiles where user_id = $1", [userId]);
  const tz = safeZone(p?.timezone);
  return { tz, today: localDay(tz) };
}

/** Everything the /track page shows, in one call. */
export async function trackOverview(userId: string) {
  const clock = await clockOf(userId);
  const [items, proposals] = await Promise.all([track.appliedList(userId, clock), track.proposals(userId, clock.tz)]);
  return { today: clock.today, items, counts: track.countsOf(items), proposals };
}
