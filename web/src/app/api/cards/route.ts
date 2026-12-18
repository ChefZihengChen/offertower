import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { cardView } from "@/lib/cards";
import { pageOnly } from "@/lib/guard";
import { quotaOf, QuotaFull } from "@/lib/quota";
import { tailor } from "@/lib/tailor-run";
import { JobClosed, save, want } from "@/lib/want";

// The pack is made after the answer is sent (after() in lib/want.ts) and may take a few minutes: let the request live
// that long instead of the host's short default (P0-5).
export const maxDuration = 300;

// A job from the search page, by job_key. action "tailor": the page starts the user's own AI for it; "save": the saved list.
// Without an action it is only marked (nothing starts). Refused with 429 past today's limit (F22), with 409 when the job has
// closed or nothing can be tailored now. A job already on its way, paused, ready or applied to is reported, not started again.
export async function POST(req: Request) {
  const u = await getUser();
  const b = (await req.json().catch(() => null)) as { job_key?: unknown; action?: unknown; force?: unknown } | null;
  const jobKey = typeof b?.job_key === "string" ? b.job_key : "";
  if (!jobKey) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (b?.action !== undefined && b.action !== "tailor" && b.action !== "save") return NextResponse.json({ error: "unknown action" }, { status: 400 });
  // starting the user's AI and the saved list are the user's own presses on the page (lib/guard pageOnly)
  if (b?.action !== undefined) { const no = pageOnly(req); if (no) return no; }
  const at = async (cardId: number) => {
    const [c, quota] = await Promise.all([cardView(u.id, cardId), quotaOf(u.id)]);
    return { cardId, stage: c?.stage ?? null, auto: c?.auto ?? null, quota };
  };
  try {
    if (b?.action === "tailor") {
      const r = await tailor(u.id, "search", { jobKey }, null, b.force === true);
      if (!("error" in r)) return NextResponse.json({ ...(await at(r.cardId)), ...(r.already ? { already: true } : {}) });
      if (r.error === "not_found") return NextResponse.json({ error: "not found" }, { status: 404 });
      return NextResponse.json({ error: r.error, ...(r.cardId ? await at(r.cardId) : { quota: await quotaOf(u.id) }) }, { status: 409 });
    }
    const cardId = b?.action === "save" ? await save(u.id, "search", { jobKey }) : await want(u.id, "search", { jobKey }, null, b?.force === true);
    if (cardId === null) return NextResponse.json({ error: "not found" }, { status: 404 });
    return NextResponse.json(await at(cardId));
  } catch (e) {
    if (e instanceof QuotaFull) return NextResponse.json({ error: "quota_full", quota: e.quota }, { status: 429 });
    if (e instanceof JobClosed) return NextResponse.json({ error: "job_closed", quota: await quotaOf(u.id) }, { status: 409 });
    throw e;
  }
}
