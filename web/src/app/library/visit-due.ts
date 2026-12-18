// When the open Today page asks the program again whether there is something to download (no imports: a plain Node test loads it).
export type Visited = { day: string; at: number; why: string; again: number | null };

/**
 * The page stays open: ask again when the program said the day (or the "not today") is over (`again`, by the program's own clock and
 * the user's time zone), when the browser's own day changed, or when the first-use notice that was in the way is closed.
 */
export function visitDue(v: Visited, now: number, dayNow: string, dialogOpen: boolean, filling = false, aiStopped = false): boolean {
  // the last look was turned away by "stop all AI" and the user has let it go on (on this same page): ask again now, the update goes on
  if (v.why === "ai_stopped" && !aiStopped) return true;
  // the last look found a download running: when it has ended, look once more (it may have started yesterday)
  if (v.why === "running" && !filling) return true;
  if (v.again != null && now >= v.again) return true;
  if (v.day !== dayNow) return true;
  return v.why === "notice" && !dialogOpen;
}

/** The pop-up waiting or open: its content, whether it is on the screen, and until when it is today's (the program's again_at). */
export type OfferSlot<O> = { offer: O; open: boolean; until: number | null; day?: string | null };

/**
 * A look said "show the pop-up". Nothing yet: it waits for its moment. The same day: what is there stays (never a second pop-up).
 * One from an earlier day (the page stayed open over midnight): replaced by today's, which waits for its moment like any other
 * and is told as shown only then, so "popped today" is recorded as usual. While the user answers "turn this off?" nothing is
 * replaced; retrySoon asks the page to look again shortly.
 */
export function nextOffer<O>(cur: OfferSlot<O> | null, offer: O, now: number, again: number | null, confirming: boolean, day: string | null = null):
  { slot: OfferSlot<O>; reset: boolean; retrySoon: boolean } {
  const slot = { offer, open: false, until: again, day };
  if (!cur) return { slot, reset: false, retrySoon: false };
  // the day the program names for the answer decides (an answer in the first half second after midnight is already the new day);
  // without one, the moment the old one was good until
  const old = cur.day != null && day != null ? cur.day !== day : cur.until != null && now >= cur.until;
  if (!old) return { slot: cur, reset: false, retrySoon: false };
  if (confirming) return { slot: cur, reset: false, retrySoon: true };
  return { slot, reset: true, retrySoon: false };
}

/** Is "stop all AI" on? The guard's own state (asked every three seconds, the page's red bar) when it has answered, else what the
 *  update's last state said. */
export const stoppedNow = (inView: boolean, guardStopped: boolean | null | undefined): boolean => (guardStopped == null ? inView : guardStopped);

/** All AI was let go on this same page: if today's update was cut short (or data waits for the library), look at once and go on. */
export function resumeDue(wasStopped: boolean, isStopped: boolean, x: { cut_short?: boolean; pending?: boolean }): boolean {
  return wasStopped && !isStopped && (!!x.cut_short || !!x.pending);
}

/** Today's update was cut short and nothing stops it now: it is about to go on, so the page says so (and not "updated just now"),
 *  until the program's answer shows the bar. Not when the last look found a reason it will not go on (no Python, off for today ...). */
export function pickingUp(x: { choice: string; cut_short?: boolean; skipped_today: boolean; phase: unknown }, stopped: boolean, lastWhy: string | null): boolean {
  return x.choice === "on" && !!x.cut_short && !stopped && !x.skipped_today && x.phase == null && (lastWhy == null || ["ai_stopped", "resumed", "running", "quiet", "need"].includes(lastWhy));
}
