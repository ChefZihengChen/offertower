import { NextResponse } from "next/server";
import { answersNow, saveLetter } from "@/app/apply/form-pack";
import { getUser } from "@/lib/auth";
import { cardView, jobOf, touched } from "@/lib/cards";
import { fileNames } from "@/lib/cover";
import { logEvent } from "@/lib/events";
import { getProfile } from "@/lib/feed";
import { pageOnly, refuseKeys } from "@/lib/guard";
import { coverDoc } from "@/lib/pdf";
import { headerProblem } from "@/lib/resume";

const none = (error: string, status: number) => NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

// The cover letter of one job as a PDF. Like the resume it does not leave while a line of it does not hold against the facts as they are now, or while the
// header has no name in Latin letters or no email; the page does not offer the button then.
export async function GET(_req: Request, ctx: RouteContext<"/api/cards/[id]/cover">) {
  const u = await getUser();
  const id = Number((await ctx.params).id);
  const [p, card] = Number.isInteger(id) ? await Promise.all([getProfile(u.id), cardView(u.id, id)]) : [null, null];
  const letter = card ? (await answersNow(u.id, id))?.letter : null;
  if (!card || !letter) return none("not_found", 404);
  const header = p?.resume_header ?? {};
  if (headerProblem(header)) return none("header_missing", 409);
  if (letter.problem) return none("issues", 409);
  const { bytes, pages } = await coverDoc(letter.text, header);
  if (pages > 1) return none("too_long", 409);
  await logEvent(u.id, "download", { cardId: id });
  return new Response(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Cache-Control": "no-store",
    "Content-Disposition": `attachment; filename="${fileNames(header.name, jobOf(card).company).cover}"` } });
}

// The user's own words for it, from the page: saved, then put through the same check as the AI's. The user's AI hands a letter in through `node oj.mjs`,
// where it is logged and can be taken back.
export async function POST(req: Request, ctx: RouteContext<"/api/cards/[id]/cover">) {
  const no = pageOnly(req);
  if (no) return no;
  const u = await getUser();
  const id = Number((await ctx.params).id);
  const b = (await req.json().catch(() => null)) as { text?: unknown } | null;
  if (!Number.isInteger(id) || typeof b?.text !== "string") return none("bad_request", 400);
  const keyBad = refuseKeys(b);   // nothing shaped like a credential is saved (lib/guard/key-shape.ts)
  if (keyBad) return keyBad;
  const kept = await saveLetter(u.id, id, b.text);
  if (!kept) return none("changed", 409);
  await touched(u.id, id);   // the user's own wording: a take-back of the AI that added this job does not delete it
  return NextResponse.json({ ok: true, problem: kept.problem && { zh: kept.problem.zh, en: kept.problem.en } });
}
