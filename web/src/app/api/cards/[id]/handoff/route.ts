import { forExtension, formFor } from "@/app/apply/form-pack";
import { getUser } from "@/lib/auth";
import { one } from "@/lib/db";
import { logEvent } from "@/lib/events";
import { extToken } from "@/lib/ext-token";
import { getProfile } from "@/lib/feed";
import { gateForExtension, noteHandoff } from "@/lib/guard";
import { applyUrl, type Form } from "@/lib/form";
import { resumeDoc } from "@/lib/pdf";
import { headerProblem } from "@/lib/resume";
import type { Issue, Resume } from "@/lib/types";
import { isWorkdayKey, workdayProfile, workdayUrl } from "@/lib/workday-pack";

// What the apply page hands to the browser extension for one card: the form's questions with their answers, the
// tailored PDF (when no line fails the check), and a token for recording the result. Read by the user's own page
// with their cookie; the extension never calls this itself.
export async function GET(req: Request, ctx: RouteContext<"/api/cards/[id]/handoff">) {
  const id = Number((await ctx.params).id);
  // stopped: nothing goes to the extension; a plain 403 (the extension reads only 403 as "stopped")
  const blocked = gateForExtension(Number.isInteger(id) ? `card:${id}` : null);
  if (blocked) return blocked;
  const u = await getUser();
  const pack = await one<{ resume: Resume; issues: Issue[]; form: Form | null; job_key: string | null; company: string | null; title: string | null; url: string | null }>(
    `select p.resume, p.issues, p.form, c.job_key, j.company, j.title, j.url
       from packs p join cards c on c.id = p.card_id left join jobs j on j.job_key = c.job_key
      where p.card_id = $1 and p.user_id = $2 and c.user_id = $2`, [id, u.id]);
  // a Workday job (experimental): the form cannot be read here, so the pack carries no questions, only the profile
  const workday = !!pack && !pack.form && isWorkdayKey(pack.job_key);
  if ((!pack?.form && !workday) || !pack?.job_key) return Response.json({ error: "no form for this card" }, { status: 404 });
  const p = await getProfile(u.id);
  const header = p?.resume_header ?? {};
  // nothing goes to the extension (which would type the name and attach the file) while the header has no name in
  // Latin letters or no email (P0-3); the apply page shows the prompt to fill it in instead of the button
  if (headerProblem(header)) return Response.json({ error: "header_missing" }, { status: 409, headers: { "Cache-Control": "no-store" } });
  // the PDF only when no line fails the check and it is one page; without it the extension leaves the file to the user
  // the questions under today's rules and profile, with only settled answers: one still being written, or a draft
  // that failed its check against the facts, reaches the extension as a question for the user (app/apply/form-pack.ts)
  const form = pack.form ? (await formFor(u.id, id, pack.form)).form ?? pack.form : null;
  const doc = pack.issues.length ? null : await resumeDoc(pack.resume, header);
  const pdf = doc && doc.pages === 1 ? Buffer.from(doc.bytes).toString("base64") : null;
  const who = (header.name || "Resume").replace(/[^A-Za-z0-9]+/g, "");
  const co = (pack.company ?? "").replace(/[^A-Za-z0-9]+/g, "");
  const origin = new URL(req.url).origin;
  await logEvent(u.id, "handoff", { cardId: id });
  noteHandoff(id);
  return Response.json({
    key: pack.job_key.toLowerCase(), card_id: id,
    ats: pack.form ? pack.form.ats : "workday", apply_url: pack.form ? applyUrl(pack.form.ats, pack.form.board, pack.form.job_id) : workdayUrl(pack.url),
    company: pack.company, title: pack.title, token: extToken(id, u.id), next_url: `${origin}/apply/next?from=${id}`,
    pdf, file_name: `${who}_Resume${co ? "_" + co : ""}.pdf`,
    questions: form ? forExtension(form.questions) : [],
    ...(workday && p ? { profile: workdayProfile(p, header) } : {}),
  }, { headers: { "Cache-Control": "no-store" } });
}
