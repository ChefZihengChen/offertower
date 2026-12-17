import { guard } from "@/lib/guard";

// G1: what the page header, the red bar and the AI-activity page need, in one answer. Nothing personal: counts, times and
// who is running what. The marker is read from a small file; the page asks about every three seconds.
//   { stopped, stoppedAt, stoppedBy: "web" | "ai" | "unreadable" | null,
//     running: [{ runId, who, label, jobId, kind, card, company, title, step }],      company / title looked up now, never logged
//     stoppedItems: [{ kind, card, at, by, company, title }],
//     interrupted: [{ kind, card, at, company, title }],   cut short by "stop all AI"; kept until started again or dismissed,
//     api: { allowed, cap, usedToday, lastBilling, consentVersion, docVersion, consentOld, consentedAt, toolLogin } }
export async function GET() {
  await guard.ready();
  return Response.json(await guard.status(), { headers: { "Cache-Control": "no-store" } });
}
