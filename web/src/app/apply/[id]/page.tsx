import Link from "next/link";
import { notFound } from "next/navigation";
import { companyWord, realCompany } from "@/components/company";
import { nowLine, onlyToLook, reasonWord, whereWord, type Refused } from "@/components/stage-text";
import { agreedLines, markIssues, WRONG_FIRST } from "@/components/bullets";
import { CopyField } from "@/components/CopyField";
import { CoverLetter } from "@/components/CoverLetter";
import { FormQuestions, toLook, toLookAt } from "@/components/FormQuestions";
import { JobDetail } from "@/components/JobDetail";
import { SourceCheck } from "@/components/JobSource";
import { ResumeEditor } from "@/components/ResumeEditor";
import { ResumePreview } from "@/components/ResumePreview";
import { box, btn, focusRing, link, page } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { cardView, jobOf, toApply } from "@/lib/cards";
import { applied as appliedList } from "@/lib/cards";
import { applySig, parseRun, runPosition, isReady } from "@/lib/queue";
import { SampleTag } from "@/components/TailorAll";
import { one } from "@/lib/db";
import { factsOnFile, getProfile, stamp } from "@/lib/feed";
import { applyUrl, type Form } from "@/lib/form";
import { pick } from "@/lib/i18n";
import { getT } from "@/lib/locale";
import { quotaOf } from "@/lib/quota";
import { readState } from "@/lib/refresh-state";
import { baseKept, latestBase } from "@/lib/base";
import { DateGaps } from "@/app/profile/DateGaps";
import { asCorrected, asKept, educationGaps, headerProblem, issuesNow } from "@/lib/resume";
import { skillsIn } from "@/lib/vocab";
import { aiTools } from "@/lib/tailor-run";
import type { Answer, Issue, Resume } from "@/lib/types";
import { applyAuth } from "@/lib/apply-auth";
import { COVER_KEY } from "@/lib/cover";
import { isWorkdayKey } from "@/lib/workday-pack";
import { needsOf, needsText } from "@/lib/needs";
import { formFor } from "../form-pack";
import { AnswersNote } from "../PackNotes";
import { ApplyActions } from "./ApplyActions";
import { AppliedAnyway, TailorCard } from "./TailorCard";
import { STAGE } from "@/app/track/track-text";
import type { Stage } from "@/lib/track-core";
import { JustKept, KeptList, StillRight } from "@/components/StillRight";
import { LOOK_FIRST, ToCheck } from "@/components/ToCheck";
import { WrongList } from "@/components/WrongList";
import { LiveRefresh } from "../LiveRefresh";
import { LookTag } from "../LookTag";

type Pack = { mode: string; resume: Resume; issues: Issue[]; answers: Answer[]; keywords: { jd: string; resume: string }[]; gaps: string[]; version: number; at: string; form: Form | null };

// One job's own page (PRD F13-F15). Materials the user's AI wrote and the check passed: the resume with what each line
// rests on, the PDF (blocked while any line fails the check), the form answers with copy buttons, and the ways to apply.
// Until then: where the tailoring stands, the job itself, and, folded away, the version that was not tailored.
export default async function ApplyDetail({ params, searchParams }: PageProps<"/apply/[id]">) {
  const user = await requireUser();
  const { locale, t } = await getT();
  const id = Number((await params).id);
  const c = Number.isInteger(id) ? await cardView(user.id, id) : null;
  if (!c) notFound();
  const sp = await searchParams;
  const run = parseRun(sp.run as string | undefined);
  // going through the finished jobs: started with "one at a time" (q=1) or carried on by "Submitted, next" (run=...)
  const inRun = run.length > 0 || sp.q === "1";
  const [queue, doneList, quota, ai] = await Promise.all([toApply(user.id), appliedList(user.id), quotaOf(user.id), aiTools(user.id)]);
  // "job i of k" while the user works through the ready ones (this one counts when it is ready)
  const place = inRun && isReady(c) ? runPosition(queue, id, run) : null;
  const [stored, p, onFile, refused, base, tracked] = await Promise.all([
    one<Pack>(`select mode, resume, issues, answers, keywords, gaps, version, ${stamp("updated_at")} as at, form from packs where card_id = $1 and user_id = $2`, [id, user.id]),
    getProfile(user.id), factsOnFile(user.id),
    // what the last draft was refused for, when that is why the tailoring ended
    c.auto?.error === "check_failed" ? one<{ last_error: unknown }>("select last_error from tasks where user_id = $1 and card_id = $2 and kind = 'tailor' and status = 'open'", [user.id, id]) : null,
    latestBase(user.id),
    // an applied job's stage: changed only on "投递跟进" (/track), the page links there
    one<{ stage: Stage }>("select coalesce(stage, 'applied') as stage from cards where id = $1 and user_id = $2 and applied_at is not null", [id, user.id]),
  ]);
  // an applied job shows what was handed in: no month is added to it (lib/resume.ts asKept)
  const facts = asCorrected(onFile), pack = stored && { ...stored, resume: asKept(stored.resume, facts, p, { sent: !!c.applied_at }) };
  const j = jobOf(c);
  const applied = !!c.applied_at, sample = c.job?.ats === "sample";
  const written = pack?.mode === "agent";
  const closed = j.closed || c.stage === "closed";
  // not tailored yet, and the facts changed between the base resume and this: the job started from the facts as written
  // instead (lib/base.ts baseToStartFrom), and the page says why. null: nothing to say
  const staleBase = pack?.mode === "no_ai" && !c.stale && base?.stale && base.content.mode === "agent" ? issuesNow(baseKept(base), onFile, p) : null;
  // The form as the page shows it: the stored questions under today's rules and profile, with the checked answers
  // of the AI put in (app/apply/form-pack.ts). The name, email, phone and links are read now, not when the pack was made.
  const shown = pack ? await formFor(user.id, id, pack.form, pack.answers) : null;
  const form = shown?.form ?? null, draft = shown?.draft ?? null;
  const header = p?.resume_header ?? {};
  // a resume never leaves (PDF, print, extension) without a name in Latin letters and an email (P0-3)
  const noHeader = headerProblem(header);
  // an older one is checked again, line by line, against the facts as they are now
  const again = (resume: Resume) => (pack ? issuesNow({ ...pack, resume, stale: c.stale }, onFile, p, { skillsIn }) : []);
  const issues = pack ? again(pack.resume) : [], blocked = !pack || issues.length > 0;
  // the profile changed and every line and answer still holds: nothing has to be done
  const fits = !blocked && !shown?.outdated;
  // the web address the pack was made from may be anything the user pasted: only a web link becomes a link
  const posting = j.url && /^https?:\/\//i.test(j.url) ? j.url : null;
  // a job from outside data (the big-company jobs) that the user has since switched off: it is not updated any more (JobSource.tsx)
  const sourceOff = !!c.job?.source && (await readState()).extraChoice === "off";
  const job = { cardId: id, jobKey: c.job_key, stage: c.stage, auto: c.auto, chat: c.chat, saved: c.decision === "saved" || c.stage === "idle" || !!c.saved_at, closed, company: realCompany(j.company), title: j.title ?? "", posting };
  // what this application asks for (lib/needs.ts), worked out before anything is written: the page says it, and shows nothing else
  const jd = (c.job ? (await one<{ jd_text: string | null }>("select jd_text from jobs where job_key = $1", [c.job.job_key]))?.jd_text : c.custom?.jd_text) ?? "";
  const coverQ = form?.questions.find((x) => x.source === "cover" || x.hint?.code === "cover_none");
  const needs = pack ? needsOf({ formRead: !!pack.form, formCover: !!coverQ, coverRequired: coverQ?.required, workday: isWorkdayKey(c.job_key), posting: jd,
    fileLabels: (form?.questions ?? []).filter((x) => x.type === "file").map((x) => x.label) }) : null;
  const needLine = needs && needsText(needs, (form?.questions ?? []).filter((x) => x.kind === "ai").length, locale !== "en", !c.job);
  // a pack made before the list came first may still hold the two places for answers of our own where the form asks its own questions: an
  // empty one is not shown (one already written stays until the job is tailored again, which leaves them out)
  const all = (shown?.answers ?? pack?.answers ?? []).filter((a) => needs?.why_answers !== false || !a.key.startsWith("why_") || !!a.value);
  // the cover letter has a place of its own on the page; shown when one was written, or when the application asks for one
  const answers = all.filter((a) => a.key !== COVER_KEY), letter = all.find((a) => a.key === COVER_KEY);
  const hasLetter = !!letter?.value || (written && !!needs?.cover_letter);
  // materials made before keywords were checked may name a word of the posting with nothing of the user's beside it
  const keywords = (pack?.keywords ?? []).filter((k) => k.jd?.trim() && k.resume?.trim());
  const inForm = toLookAt(form), look = written && !applied ? answers.filter(toLook).length + inForm : 0;
  // the first of them on the page: the form's questions stand above the common answers
  const lookFirst = inForm ? null : answers.find(toLook)?.key;
  const problems = pack ? markIssues(pack.resume, issues, again) : [], agreed = pack ? agreedLines(pack.resume, issues) : [], maybe = onlyToLook(issues), confirmUrl = `/api/cards/${id}/confirm`;
  const rewrite = written ? t("点【重新定制】，会按你现在的事实重新写一份", "press \"Tailor again\": it is then written from your facts as they are now") : t("点【定制材料】，会按你现在的事实重新写一份", "press \"Tailor materials\": it is then written from your facts as they are now");
  const name = (
    <>
      <p className="text-sm break-words text-slate-600">{companyWord(t, j.company)}{sample && <SampleTag locale={locale} className="ml-2" />}</p>
      <h1 className="text-xl font-semibold break-words">{j.title}</h1>
      {look > 0 && <p className="mt-1"><LookTag locale={locale} cardId={id} n={look} here /></p>}
    </>
  );
  const back = applied ? { href: "/track", text: t("投递跟进", "Applications") } : c.stage === "saved" || c.stage === "idle" ? { href: "/saved", text: t("收藏夹", "Saved jobs") } : !c.stage ? { href: "/library", text: t("岗位库", "Job library") } : { href: "/apply", text: t("等待投递", "Ready to apply") };

  const needsBox = needLine && !applied && !closed && (
    <div data-needs className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
      <p><span className="font-medium text-slate-900">{needLine.title}</span>{needLine.has}</p>
      {/* the one thing here the user has to do: it stands out */}
      {needLine.also && <p data-needs-also className="mt-1.5 font-medium text-amber-800">{needLine.also}</p>}
      {needLine.note && <p className="mt-1 text-slate-600">{needLine.note}</p>}
    </div>
  );
  const materials = pack && (
    <div className="mt-5 grid gap-6 lg:grid-cols-[1fr_380px]">
      <div className="min-w-0">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <h2 className="font-semibold">{written ? t("定制简历", "Tailored resume") : t("没定制的简历", "Resume, not tailored")}</h2>
          {noHeader ? null : blocked ? (
            <span className="rounded-md bg-slate-100 px-3 py-1.5 text-sm text-slate-600">{t("下载 PDF（先解决下面的问题）", "Download PDF (fix the issues first)")}</span>
          ) : (
            <a href={`/api/cards/${id}/pdf`} className={btn.secondarySm}>{t("下载 PDF", "Download PDF")}</a>
          )}
        </div>
        {noHeader && (
          <div className={`mb-3 ${box.attention}`} role="status">
            <p className="font-medium">{noHeader === "name"
              ? t("简历抬头还没有英文姓名，所以现在不能下载，也不能交给插件。", "Your resume header has no name in English letters yet, so the resume cannot be downloaded or handed to the extension.")
              : t("简历抬头还没有邮箱，所以现在不能下载，也不能交给插件。", "Your resume header has no email yet, so the resume cannot be downloaded or handed to the extension.")}</p>
            <p className="mt-1">{t("招聘方要靠抬头上的姓名和邮箱联系你。填好后回到这里就能下载，不用重新定制。", "Employers reach you by the name and email in the header. Once they are filled in, come back here to download; nothing needs to be tailored again.")}</p>
            <Link href="/profile#header" className={`mt-2 ${btn.secondarySm}`}>{t("去填简历抬头", "Fill in the resume header")}</Link>
          </div>
        )}
        {staleBase && (
          <div className={`mb-3 ${box.attention}`} data-testid="stale-base">
            <p className="font-medium">{staleBase.length ? t("这份没有用你的底稿简历：底稿写好之后，你的事实有改动，底稿里有几处要核对或改掉。",
              "This resume does not start from your base resume: your facts changed after the base was written, and some of its lines have to be checked or changed.")
              : t("这份没有用你的底稿简历：底稿写好之后，你的事实有改动。", "This resume does not start from your base resume: your facts changed after the base was written.")}</p>
            <ul className="mt-1 list-disc pl-5">{staleBase.slice(0, 5).map((x, i) => <li key={i} className="break-words">{x.where && <><b>{whereWord(t, x.where)}</b>{t("：", ": ")}</>}{reasonWord(t, x.problem)}</li>)}</ul>
            <p className="mt-2">{t("不影响【定制材料】，它会按现在的事实写。想更新底稿：在 Claude Code、Codex 或 Antigravity 里打开这个项目文件夹，说「开始」。", "This does not affect \"Tailor materials\": it writes from your facts as they are now. To bring the base up to date, open this project folder in Claude Code, Codex or Antigravity and say \"start\".")} <Link href="/profile#resume" className="underline">{t("看底稿简历", "See the base resume")}</Link></p>
          </div>
        )}
        {pack.mode === "no_ai" && !sample && (
          <p className="mb-3 text-sm text-slate-600">{t("这份没有按岗位改写：有底稿简历时用的是底稿，还没有底稿时只是把你的事实原句排进了版式。", "This is not tailored to the posting: it is your base resume, or your facts as written when there is no base resume.")}</p>
        )}
        {written && !blocked && !c.stale && (
          <p className="mb-3 text-sm text-emerald-800">{t("这份由你的 AI 按岗位定制，已按你的事实检查通过。", "Tailored to this job by your AI, and checked against your facts.")}</p>
        )}
        {problems.length > 0 && (
          <div id="issues" className={`mb-3 scroll-mt-20 ${box.error}`}>
            {!problems.some((x) => x.at) && <span id={WRONG_FIRST} className="scroll-mt-20" />}
            <p className="font-medium">{maybe ? t("你的档案改过了，下面这几句请核对，核对完 PDF 才能下载：", "Your profile changed. Please check these lines; the PDF can be downloaded once you have:")
              : c.stale ? t("你的档案改过了，下面这些地方和现在的事实对不上，所以 PDF 不能下载：", "Your profile changed, and these no longer match your facts, so the PDF cannot be downloaded:")
              : t("下面这些地方需要处理，PDF 暂时不能下载：", "These need attention, so the PDF cannot be downloaded yet:")}</p>
            <WrongList locale={locale} list={problems} url={confirmUrl} />
            <p className="mt-2">{maybe ? t(`还对就点【这句还对】，不花额度。不对就在下面自己改掉，或者${rewrite}。`, `If a line is still right, press "Still right"; it costs nothing. If it is not, change it below yourself, or ${rewrite}.`)
              : !written ? t("点【定制材料】，会按你现在的事实重新写一份。也可以在下面自己改掉这几句。", "Press \"Tailor materials\": it is then written from your facts as they are now. Or change those lines below yourself.")
              : c.stale ? t("点【重新定制】，会按你现在的事实重新写一份。也可以在下面自己改掉这几句。", "Press \"Tailor again\": it is then written from your facts as they are now. Or change those lines below yourself.")
              : t("在下面改掉这几句就行。如果是真的但档案里没写，先到「我的档案」里补上这条事实，再点【重新定制】。", "Change those lines below. If a line is true but missing from your profile, add that fact there first, then press \"Tailor again\".")}</p>
          </div>
        )}
        <KeptList locale={locale} url={confirmUrl} list={agreed} />
        {!applied && <DateGaps locale={locale} gaps={educationGaps(pack.resume, facts)} job={written ? job : undefined} />}
        <ResumePreview resume={pack.resume} header={header} facts={facts} locale={locale} wrong={problems} />
        <ResumeEditor locale={locale} cardId={id} resume={pack.resume} written={pack.at} problems={problems} agreed={agreed} />
        {(keywords.length > 0 || pack.gaps.length > 0) && (
          <div className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
            {keywords.length > 0 && (
              <div data-keywords>
                <p className="font-medium">{t("JD 要求 → 你的经历", "Posting asks → your words")}</p>
                <ul className="mt-1 space-y-0.5 text-slate-700">{keywords.map((k, i) => <li key={i}>{k.jd} → {k.resume}</li>)}</ul>
              </div>
            )}
            {pack.gaps.length > 0 && (
              <div>
                <p className="font-medium">{t("缺口（没写进简历）", "Gaps (left out)")}</p>
                <ul className="mt-1 list-disc pl-5 text-slate-700">{pack.gaps.map((g, i) => <li key={i}>{g}</li>)}</ul>
              </div>
            )}
          </div>
        )}
      </div>
      <div id="answers" className="min-w-0 scroll-mt-20">
        {form && (
          <FormQuestions form={form} cardId={id} locale={locale} pdfReady={!blocked && !noHeader} visa={p?.visa_status ?? null}>
            {written && draft && draft.state !== "done" && <AnswersNote id={id} state={draft.state} error={draft.error} locale={locale} />}
          </FormQuestions>
        )}
        {hasLetter && <CoverLetter locale={locale} cardId={id} body={letter?.value ?? ""} name={header.name ?? ""} problem={letter?.blocked} noHeader={!!noHeader}
          note={letter?.note && !letter.blocked ? pick(locale, letter.note) : undefined} now={letter?.now ? nowLine(t, letter.now) : undefined} confirm={letter?.confirm} agreed={letter?.agreed && !letter.now ? letter.agreed.by : undefined} />}
        {/* folded away when there is a form, unless one of them has to be looked at */}
        <details data-common open={!form || answers.some((a) => toLook(a) || a.agreed)} className={form ? "mt-5" : ""}>
          {/* as high as the resume's title row beside it (its 32px "Download PDF"), so the two titles stand on one line */}
          <summary className={form ? "cursor-pointer text-sm text-slate-600" : `flex list-none items-center font-semibold ${noHeader ? "" : "min-h-8"}`}>
            {form ? t("常用答案（表上没有的也可能用到）", "Common answers") : t("申请表答案", "Form answers")}
          </summary>
          {!form && <p className="text-xs text-slate-500">{t("每一项点「复制」就进剪贴板。", "Tap Copy on any line.")}</p>}
          <div className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200 px-3">
            {answers.map((a) => {
              const look = toLook(a), note = a.note ? pick(locale, a.note) : undefined;
              const field = <CopyField key={`${a.key}-${a.value}`} label={pick(locale, a.label)} value={a.value} note={look ? undefined : note}
                locale={locale} cardId={id} field={a.key} line={a.key} multiline={a.key.startsWith("why_")} />;
              const kept = a.agreed && !a.now && <JustKept locale={locale} url={confirmUrl} by={a.agreed.by} about={pick(locale, a.label)} />;
              const why = look ? <>{note ?? t("请核对。", "Please check.")}{a.now && <span data-fact-now className="block">{nowLine(t, a.now)}</span>}{a.confirm && <StillRight locale={locale} url={confirmUrl} confirm={a.confirm} about={pick(locale, a.label)} copied />}{kept}</> : kept;
              return <ToCheck key={`${a.key}-${a.value}`} id={a.key === lookFirst ? LOOK_FIRST : undefined} kind={look ? "ai" : undefined} why={why}>{field}</ToCheck>;
            })}
          </div>
        </details>
      </div>
    </div>
  );

  return (
    <div className={page.work}>
      <LiveRefresh sig={applySig(queue, doneList.length)} />
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <Link href={back.href} className={`inline-flex min-h-10 items-center rounded-sm text-sm text-slate-600 hover:underline sm:min-h-0 ${focusRing}`}>← {back.text}</Link>
        {place && <span data-queue-pos className="text-sm text-slate-600">{t(`第 ${place.i} / ${place.k} 份`, `Job ${place.i} of ${place.k}`)}</span>}
      </div>
      {written ? (
        <ApplyActions key={c.stage === "ready" ? "ready" : "other"} locale={locale} quota={quota} ai={ai.tool?.name ?? null} run={run} inRun={inRun} applied={applied} stale={c.stale} fits={fits}
          job={{ ...job, id, made: true, form: form ? applyUrl(form.ats, form.board, form.job_id) : null, by: c.apply_by ?? "other", auth: applyAuth(p?.onboarding), sample, issues: issues.length > 0, noHeader: !!noHeader }}>{name}</ApplyActions>
      ) : name}
      {/* a job from outside data: "check the company site first", before materials are written for it or the form is opened */}
      {c.job && !applied && !closed && <SourceCheck job={c.job} locale={locale} />}
      {tracked && (
        <p data-track-stage className="mt-2 text-sm text-slate-600">
          <span className={`rounded px-1.5 py-0.5 ${STAGE[tracked.stage].tone}`}>{t(`现在：${STAGE[tracked.stage].zh}`, `Now: ${STAGE[tracked.stage].en}`)}</span>
          {" · "}<Link href={`/track#job-${id}`} className={link}>{t("在投递跟进里改 →", "Change it in Applications →")}</Link>
        </p>
      )}
      {needsBox}
      {written ? materials : (
        <>
          {!applied && <TailorCard locale={locale} job={job} quota={quota} ai={ai.tool?.name ?? null} sample={sample} problems={Array.isArray(refused?.last_error) ? (refused.last_error as Refused[]) : []} />}
          {pack && (
            <details className="mt-6 rounded-lg border border-slate-200 p-4" data-untailored open={applied}>
              <summary className={`cursor-pointer rounded-sm text-sm text-slate-600 ${focusRing}`}>{t("先用没定制的版本", "Use the version that is not tailored")}</summary>
              {(applied || c.decision === "want" || c.decision === "saved") && (
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600">{!applied && t("自己去官网投了这一版？", "Sent this version on the company's site?")} <AppliedAnyway locale={locale} id={id} applied={applied} name={job.company || job.title} /></div>
              )}
              {materials}
            </details>
          )}
        </>
      )}

      <details className="mt-8 rounded-lg border border-slate-200 p-4" open={!written && !applied}>
        <summary className={`cursor-pointer rounded-sm text-sm text-slate-600 ${focusRing}`}>{t("岗位信息", "About the job")}</summary>
        <div className="mt-3"><JobDetail job={c.job} custom={c.custom} score={c.score} reason={c.reason} locale={locale} applied={applied} sourceOff={sourceOff} /></div>
      </details>
    </div>
  );
}
