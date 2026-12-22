import { onlyToLook } from "@/components/stage-text";
import { getUser } from "@/lib/auth";
import { one } from "@/lib/db";
import { STALE_PACK } from "@/lib/cards";
import { logEvent } from "@/lib/events";
import { factsOnFile, getProfile, stamp } from "@/lib/feed";
import { getT } from "@/lib/locale";
import { resumeDoc } from "@/lib/pdf";
import { asCorrected, asKept, headerProblem, issuesNow } from "@/lib/resume";
import type { Issue, Resume } from "@/lib/types";
import { skillsIn } from "@/lib/vocab";

// The apply page does not offer the download in any of these states; this is what a direct request gets. The body
// is for a person who typed the address, in their interface language: what happened, where to go. The code is for programs.
async function refuse(id: number, error: string, zh: string, en: string, href: string) {
  const { locale, t } = await getT();
  const page = `<!doctype html><html lang="${locale === "en" ? "en" : "zh-CN"}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${t("简历", "Resume")}</title>
<body style="font-family: system-ui, sans-serif; max-width: 32rem; margin: 3rem auto; padding: 0 1rem; line-height: 1.6">
<p>${t(zh, en)}</p><p><a href="${href}">${t("返回", "Go back")}</a></p></body></html>`;
  return new Response(page, { status: 409, headers: { "Content-Type": "text/html; charset=utf-8", "X-Error": error, "Cache-Control": "no-store" } });
}

// The tailored resume as a PDF. Refused (409) while the pack has any issue (PRD F13: invented content cannot be
// downloaded; a resume over one page is an issue too), and while the header has no name in Latin letters or no
// email: a resume never leaves headed by a placeholder or without a way to reach its owner (P0-3).
export async function GET(_req: Request, ctx: RouteContext<"/api/cards/[id]/pdf">) {
  const u = await getUser();
  const id = Number((await ctx.params).id);
  const pack = Number.isInteger(id) ? await one<{ mode: string; resume: Resume; issues: Issue[]; stale: boolean; at: string; company: string | null; sent: boolean }>(
    `select p.mode, p.resume, p.issues, (${STALE_PACK}) as stale, ${stamp("p.updated_at")} as at, coalesce(j.company, c.custom->>'company') as company, c.applied_at is not null as sent
       from packs p join cards c on c.id = p.card_id left join jobs j on j.job_key = c.job_key
      where p.card_id = $1 and p.user_id = $2 and c.user_id = $2`, [id, u.id]) : null;
  if (!pack) return new Response(null, { status: 303, headers: { Location: "/apply" } });
  const [p, onFile] = await Promise.all([getProfile(u.id), factsOnFile(u.id)]);
  if (headerProblem(p?.resume_header))
    return refuse(id, "header_missing", "简历抬头还缺英文姓名或邮箱，所以现在不能下载。请先到「我的档案」里填好，再回来下载。",
      "Your resume header has no name in English letters or no email yet, so the resume cannot be downloaded. Add them in your profile, then come back.", "/profile#header");
  // against the facts as they are now: a number the user has corrected since does not leave on an older resume
  const wrong = issuesNow(pack, onFile, p, { skillsIn });
  if (onlyToLook(wrong))
    return refuse(id, "issues", "你改过几条经历，这份简历里依据它们的几句要先核对，所以现在不能下载。回到这个岗位：还对就点【这句还对】，不对就改掉或重新写。",
      "You changed some of your experience, and the lines of this resume that rest on it have to be checked first, so it cannot be downloaded yet. Go back to the job: press \"Still right\" where a line is, and change or rewrite it where it is not.", `/apply/${id}`);
  if (wrong.some((x) => x.where) && (pack.stale || pack.mode !== "agent"))
    return refuse(id, "issues", `这份简历有几处和你现在的事实对不上，所以不能下载。${pack.mode === "agent" ? "你的档案改过了：回到这份申请，点【重新定制】。" : "回到这个岗位，点【定制材料】，会按你现在的事实重新写。"}`,
      `Some lines of this resume do not match your facts as they are now, so it cannot be downloaded. ${pack.mode === "agent" ? "Your profile changed: go back to the application and press \"Tailor again\"." : "Go back to the job and press \"Tailor materials\": it is then written from your facts as they are now."}`, `/apply/${id}`);
  if (wrong.length)
    return refuse(id, "issues", "这份简历里有几处和你的事实对不上，所以现在不能下载。请回到这份申请，按页面上的提示处理。",
      "Some lines of this resume are not backed by your facts, so it cannot be downloaded. Go back to the application and follow the note there.", `/apply/${id}`);
  const { bytes, pages } = await resumeDoc(asKept(pack.resume, asCorrected(onFile), p, { sent: pack.sent }), p?.resume_header ?? {});
  if (pages > 1)
    return refuse(id, "too_long", "这份简历超过了一页，所以现在不能下载。请回到这份申请，点「重新生成」。",
      "This resume is longer than one page, so it cannot be downloaded. Go back to the application and make it again.", `/apply/${id}`);
  await logEvent(u.id, "download", { cardId: id });
  const who = (p?.resume_header?.name || "Resume").replace(/[^A-Za-z0-9]+/g, "");
  const co = (pack.company ?? "").replace(/[^A-Za-z0-9]+/g, "");
  return new Response(Buffer.from(bytes), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${who}_Resume${co ? "_" + co : ""}.pdf"` },
  });
}
