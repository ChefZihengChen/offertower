import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { cardView } from "@/lib/cards";
import { pageOnly } from "@/lib/guard";
import { SKIP_REASONS } from "@/lib/labels";
import { quotaOf } from "@/lib/quota";
import { tailor } from "@/lib/tailor-run";
import { JobClosed, save, skip, unskip, want } from "@/lib/want";

// The pack is made after the answer is sent (after() in lib/want.ts) and may take a few minutes: let the request live
// that long instead of the host's short default (P0-5).
export const maxDuration = 300;

// A job from the job library or a search, by job_key (it may have no card yet: the card is made when the user acts on it).
//   action "tailor"  the page starts the user's own AI for it
//   action "save"    the saved list
//   action "skip"    "not for me" (optional `reasons`: SKIP_REASONS keys); the job leaves the library list for good
//   action "unskip"  put it back into the library
// Without an action it is only marked (nothing starts). There is no daily limit (DEC-017). 409 when the job has closed or nothing
// can be tailored now. A job already on its way, paused, ready or applied to is reported, not started again.
// Every answer carries cardId, stage and auto (lib/queue.ts) and the day's numbers, so the page can show where the job stands.
export async function POST(req: Request) {
  const u = await getUser();
  const b = (await req.json().catch(() => null)) as { job_key?: unknown; action?: unknown; reasons?: unknown } | null;
  const jobKey = typeof b?.job_key === "string" ? b.job_key : "";
  if (!jobKey) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (b?.action !== undefined && !["tailor", "save", "skip", "unskip"].includes(String(b.action))) return NextResponse.json({ error: "unknown action" }, { status: 400 });
  // starting the user's AI, the saved list and "not for me" are the user's own presses on the page (lib/guard pageOnly)
  if (b?.action !== undefined) { const no = pageOnly(req); if (no) return no; }
  const at = async (cardId: number) => {
    const [c, quota] = await Promise.all([cardView(u.id, cardId), quotaOf(u.id)]);
    return { cardId, stage: c?.stage ?? null, auto: c?.auto ?? null, quota };
  };
  try {
    if (b?.action === "tailor") {
      const r = await tailor(u.id, "search", { jobKey }, null);
      if (!("error" in r)) return NextResponse.json({ ...(await at(r.cardId)), ...(r.already ? { already: true } : {}) });
      if (r.error === "not_found") return NextResponse.json({ error: "not found" }, { status: 404 });
      return NextResponse.json({ error: r.error, ...(r.cardId ? await at(r.cardId) : { quota: await quotaOf(u.id) }) }, { status: 409 });
    }
    if (b?.action === "skip") {
      const reasons = (Array.isArray(b.reasons) ? b.reasons : []).filter((r): r is string => typeof r === "string" && r in SKIP_REASONS);
      const r = await skip(u.id, { jobKey }, [...new Set(reasons)], "library");
      if ("error" in r) return NextResponse.json({ error: r.error === "not_found" ? "not found" : r.error }, { status: r.error === "not_found" ? 404 : 409 });
      return NextResponse.json({ ...(await at(r.cardId)), decision: "skip", reasons: [...new Set(reasons)] });
    }
    if (b?.action === "unskip") {
      const r = await unskip(u.id, { jobKey }, "library");
      if ("error" in r) return NextResponse.json({ error: r.error === "not_found" ? "not found" : r.error }, { status: r.error === "not_found" ? 404 : 409 });
      return NextResponse.json(await at(r.cardId));
    }
    const cardId = b?.action === "save" ? await save(u.id, "search", { jobKey }) : await want(u.id, "search", { jobKey }, null);
    if (cardId === null) return NextResponse.json({ error: "not found" }, { status: 404 });
    return NextResponse.json(await at(cardId));
  } catch (e) {
    if (e instanceof JobClosed) return NextResponse.json({ error: "job_closed", quota: await quotaOf(u.id) }, { status: 409 });
    throw e;
  }
}
