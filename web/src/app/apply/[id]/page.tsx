import Link from "next/link";
import { notFound } from "next/navigation";
import { CopyField } from "@/components/CopyField";
import { FormQuestions } from "@/components/FormQuestions";
import { HandToAi } from "@/components/HandToAi";
import { JobDetail } from "@/components/JobDetail";
import { SourceCheck } from "@/components/JobSource";
import { ResumeEditor } from "@/components/ResumeEditor";
import { ResumePreview } from "@/components/ResumePreview";
import { requireUser } from "@/lib/auth";
import { cardView, jobOf, toApply } from "@/lib/cards";
import { applied as appliedList } from "@/lib/cards";
import { applySig, parseRun, runPosition, isReady } from "@/lib/queue";
import { SampleTag } from "@/components/TailorAll";
import { one } from "@/lib/db";
import { getFacts, getProfile } from "@/lib/feed";
import { applyUrl, type Form } from "@/lib/form";
import { pick } from "@/lib/i18n";
import { getT } from "@/lib/locale";
import { readState } from "@/lib/refresh-state";
import { baseProblems, headerProblem } from "@/lib/resume";
import type { Answer, Issue, Resume } from "@/lib/types";
import { applyAuth } from "@/lib/apply-auth";
import { ByNote } from "../ByTag";
import { ExtensionNote } from "../ExtensionNote";
import { formFor } from "../form-pack";
import { AnswersNote, StaleNote } from "../PackNotes";
import { PrepStatus } from "../PrepStatus";
import { isClosed, prepErrorText } from "../prep-text";
import { isWorkdayKey } from "@/lib/workday-pack";
import { ApplyActions } from "./ApplyActions";
import { STAGE } from "@/app/track/track-text";
import type { Stage } from "@/lib/track-core";
import { LiveRefresh } from "../LiveRefresh";

type Pack = { mode: string; resume: Resume; issues: Issue[]; answers: Answer[]; keywords: { jd: string; resume: string }[]; gaps: string[]; version: number; updated_at: string; form: Form | null };

// One job's pack (PRD F13-F15): the tailored resume with what each line rests on, the PDF (blocked while any line
// fails the check), the form answers with copy buttons, and the button to the application page.
export default async function ApplyDetail({ params, searchParams }: PageProps<"/apply/[id]">) {
  const user = await requireUser();
  const { locale, t } = await getT();
  const id = Number((await params).id);
  const c = await cardView(user.id, id);
  if (!c) notFound();
  const sp = await searchParams;
  const run = parseRun(sp.run as string | undefined);
  // inside a queue run: started with "Start applying" (q=1) or carried on by "Submitted, next" (run=...)
  const inRun = run.length > 0 || sp.q === "1";
  const [queue, doneList] = await Promise.all([toApply(user.id), appliedList(user.id)]);
  // "job i of k" while the user works through the ready ones (this one counts when it is ready)
  const place = isReady(c) ? runPosition(queue, id, run) : null;
  const [pack, p, facts, openTask, base, tracked] = await Promise.all([
    one<Pack>("select mode, resume, issues, answers, keywords, gaps, version, updated_at::text, form from packs where card_id = $1 and user_id = $2", [id, user.id]),
    getProfile(user.id), getFacts(user.id),
    // a task already handed to the user's own AI for this job (lib/agent.ts): the page shows its sentence again
    one<{ id: number }>("select id::int from tasks where user_id = $1 and card_id = $2 and kind = 'tailor' and status = 'open'", [user.id, id]),
    one<{ content: Resume & { mode?: string } }>("select content from base_resumes where user_id = $1 order by version desc limit 1", [user.id]),
    // an applied job's stage: changed only on "投递跟进" (/track), the page links there
    one<{ stage: Stage }>("select coalesce(stage, 'applied') as stage from cards where id = $1 and user_id = $2 and applied_at is not null", [id, user.id]),
  ]);
  // not tailored yet and the base resume no longer fits the facts (a fact changed or went since it was written): the
  // job started from the facts as written instead (lib/resume.ts startingResume), and the page says why
  const staleBase = pack?.mode === "no_ai" ? baseProblems(base?.content, facts, p) ?? [] : [];
  // The form as the page shows it: the stored questions under today's rules and profile, with the checked answers
  // of the AI put in (app/apply/form-pack.ts). The name, email, phone and links are read now, not when the pack was made.
  const shown = pack ? await formFor(user.id, id, pack.form, pack.answers) : null;
  const form = shown?.form ?? null, draft = shown?.draft ?? null;
  const j = jobOf(c);
  // the profile changed after this pack was prepared (QA P1-7); said only while there is still something to send
  const stale = c.stale && c.prep === "ready" && !!pack && !c.applied_at && !j.closed;
  const auth = applyAuth(p?.onboarding);
  const header = p?.resume_header ?? {};
  // a resume never leaves (PDF, print, extension) without a name in Latin letters and an email (P0-3)
  const noHeader = headerProblem(header);
  const blocked = !pack || pack.issues.length > 0;
  // the job closed and its text is gone: nothing was prepared and nothing can be (lib/tailor.ts)
  const gone = c.prep === "failed" && isClosed(c.prep_error);
  // the web address the pack was made from may be anything the user pasted: only a web link becomes a link
  const posting = j.url && /^https?:\/\//i.test(j.url) ? j.url : null;
  const applyHref = form ? applyUrl(form.ats, form.board, form.job_id) : posting;
  const sourceOff = !!c.job?.source && (await readState()).extraChoice === "off";

  return (
    <div className="mx-auto max-w-5xl px-4 py-5">
      <LiveRefresh sig={applySig(queue, doneList.length)} />
      <div className="flex items-baseline justify-between gap-3">
        {c.applied_at
          ? <Link href="/track" className="text-sm text-slate-500">← {t("投递跟进", "Applications")}</Link>
          : <Link href="/apply" className="text-sm text-slate-500">← {t("要投的", "To apply")}</Link>}
        {place && <span data-queue-pos className="text-sm text-slate-600">{t(`第 ${place.i} / ${place.k} 份`, `Job ${place.i} of ${place.k}`)}</span>}
      </div>
      {/* phone: the title on its own lines, the buttons below it; from sm up, side by side */}
      <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-4">
        <div className="min-w-0 sm:flex-1">
          <p className="text-sm break-words text-slate-500">{j.company}{c.job?.ats === "sample" && <SampleTag locale={locale} className="ml-2" />}</p>
          <h1 className="text-xl font-semibold break-words">{j.title}</h1>
        </div>
        <ApplyActions id={id} url={applyHref} posting={posting} closed={j.closed || gone} gone={gone} applied={!!c.applied_at} locale={locale} run={run} queued={!c.applied_at && c.prep === "ready"} inRun={inRun} aiReady={c.ai === "review"} auth={auth} answers={c.prep === "ready" && !!pack} account={c.apply_by === "account"}
          hasForm={(!!form || isWorkdayKey(c.job?.job_key)) && c.prep === "ready" && !noHeader && draft?.state !== "running"} canRetry={c.prep !== "running" && !gone} />
      </div>
      {c.job && !c.applied_at && !j.closed && !gone && <SourceCheck job={c.job} locale={locale} />}
      {tracked && (
        <p data-track-stage className="mt-2 text-sm text-slate-600">
          <span className={`rounded px-1.5 py-0.5 ${STAGE[tracked.stage].tone}`}>{t(`现在：${STAGE[tracked.stage].zh}`, `Now: ${STAGE[tracked.stage].en}`)}</span>
          {" · "}<Link href={`/track#job-${id}`} className="text-blue-700 underline">{t("在投递跟进里改 →", "Change it in Applications →")}</Link>
        </p>
      )}
      {c.prep === "ready" && <div className="mt-2 flex flex-wrap items-center gap-2"><PrepStatus id={id} prep={c.prep} locale={locale} ai={c.ai} stalled={c.stalled} refused={c.refused} sample={c.job?.ats === "sample"} /></div>}
      {stale && <StaleNote id={id} locale={locale} />}
      {c.prep === "ready" && !!pack && !c.applied_at && !j.closed && <ByNote by={c.apply_by} sample={c.job?.ats === "sample"} auth={auth} locale={locale} />}
      {c.prep === "ready" && form && !j.closed && auth === "fill" && <ExtensionNote locale={locale} className="mt-3" />}

      {c.prep !== "ready" || !pack ? (
        <div className="mt-6 rounded-lg border border-slate-200 p-6 text-center">
          <PrepStatus id={id} prep={c.prep} error={c.prep_error} locale={locale} sample={c.job?.ats === "sample"} />
          {c.prep === "failed" && c.job?.ats !== "sample" && <p className="mx-auto mt-2 max-w-xl text-sm text-slate-600">{prepErrorText(t, c.prep_error)}</p>}
          {c.prep === "failed" && c.prep_error === "no_facts" && <p className="mt-2 text-sm"><Link href="/profile" className="text-blue-700 underline">{t("去「我的档案」", "Open Profile")}</Link></p>}
          {c.prep === "running" && <p className="mx-auto mt-2 max-w-xl text-sm text-slate-500">{t("一般一两分钟。可以先去看别的岗位，好了这里会自动更新。", "This usually takes a minute or two. You can look at other jobs meanwhile; this page updates by itself.")}</p>}
        </div>
      ) : (
        <div className="mt-5 grid gap-6 lg:grid-cols-[1fr_380px]">
          <div className="min-w-0">
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <h2 className="font-semibold">{t("定制简历", "Tailored resume")}</h2>
              {noHeader ? null : blocked ? (
                <span className="rounded-md bg-slate-200 px-3 py-1.5 text-sm text-slate-500">{t("下载 PDF（先解决下面的问题）", "Download PDF (fix the issues first)")}</span>
              ) : (
                <a href={`/api/cards/${id}/pdf`} className="rounded-md bg-slate-900 px-3 py-1.5 text-sm text-white hover:bg-slate-700">{t("下载 PDF", "Download PDF")}</a>
              )}
            </div>
            {noHeader && (
              <div className="mb-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="status">
                <p className="font-medium">{noHeader === "name"
                  ? t("简历抬头还没有英文姓名，所以现在不能下载，也不能交给插件。", "Your resume header has no name in English letters yet, so the resume cannot be downloaded or handed to the extension.")
                  : t("简历抬头还没有邮箱，所以现在不能下载，也不能交给插件。", "Your resume header has no email yet, so the resume cannot be downloaded or handed to the extension.")}</p>
                <p className="mt-1">{t("招聘方要靠抬头上的姓名和邮箱联系你。填好后回到这里就能下载，不用重新生成。", "Employers reach you by the name and email in the header. Once they are filled in, come back here to download; nothing needs to be made again.")}</p>
                <Link href="/profile#header" className="mt-2 inline-block rounded-md bg-amber-800 px-3 py-1.5 text-white hover:bg-amber-900">{t("去填简历抬头", "Fill in the resume header")}</Link>
              </div>
            )}
            {staleBase.length > 0 && (
              <div className="mb-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" data-testid="stale-base">
                <p className="font-medium">{t("这份没有用你的底稿简历：底稿写好之后，你的事实有改动，底稿里有几处对不上了。",
                  "This resume does not start from your base resume: your facts changed after the base was written, and some of its lines no longer match.")}</p>
                <ul className="mt-1 list-disc pl-5">{staleBase.slice(0, 5).map((x, i) => <li key={i} className="break-words">{x.where && <><b>{x.where}</b>{t("：", ": ")}</>}{pick(locale, x.problem)}</li>)}</ul>
                <p className="mt-2">{t("在 Claude Code、Codex 或 Antigravity 里打开这个项目文件夹，说「开始」，你的 AI 会按现在的事实重写底稿；之后新加的岗位就从新底稿开始。这一份可以直接点下面的「交给你的 AI」按岗位改写。",
                  "Open this project folder in Claude Code, Codex or Antigravity and say \"start\": your AI writes the base again from your facts as they are now, and jobs you add later start from it. For this job, use \"Hand it to your AI\" below.")}</p>
                <Link href="/resume" className="mt-2 inline-block text-amber-900 underline">{t("看底稿简历", "See the base resume")}</Link>
              </div>
            )}
            {pack.mode === "no_ai" && c.job?.ats === "sample" && (
              <p className="mb-3 rounded-md bg-violet-50 p-3 text-sm text-violet-900">{t("样例岗位，只用来熟悉操作，不会生成简历，也不用交给你的 AI。", "This is a sample job, only for practice: no resume is made for it and there is nothing to hand to your AI.")}</p>
            )}
            {pack.mode === "no_ai" && c.job?.ats !== "sample" && (
              <HandToAi locale={locale} cardId={id} taskId={openTask?.id ?? null}
                why={t("这份简历还没有按岗位改写：有底稿简历时用的是底稿，还没有底稿时只是把你的事实原句排进了版式。让你自己的 AI 按这个岗位的 JD 改写，并写好申请表上的文字题。",
                       "This resume is not tailored to the posting yet: it is your base resume, or your facts as written when there is no base resume. Let your own AI tailor it to this job and write the form's written answers.")} />
            )}
            {pack.mode === "agent" && (
              <p className="mb-3 rounded-md bg-emerald-50 p-3 text-sm text-emerald-900">{t("这份由你的 AI 按岗位定制，已按你的事实检查通过。", "Tailored to this job by your AI, and checked against your facts.")}</p>
            )}
            {pack.issues.length > 0 && (
              <div className="mb-3 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">
                <p className="font-medium">{t("下面这些地方需要处理，PDF 暂时不能下载：", "These need attention, so the PDF cannot be downloaded yet:")}</p>
                <ul className="mt-1 list-disc pl-5">{pack.issues.map((x, i) => <li key={i} className="break-words">{x.where && <><b>{x.where}</b>{t("：", ": ")}</>}{pick(locale, x.problem)}</li>)}</ul>
                <p className="mt-2">{t("如果是真的但档案里没写，到「我的档案」里补上这条事实；然后点上面的「重新生成」。", "If a line is true but missing from your profile, add that fact there; then press Regenerate above.")}</p>
              </div>
            )}
            <ResumePreview resume={pack.resume} header={header} facts={facts} locale={locale} />
            <ResumeEditor locale={locale} cardId={id} resume={pack.resume} />
            {(pack.keywords.length > 0 || pack.gaps.length > 0) && (
              <div className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
                {pack.keywords.length > 0 && (
                  <div>
                    <p className="font-medium">{t("JD 要求 → 你的经历", "Posting asks → your words")}</p>
                    <ul className="mt-1 space-y-0.5 text-slate-700">{pack.keywords.map((k, i) => <li key={i}>{k.jd} → {k.resume}</li>)}</ul>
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
          <div>
            {form && (
              <FormQuestions form={form} cardId={id} locale={locale} pdfReady={!blocked && !noHeader} visa={p?.visa_status ?? null}>
                {draft && draft.state !== "done" && <AnswersNote id={id} state={draft.state} error={draft.error} locale={locale} />}
              </FormQuestions>
            )}
            <details open={!form} className={form ? "mt-5" : ""}>
              <summary className={form ? "cursor-pointer text-sm text-slate-600" : "list-none font-semibold"}>
                {form ? t("常用答案（表上没有的也可能用到）", "Common answers") : t("申请表答案", "Form answers")}
              </summary>
              {!form && <p className="text-xs text-slate-500">{t("每一项点「复制」就进剪贴板。", "Tap Copy on any line.")}</p>}
              <div className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200 px-3">
                {(shown?.answers ?? pack.answers).map((a) => (
                  <CopyField key={`${a.key}-${a.value}`} label={pick(locale, a.label)} value={a.value} note={a.note ? pick(locale, a.note) : undefined}
                    locale={locale} cardId={id} field={a.key} multiline={a.key.startsWith("why_")} />
                ))}
              </div>
            </details>
          </div>
        </div>
      )}

      <details className="mt-8 rounded-lg border border-slate-200 p-4">
        <summary className="cursor-pointer text-sm text-slate-600">{t("岗位信息", "About the job")}</summary>
        <div className="mt-3"><JobDetail job={c.job} custom={c.custom} score={c.score} reason={c.reason} locale={locale} applied={!!c.applied_at} sourceOff={sourceOff} /></div>
      </details>
    </div>
  );
}
