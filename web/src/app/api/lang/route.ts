import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { q } from "@/lib/db";

// The interface language: a cookie for this browser and, when signed in, the profile, so that emails and the text
// the AI writes for the user come in the language they read. Only "zh" or "en"; anything else is refused.
export async function POST(req: Request) {
  const b = (await req.json().catch(() => null)) as { lang?: unknown } | null;
  if (b?.lang !== "en" && b?.lang !== "zh") return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const l = b.lang;
  (await cookies()).set("lang", l, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  try {
    const u = await getUser();
    if (u) await q(`update profiles set locale = $2, onboarding = onboarding || '{"locale_chosen": true}'::jsonb, updated_at = now()
                    where user_id = $1`, [u.id, l]);
  } catch (e) {
    // the cookie is set, so the page does change; the profile is brought in line at the next save of the basics
    console.error("saving the language to the profile failed", e);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
  return NextResponse.json({ ok: true, lang: l });
}
