import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { refuseKeys } from "@/lib/guard";
import { json, one, q } from "@/lib/db";
import { touched } from "@/lib/cards";
import { getFacts, getProfile } from "@/lib/feed";
import { fitOnePage, fitsOnePage } from "@/lib/pdf";
import { check, tidy } from "@/lib/resume";
import { skillsIn } from "@/lib/vocab";
import type { Issue, Resume } from "@/lib/types";

// The user's own changes to the wording of a tailored resume (the bullets' headings and sentences). Saved, then put
// through the same check as every resume the AI writes (lib/resume.ts check, one page): what the facts do not back
// is listed on the page and blocks the PDF until it is fixed, exactly as for a resume from the AI.
export async function POST(req: Request, ctx: RouteContext<"/api/cards/[id]/resume">) {
  const u = await getUser();
  const id = Number((await ctx.params).id);
  const b = (await req.json().catch(() => null)) as { edits?: unknown } | null;
  if (!Number.isInteger(id) || !Array.isArray(b?.edits)) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const keyBad = refuseKeys(b);   // nothing shaped like a credential is saved (lib/guard/key-shape.ts)
  if (keyBad) return keyBad;
  const pack = await one<{ resume: Resume }>("select resume from packs where card_id = $1 and user_id = $2", [id, u.id]);
  if (!pack) return NextResponse.json({ error: "not found" }, { status: 404 });
  const resume: Resume = structuredClone(pack.resume);
  const groups = { experience: resume.experience, projects: resume.projects };
  for (const e of b.edits as { group?: unknown; g?: unknown; b?: unknown; heading?: unknown; text?: unknown }[]) {
    const list = e?.group === "experience" || e?.group === "projects" ? groups[e.group] : null;
    const bullet = list && Number.isInteger(e.g) && Number.isInteger(e.b) ? list[e.g as number]?.bullets[e.b as number] : undefined;
    if (!bullet || typeof e.text !== "string" || typeof e.heading !== "string") return NextResponse.json({ error: "bad_request" }, { status: 400 });
    bullet.heading = e.heading.trim().slice(0, 80);
    bullet.text = e.text.trim().slice(0, 600);
  }
  for (const g of [...resume.experience, ...resume.projects]) g.bullets = g.bullets.filter((x) => x.text);
  const [p, facts] = await Promise.all([getProfile(u.id), getFacts(u.id)]);
  let out = tidy(resume, facts, p);
  const issues: Issue[] = check(out, facts, p, { skillsIn });
  const header = p?.resume_header ?? {};
  if (!(await fitsOnePage(out, header))) {
    out = await fitOnePage(out, header);
    if (!(await fitsOnePage(out, header))) issues.push({ where: "", problem: { zh: "超过一页，请写短一些。", en: "Longer than one page: write it shorter." } });
  }
  await q("update packs set resume = $3::jsonb, issues = $4::jsonb, version = version + 1, updated_at = now() where card_id = $1 and user_id = $2",
    [id, u.id, json(out), json(issues)]);
  await touched(u.id, id);   // the user's own wording: a take-back of the AI that added this job does not delete it
  return NextResponse.json({ ok: true, issues });
}
