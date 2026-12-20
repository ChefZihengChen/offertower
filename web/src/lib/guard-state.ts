import { getUser } from "@/lib/auth";
import { LOCAL_ZONE } from "@/lib/feed";
import type { GuardState } from "@/components/guard-text";
import { guard } from "@/lib/guard";
import { pausedWriting } from "@/lib/tailor-run";

/** What the page header, the red bar and the AI-activity page need, in one object (the answer of /api/guard/state; the shape
 *  is described there). Read by that route every few seconds, and by the layout once, so that a page drawn while all AI is
 *  stopped is drawn with the red bar already in it, not with "Stop all AI" for the first moments. */
export async function guardStateNow(): Promise<GuardState> {
  await guard.ready();
  const st = await guard.status();
  const tailorPaused = await getUser().then((u) => pausedWriting(u.id)).catch(() => []);
  // (the marker's "by" is a plain string here; the page reads it as one of three words, as the route's answer always has been)
  return { ...st, interrupted: (st.interrupted ?? []).filter((c) => c.kind !== "tailor"), tailorPaused, timeZone: LOCAL_ZONE } as unknown as GuardState;
}
