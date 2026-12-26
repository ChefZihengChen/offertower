import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { pageOnly } from "@/lib/guard";
import { answers as savedAnswers } from "@/lib/answers-server";
import { LOCAL_ZONE } from "@/lib/feed";
import { setupInputOf } from "@/lib/setup-server";

// What the onboarding page needs to know before it shows the next question (app/onboarding/Wizard.tsx): what is answered now, on the page or
// through the user's AI in a chat at the same time, so a question answered there is not asked here again. The page's own reads only.
export async function GET(req: Request) {
  const no = pageOnly(req);
  if (no) return no;
  const u = await getUser();
  const [i, saved] = await Promise.all([setupInputOf(u.id), savedAnswers.list(u.id, LOCAL_ZONE)]);
  if (!i) return NextResponse.json({ error: "signin" }, { status: 401 });
  return NextResponse.json({ profile: i.profile, facts: i.facts, base: i.base, interns: i.interns, grad_hint: i.grad_hint ?? null, told: i.told,
    answers: saved.items.map((x) => ({ key: x.key, set: x.set, version: x.version })) });
}
