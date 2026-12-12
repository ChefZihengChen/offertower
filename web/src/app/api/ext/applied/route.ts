import { q } from "@/lib/db";
import { logEvent } from "@/lib/events";
import { readExtToken } from "@/lib/ext-token";

// The extension saw the hiring system's success page after the user submitted: record the card as applied.
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const t = readExtToken(body.token);
  if (!t) return Response.json({ error: "bad token" }, { status: 401 });
  const r = await q("update cards set applied_at = coalesce(applied_at, now()), apply_clicked = coalesce(apply_clicked, now()) where id = $1 and user_id = $2 returning id",
    [t.cardId, t.userId]);
  if (!r.length) return Response.json({ error: "not found" }, { status: 404 });
  await logEvent(t.userId, "applied", { cardId: t.cardId, data: { via: "extension", how: String(body.how ?? "").slice(0, 40) } });
  return Response.json({ ok: true });
}
