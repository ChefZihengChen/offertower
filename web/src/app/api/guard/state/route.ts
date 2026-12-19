import { getUser } from "@/lib/auth";
import { LOCAL_ZONE } from "@/lib/feed";
import { guard } from "@/lib/guard";
import { pausedWriting } from "@/lib/tailor-run";

// G1: what the page header, the red bar and the AI-activity page need, in one answer. Nothing personal: counts, times and
// who is running what. The marker is read from a small file; the page asks about every three seconds.
//   { stopped, stoppedAt, stoppedBy: "web" | "ai" | "unreadable" | null,
//     running: [{ runId, who, label, jobId, kind, card, company, title, step }],      company / title looked up now, never logged
//     stoppedItems: [{ kind, card, at, by, company, title }],
//     tailorPaused: [{ card, at, error, step, company, title }],   every job whose writing is paused (the page's own "Pause", a stop,
//                  a used-up plan): the tailoring's state, the same one the "Tailoring" rows show. A job also in stoppedItems
//                  (stopped with `oj.mjs stop card:N --only tailor`) is in both: the page lists it once
//     interrupted: [{ kind, card, at, company, title }],   cut short by "stop all AI"; kept until started again or dismissed.
//                  Writing is not in it: a written-by-half job is paused with its draft kept, so it is in tailorPaused
//     api: { allowed, cap, usedToday, lastBilling, consentVersion, docVersion, consentOld, consentedAt, toolLogin },
//     timeZone }   the zone the bars say times in: this computer's, the same as the AI activity page (the profile's zone is not
//                  shown anywhere and always has a value, so it would not be the one the user lives in)
export async function GET() {
  await guard.ready();
  const st = await guard.status();
  const tailorPaused = await getUser().then((u) => pausedWriting(u.id)).catch(() => []);
  return Response.json({ ...st, interrupted: (st.interrupted ?? []).filter((c) => c.kind !== "tailor"), tailorPaused, timeZone: LOCAL_ZONE }, { headers: { "Cache-Control": "no-store" } });
}
