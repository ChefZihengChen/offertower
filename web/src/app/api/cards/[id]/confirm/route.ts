import { NextResponse } from "next/server";
import { answerStillRight, answerTakenBack } from "@/app/apply/form-pack";
import { getUser } from "@/lib/auth";
import { STALE_PACK, touched } from "@/lib/cards";
import { pageOnly } from "@/lib/guard";
import { json, one } from "@/lib/db";
import { factsOnFile, getProfile, stamp } from "@/lib/feed";
import { stillRight, takenBack, type Kept } from "@/lib/resume";
import { skillsIn } from "@/lib/vocab";

// 【这句还对】: the user changed a fact, and says that a line of the resume or an answer written from it is still right. No AI is asked. The
// mark (confirm) stands for exactly the line and the facts the page showed; when either is another one by now nothing is kept, and the
// page is drawn again. A line the fact check refuses has no mark, so it cannot be called right here. undo: the mark of one that was, taken back.
export async function POST(req: Request, ctx: RouteContext<"/api/cards/[id]/confirm">) {
  const no = pageOnly(req);   // the user's own word, given on the page: no AI can say it for them
  if (no) return no;
  const u = await getUser();
  const id = Number((await ctx.params).id);
  const b = (await req.json().catch(() => null)) as { confirm?: unknown; undo?: unknown } | null;
  const undo = b?.undo !== undefined, mark = undo ? b!.undo : b?.confirm;
  if (!Number.isInteger(id) || typeof mark !== "string" || !mark) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const [pack, p, onFile] = await Promise.all([one<Kept & { version: number }>(`select p.mode, p.resume, p.issues, p.version::int, (${STALE_PACK}) as stale, ${stamp("p.updated_at")} as at
      from packs p join cards c on c.id = p.card_id where p.card_id = $1 and p.user_id = $2`, [id, u.id]), getProfile(u.id), factsOnFile(u.id)]);
  if (!pack) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const held = (undo ? takenBack(pack.resume, mark) : stillRight(pack, onFile, p, { skillsIn }, mark))?.held;
  const ok = held ? !!(await one("update packs set resume = resume || jsonb_build_object('held', $3::jsonb), version = version + 1 where card_id = $1 and user_id = $2 and version = $4 returning id", [id, u.id, json(held), pack.version]))
    : await (undo ? answerTakenBack : answerStillRight)(u.id, id, mark);
  if (ok) await touched(u.id, id);   // the user's own mark on this job: a take-back of the AI that added the job does not delete it
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "changed" }, { status: 409 });
}
