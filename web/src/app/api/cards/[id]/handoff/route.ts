import { forExtension, formFor } from "@/app/apply/form-pack";
import { applyAuth } from "@/lib/apply-auth";
import { handoffSettingsHash } from "@/lib/answers";
import { localOrigin } from "@/lib/local-origin";
import { getUser } from "@/lib/auth";
import { one } from "@/lib/db";
import { STALE_PACK } from "@/lib/cards";
import { logEvent } from "@/lib/events";
import { extToken } from "@/lib/ext-token";
import { factsOnFile, getProfile, stamp } from "@/lib/feed";
import { gateForExtension, noteHandoff } from "@/lib/guard";
import { applyUrl, type Form } from "@/lib/form";
import { fileNames } from "@/lib/cover";
import { coverDoc, resumeDoc } from "@/lib/pdf";
import { asCorrected, asKept, headerProblem, issuesNow } from "@/lib/resume";
import type { Answer, Issue, Resume } from "@/lib/types";
import { skillsIn } from "@/lib/vocab";
import { isWorkdayKey, workdayProfile, workdayUrl } from "@/lib/workday-pack";
import { freeToWork, mayWork } from "@/lib/work-auth";

// What the apply page hands to the browser extension for one card: the form's questions with their answers, the
// tailored PDF (when no line fails the check), and a token for recording the result. Read by the user's own page
// with their cookie; the extension never calls this itself.
export async function GET(req: Request, ctx: RouteContext<"/api/cards/[id]/handoff">) {
  const id = Number((await ctx.params).id);
  // the warm-up at page load asks for no job and hands out nothing: it is answered with nothing at all times (even while the AI is stopped or
  // the user fills forms themselves), so the browser's console never shows a 403 or 404 for it
  if (id === 0 && new URL(req.url).searchParams.has("warm")) return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  // stopped: nothing goes to the extension; a plain 403 (the extension reads only 403 as "stopped"). The guard's stop is checked first,
  // then the user's own authorization below.
  // (card 0 is the page's own question "may the extension fill?", and with ?warm=1 the warm-up at page load: answered, not logged. Only
  // card 0: a real job asked for with ?warm is a refused fill like any other and is written down.)
  const blocked = gateForExtension(Number.isInteger(id) ? `card:${id}` : null, { quiet: id === 0 });
  if (blocked) return blocked;
  const u = await getUser();
  // The user chose that the app only prepares materials ("materials"): nothing the extension could fill leaves the server
  // (no answers, no personal details, no resume file). Checked here, before any of it is read; hiding the button is not the check.
  const p = await getProfile(u.id);
  if (applyAuth(p?.onboarding) !== "fill")
    return Response.json({ error: "fill_not_allowed", code: "fill_not_allowed", profile_url: `${localOrigin(req)}/settings#apply-auth`,
      message: "You chose to fill application forms yourself, so the extension gets nothing. Change it on the settings page if you want the extension to fill forms.",
      zh: "你选的是自己填申请表，所以插件拿不到任何内容。想让插件填表，请到「设置」里改。" }, { status: 403, headers: { "Cache-Control": "no-store" } });
  const pack = await one<{ mode: string; resume: Resume; issues: Issue[]; stale: boolean; at: string; form: Form | null; answers: Answer[]; job_key: string | null; company: string | null; title: string | null; url: string | null; sent: boolean }>(
    `select p.mode, p.resume, p.issues, (${STALE_PACK}) as stale, ${stamp("p.updated_at")} as at, p.form, p.answers, c.job_key, j.company, j.title, j.url, c.applied_at is not null as sent
       from packs p join cards c on c.id = p.card_id left join jobs j on j.job_key = c.job_key
      where p.card_id = $1 and p.user_id = $2 and c.user_id = $2`, [id, u.id]);
  // a Workday job (experimental): the form cannot be read here, so the pack carries no questions, only the profile
  const workday = !!pack && !pack.form && isWorkdayKey(pack.job_key);
  if ((!pack?.form && !workday) || !pack?.job_key) return Response.json({ error: "no form for this card" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  const header = p?.resume_header ?? {};
  // nothing goes to the extension (which would type the name and attach the file) while the header has no name in
  // Latin letters or no email (P0-3); the apply page shows the prompt to fill it in instead of the button
  if (headerProblem(header)) return Response.json({ error: "header_missing" }, { status: 409, headers: { "Cache-Control": "no-store" } });
  // the PDF only when no line fails the check and it is one page; without it the extension leaves the file to the user
  // the questions under today's rules and profile, with only settled answers: one still being written, or a draft
  // that failed its check against the facts, reaches the extension as a question for the user (app/apply/form-pack.ts)
  const got = await formFor(u.id, id, pack.form, pack.answers);
  const form = got.form ?? pack.form;
  // settled: the questions were just re-worked under today's rules and profile; otherwise the stored list is sent with its profile answers taken off
  const settled = got.reworked;
  const onFile = await factsOnFile(u.id);
  const doc = issuesNow(pack, onFile, p, { skillsIn }).length ? null : await resumeDoc(asKept(pack.resume, asCorrected(onFile), p, { sent: pack.sent }), header);
  const pdf = doc && doc.pages === 1 ? Buffer.from(doc.bytes).toString("base64") : null;
  // the cover letter, only where the form has a file box for one (a Workday form cannot be read here: whenever there is a letter), and only when every
  // line of it holds against the facts as they are now. The resume does not wait for it and it does not wait for the resume
  const cover = got.letter && !got.letter.problem && (workday || form?.questions.some((x) => x.kind === "cover" && !x.value)) ? await coverDoc(got.letter.text, header) : null;
  const files = fileNames(header.name, pack.company);
  // the address the page was opened at (the Host header): the extension drops a link whose origin differs from the page's
  const origin = localOrigin(req);
  await logEvent(u.id, "handoff", { cardId: id });
  noteHandoff(id);
  return Response.json({
    key: pack.job_key.toLowerCase(), card_id: id,
    ats: pack.form ? pack.form.ats : "workday", apply_url: pack.form ? applyUrl(pack.form.ats, pack.form.board, pack.form.job_id) : workdayUrl(pack.url),
    // the country the job is in: "US", another country's name as the posting writes it, or "" when it names none we know
    country: pack.form ? got.country : "",
    company: pack.company, title: pack.title, token: extToken(id, u.id), next_url: `${origin}/apply/next?from=${id}`,
    // where the extension's panel sends the user to change the fixed answers it filled (the settings page's section)
    // (when the only fixed answers on this form are the user's saved ones, "Your answers"; the standard answers' section holds the sponsorship and voluntary ones)
    profile_url: `${origin}/settings#${handoffSettingsHash(form?.questions ?? [])}`,
    pdf, file_name: files.resume,
    ...(cover?.pages === 1 ? { cover_pdf: Buffer.from(cover.bytes).toString("base64"), cover_name: files.cover } : {}),
    // the letter as text, for a Workday box that takes text: any other form's text box is one of the questions
    ...(workday && got.letter && !got.letter.problem ? { cover_text: got.letter.text } : {}),
    questions: form ? forExtension(form.questions, settled) : [],
    ...(workday && p ? { profile: workdayProfile(p, header, mayWork(p.visa_status, p.onboarding), freeToWork(p.visa_status)) } : {}),
  }, { headers: { "Cache-Control": "no-store" } });
}
