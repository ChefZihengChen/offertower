import { applyAuth } from "@/lib/apply-auth";
import { getProfile } from "@/lib/feed";
import { readExtToken } from "@/lib/ext-token";
import { gateForExtension } from "@/lib/guard";

// The extension asks, with its card's token, whether the user still lets it fill forms. Nothing else is answered: no profile data.
// The same token as api/ext/applied; the apply authorization is read fresh each time. Same refusals as the hand-over
// (api/cards/[id]/handoff), in the same order: the guard's stop first (ai_stopped, card_stopped: 403 with the code in the body),
// then the user's own authorization (fill_not_allowed: 403 with the code in the body).
const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const t = readExtToken(body?.token);
  if (!t) return Response.json({ error: "bad token" }, { status: 401, headers: NO_STORE });
  const blocked = gateForExtension(`card:${t.cardId}`, { token: body?.token });
  if (blocked) return blocked;
  const p = await getProfile(t.userId);
  if (applyAuth(p?.onboarding) !== "fill") return Response.json({ error: "fill_not_allowed", code: "fill_not_allowed" }, { status: 403, headers: NO_STORE });
  return Response.json({ ok: true }, { headers: NO_STORE });
}
