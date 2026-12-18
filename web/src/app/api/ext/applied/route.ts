import { closeTailorTask } from "@/lib/agent";
import { logEvent } from "@/lib/events";
import { readExtToken } from "@/lib/ext-token";
import { track } from "@/lib/track";

// The extension saw the hiring system's success page after the user submitted: record the card as applied.
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const t = readExtToken(body.token);
  if (!t) return Response.json({ error: "bad token" }, { status: 401 });
  // the stage becomes "applied" and one record (source: extension) is kept; a job already applied to is left as it is
  const r = await track.markApplied(t.userId, t.cardId, "extension");
  if (!r) return Response.json({ error: "not found" }, { status: 404 });
  await closeTailorTask(t.userId, t.cardId);   // applied: no AI tailors it any more, and one that is at it stops
  await logEvent(t.userId, "applied", { cardId: t.cardId, data: { via: "extension", how: String(body.how ?? "").slice(0, 40) } });
  return Response.json({ ok: true });
}
