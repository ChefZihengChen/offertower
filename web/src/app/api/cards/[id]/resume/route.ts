import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { pageOnly, refuseKeys } from "@/lib/guard";
import { json, one, q } from "@/lib/db";
import { STALE_PACK, touched } from "@/lib/cards";
import { factsOnFile, getProfile, stamp } from "@/lib/feed";
import { fitOnePage, fitsOnePage } from "@/lib/pdf";
import { asCorrected, asKept, check, heldTo, issuesNow, linesOf, tidy, type Kept } from "@/lib/resume";
import { skillsIn } from "@/lib/vocab";
import type { Issue, Resume } from "@/lib/types";

// The user's own changes to the wording of a tailored resume (the bullets' headings and sentences). Saved, then put
// through the same check as every resume the AI writes (lib/resume.ts check, one page): what the facts do not back
// is listed on the page and blocks the PDF until it is fixed, exactly as for a resume from the AI.
// Writing a line here is also how the user answers "look at this line again" (the words they save are held to the facts as they are now):
// like "Still right" (confirm/route.ts) it is theirs alone, on the page. The user's AI hands a resume in through `node oj.mjs`, where
// it is logged and can be taken back.
export async function POST(req: Request, ctx: RouteContext<"/api/cards/[id]/resume">) {
  const no = pageOnly(req);
  if (no) return no;
  const u = await getUser();
  const id = Number((await ctx.params).id);
  const b = (await req.json().catch(() => null)) as { edits?: unknown } | null;
  if (!Number.isInteger(id) || !Array.isArray(b?.edits)) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const keyBad = refuseKeys(b);   // nothing shaped like a credential is saved (lib/guard/key-shape.ts)
  if (keyBad) return keyBad;
  const [pack, p, onFile] = await Promise.all([one<Kept & { sent: boolean }>(`select p.mode, p.resume, p.issues, (${STALE_PACK}) as stale, ${stamp("p.updated_at")} as at, c.applied_at is not null as sent
      from packs p join cards c on c.id = p.card_id where p.card_id = $1 and p.user_id = $2`, [id, u.id]), getProfile(u.id), factsOnFile(u.id)]);
  if (!pack) return NextResponse.json({ error: "not found" }, { status: 404 });
  const facts = asCorrected(onFile), resume: Resume = structuredClone(asKept(pack.resume, facts, p, { sent: pack.sent })), before = new Set(issuesNow(pack, onFile, p, { skillsIn }).map((x) => x.where)), changed = new Set<string>(), words: string[] = [];
  const groups = { experience: resume.experience, projects: resume.projects };
  for (const e of b.edits as { group?: unknown; g?: unknown; b?: unknown; heading?: unknown; text?: unknown }[]) {
    const list = e?.group === "experience" || e?.group === "projects" ? groups[e.group] : null;
    const bullet = list && Number.isInteger(e.g) && Number.isInteger(e.b) ? list[e.g as number]?.bullets[e.b as number] : undefined;
    if (!bullet || typeof e.text !== "string" || typeof e.heading !== "string") return NextResponse.json({ error: "bad_request" }, { status: 400 });
    const heading = e.heading.trim().slice(0, 80), text = e.text.trim().slice(0, 600);
    if (heading === bullet.heading && text === bullet.text) continue;
    Object.assign(bullet, { heading, text });
    words.push([heading, text].filter(Boolean).join("\n"));
    changed.add(`${e.group === "experience" ? resume.experience[e.g as number].org : resume.projects[e.g as number].name} · ${heading}`);
  }
  for (const g of [...resume.experience, ...resume.projects]) g.bullets = g.bullets.filter((x) => x.text);
  let out = tidy(resume, facts, p, { sent: pack.sent });
  // what was written now is checked in full; a line left as it was stays as it was found (lib/resume.ts issuesNow)
  const issues: Issue[] = check(out, facts, p, { skillsIn }).filter((x) => changed.has(x.where) || before.has(x.where));
  const header = p?.resume_header ?? {};
  if (!(await fitsOnePage(out, header))) {
    out = await fitOnePage(out, header);
    if (!(await fitsOnePage(out, header))) issues.push({ where: "", problem: { zh: "超过一页，请写短一些。", en: "Longer than one page: write it shorter." } });
  }
  // what the user wrote here, and the check passed, is held to the facts as they are now; updated_at stays: for the lines not touched here,
  // what changed is told from when they were written
  const refused = new Set(issues.map((x) => x.where));
  out = heldTo(out, onFile, linesOf(out, facts).filter((l) => words.includes(l.text) && !l.wheres.some((w) => refused.has(w))).map((l) => l.text));
  await q("update packs set resume = $3::jsonb, issues = $4::jsonb, version = version + 1 where card_id = $1 and user_id = $2",
    [id, u.id, json(out), json(issues)]);
  await touched(u.id, id);   // the user's own wording: a take-back of the AI that added this job does not delete it
  return NextResponse.json({ ok: true, issues: issuesNow({ ...pack, resume: out, issues }, onFile, p, { skillsIn }) });
}
