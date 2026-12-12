import { after, NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { BASE_REFRESH_NOTE, claimBaseRefresh, claimFirstBase, firstBase, FIRST_BASE_NOTE, refreshBase } from "@/lib/base";
import { AiLimit, NoAiError } from "@/lib/claude";
import { getLocale } from "@/lib/locale";
import { addToLastReply, chatTurn } from "@/lib/onboard";

// the first base resume may be written after the answer is sent (lib/base.ts firstBase): let the request live
export const maxDuration = 180;

export async function POST(req: Request) {
  const u = await getUser();
  const b = (await req.json().catch(() => null)) as { message?: unknown } | null;
  const text = (typeof b?.message === "string" ? b.message : "").trim().slice(0, 12000);
  if (!text) return NextResponse.json({ error: "empty" }, { status: 400 });
  // the language of the page the user is on right now (cookie, else the browser), not the one stored on the profile:
  // the profile row says 'zh' until somebody changes it, which is how English speakers were answered in Chinese
  const locale = await getLocale();
  try {
    const r = await chatTurn(u.id, text, locale);
    if (r.done) {
      // The interview is over, or the user paused it: the base resume is written from everything on file, and the
      // reply says where it will be. The first one, or a new version when the interview added facts to an older one.
      const first = await claimFirstBase(u.id);
      const again = !first && (await claimBaseRefresh(u.id));
      if (first || again) {
        const note = (first ? FIRST_BASE_NOTE : BASE_REFRESH_NOTE)[locale];
        await addToLastReply(u.id, note);
        after(() => (first ? firstBase(u.id, locale) : refreshBase(u.id, locale)));
        return NextResponse.json({ ...r, reply: `${r.reply}\n\n${note}` });
      }
    } else if (r.closed && (await claimFirstBase(u.id))) {
      // One experience is on file in full: enough for a first base resume, written quietly while the interview goes
      // on, so a user who leaves for today's jobs before the end has one.
      after(() => firstBase(u.id, locale));
    }
    return NextResponse.json(r);
  } catch (e) {
    if (e instanceof NoAiError) return NextResponse.json({ error: "no_ai" }, { status: 503 });
    if (e instanceof AiLimit) return NextResponse.json({ error: "ai_limit", code: e.code, purpose: e.purpose, limit: e.limit }, { status: 429 });
    // the text of the error stays in the server log; the page gets a fixed code. The user's message is already saved.
    console.error("onboarding chat failed", e);
    return NextResponse.json({ error: "ai_failed" }, { status: 502 });
  }
}
