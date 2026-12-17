import { applyAuth } from "@/lib/apply-auth";
import { getProfile } from "@/lib/feed";
import { readExtToken } from "@/lib/ext-token";

// The extension asks, with its card's token, whether the user still lets it fill forms. Nothing else is answered: no profile data,
// no log line. The same token as api/ext/applied; the apply authorization is read fresh each time.
const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const t = readExtToken(body?.token);
  if (!t) return Response.json({ error: "bad token" }, { status: 401, headers: NO_STORE });
  const p = await getProfile(t.userId);
  if (applyAuth(p?.onboarding) !== "fill") return Response.json({ error: "fill_not_allowed" }, { status: 403, headers: NO_STORE });
  return Response.json({ ok: true }, { headers: NO_STORE });
}
