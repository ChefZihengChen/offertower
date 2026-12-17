// When the open Today page asks the program again whether there is something to download (no imports: a plain Node test loads it).
export type Visited = { day: string; at: number; why: string; again: number | null };

/**
 * The page stays open: ask again when the program said the day (or the "not today") is over (`again`, by the program's own clock and
 * the user's time zone), when the browser's own day changed, or when the first-use notice that was in the way is closed.
 */
export function visitDue(v: Visited, now: number, dayNow: string, dialogOpen: boolean): boolean {
  if (v.again != null && now >= v.again) return true;
  if (v.day !== dayNow) return true;
  return v.why === "notice" && !dialogOpen;
}
