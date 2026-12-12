import { logEvent } from "@/lib/events";
import { readExtToken } from "@/lib/ext-token";

// How a fill went, for fixing the fill rules: counts and the ids of the questions that could not be filled. Never the
// answers themselves.
const ID = /^[\w\-\[\]. ]{1,120}$/;

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const t = readExtToken(body.token);
  if (!t) return Response.json({ error: "bad token" }, { status: 401 });
  const n = (v: unknown) => (Number.isFinite(Number(v)) ? Math.max(0, Math.min(500, Math.round(Number(v)))) : 0);
  const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && ID.test(x)).slice(0, 40) : []);
  await logEvent(t.userId, "ext_fill", { cardId: t.cardId, data: {
    ats: String(body.ats ?? "").slice(0, 20), version: String(body.version ?? "").slice(0, 20),
    filled: n(body.filled), failed: ids(body.failed), left: n(body.left), resume: !!body.resume, ms: n(Number(body.ms) / 100) * 100,
  } });
  return Response.json({ ok: true });
}
