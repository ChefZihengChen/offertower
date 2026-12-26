import Link from "next/link";
import { hintNote, hintText } from "@/app/apply/prep-text";
import { CopyField } from "@/components/CopyField";
import { nowLine } from "@/components/stage-text";
import { JustKept, StillRight } from "@/components/StillRight";
import { LOOK_FIRST, ToCheck } from "@/components/ToCheck";
import { mineCount, type Form, type Question } from "@/lib/form";
import { tFor, type Locale } from "@/lib/i18n";
import type { Answer } from "@/lib/types";

// The job's own application form, question by question in the form's order, with what to put in each (the fallback
// when the browser extension is not there: copy line by line). Work authorization, sponsorship and the voluntary
// questions are answered from the profile's fixed answers and marked in yellow to be checked, and so is what the
// AI chose or wrote; agreements are the user's:
// marked, never answered. So is everything the fixed rules could not settle for certain (lib/form.ts): each
// such row says why in a sentence. visa: the profile's status, named in the note beside an answer that rests on it.
// children: the state of the AI's answers (app/apply/PackNotes.tsx), shown above the list.
export function FormQuestions({ form, cardId, locale, pdfReady, visa = null, children }: {
  form: Form; cardId: number; locale: Locale; pdfReady: boolean; visa?: string | null; children?: React.ReactNode }) {
  const t = tFor(locale);
  const shown = form.questions.filter((x) => x.kind !== "skip");
  const skipped = form.questions.filter((x) => x.kind === "skip");
  // every required question the user must answer is counted (a required personal-information question too: the form cannot be sent without it);
  // an optional voluntary one is not
  const mine = mineCount(shown);
  const check = shown.filter((x) => x.check && x.value).length;
  const first = shown.find(lookAtFirst);
  return (
    <div>
      <h2 className="font-semibold">{t(`申请表上的 ${shown.length} 个问题`, `The form's ${shown.length} questions`)}</h2>
      <p className="text-xs text-slate-500">
        {t("按申请表的顺序排好，逐项复制。", "In the form's order; copy each one.")}
        {(mine > 0 || check > 0) && " "}
        {mine > 0 && t(`标红的 ${mine} 项要你自己答${check > 0 ? "，" : "。"}`, `${mine} in red ${mine === 1 ? "is" : "are"} yours to answer.${check > 0 ? " " : ""}`)}
        {check > 0 && t(`标黄的 ${check} 项已替你答好，请核对。`, `${check} in yellow ${check === 1 ? "is" : "are"} answered for you: please check ${check === 1 ? "it" : "them"}.`)}
      </p>
      {children}
      <div className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200 px-3">
        {shown.map((x, i) => <Row key={`${x.id}-${i}-${x.kind}-${x.value.length}`} x={x} id={x === first ? LOOK_FIRST : undefined} cardId={cardId} locale={locale} pdfReady={pdfReady} visa={visa} />)}
      </div>
      {skipped.length > 0 && (
        <details className="mt-2 text-xs text-slate-500">
          <summary className="cursor-pointer">{t(`另有 ${skipped.length} 项选填，可以不填`, `${skipped.length} optional fields can stay empty`)}</summary>
          <ul className="mt-1 list-disc pl-5">{skipped.map((x, i) => <li key={i}>{x.label}</li>)}</ul>
        </details>
      )}
    </div>
  );
}

/** Why a question was left to the user that rests on their saved answers (Settings, "你的答案"; app/apply/prep-text.ts words each one). */
const MEMORY_HINTS = new Set(["salary_self", "memory_expired", "memory_option", "memory_both", "memory_shift", "memory_salary_period", "memory_salary_box", "salary_rule_floor"]);

/** Voluntary, required, and no option matches the profile: the user has to choose one. */
const needsPick = (x: Question) => x.kind === "user" && x.required && x.hint?.code === "voluntary_option";

/** An answer the AI did not get right, so that it is the user's own words, or one that rests on a fact the user changed since: counted in
 *  "有 N 条答案要先看一眼". */
const lookAtFirst = (x: Question) => (!!x.value && x.hint?.code === "fallback") || (!!x.draft && !!x.hint?.confirm);
export const toLookAt = (form: Form | null) => (form?.questions ?? []).filter(lookAtFirst).length;
/** One of the common answers the user has to read before using it (lib/types.ts Answer.check): yellow on the job's page, counted there too. */
export const toLook = (a: Answer) => !!a.check && !!a.value;

function Row({ x, id, cardId, locale, pdfReady, visa }: { x: Question; id?: string; cardId: number; locale: Locale; pdfReady: boolean; visa: string | null }) {
  const t = tFor(locale);
  const req = x.required ? <span className="text-rose-600"> *</span> : null;
  if (x.kind === "resume")
    return (
      <div className="flex items-center gap-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-slate-500">{x.label}{req}</p>
          <p className="mt-0.5 text-sm">{t("上传这份定制简历的 PDF", "Upload this tailored resume as PDF")}</p>
        </div>
        {pdfReady && <a href={`/api/cards/${cardId}/pdf`} className="shrink-0 rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">{t("下载", "Download")}</a>}
      </div>
    );
  if (x.kind === "cover" && !x.value)
    return (
      <div className="flex items-center gap-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-slate-500">{x.label}{req}</p>
          <p className="mt-0.5 text-sm">{t("上传下面这封求职信的 PDF", "Upload the cover letter below as PDF")}</p>
        </div>
        <a href={`/api/cards/${cardId}/cover`} className="shrink-0 rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">{t("下载", "Download")}</a>
      </div>
    );
  if (x.kind === "user" || x.kind === "consent") {
    const pickOne = needsPick(x), noMatch = x.hint?.code === "voluntary_option";
    // only an optional question is "voluntary": a required one (Nationality, Place of birth ...) has to be answered, whatever its section
    const voluntary = !pickOne && !x.required && (noMatch || x.section === "EEO" || x.section === "Demographic");
    // a signature or date box has nothing to tick: it gets its own sentence; a box or list that is an agreement keeps the reading one
    const signBox = x.kind === "consent" && x.options.length === 0 && x.type !== "checkbox";
    const tag = pickOne ? t("这题必填，但选项里没有和你档案对得上的，请你自己选。", "Required, but no option matches your profile: please choose.")
      : noMatch && !x.required ? t("自愿题，选项里没有和你档案对得上的，可以不填。", "Voluntary. No option matches your profile; it can stay empty.")
      : signBox ? t("签名和日期请你本人填。", "Please sign and date this yourself.")
      : x.kind === "consent" ? t("条款：请自己读完再决定是否勾选", "An agreement: read it and decide yourself")
      : x.required && (noMatch || x.section === "EEO" || x.section === "Demographic") ? t("这题必填，要你自己答。", "Required: this one is yours to answer.")
      : voluntary ? t("自愿填写：答不答、怎么答由你决定，不影响申请", "Voluntary: whether and how to answer is up to you")
      : hintText(t, x.hint) ?? t("你的资料里没有这一项，需要你自己答", "Not in your profile: answer this yourself");
    // left to the user because of one of their saved answers (expired, "always mine", no option fits it): a way to that answer in Settings
    const saved = MEMORY_HINTS.has(x.hint?.code ?? "");
    return (
      <div id={id} className="scroll-mt-16 py-2.5">
        <p className="text-xs text-slate-500">{x.label}{req}</p>
        <p className={`mt-0.5 text-sm ${voluntary || x.kind === "consent" ? "text-slate-600" : "text-rose-700"}`}>{tag}
          {saved && <>{" "}<Link href="/settings#your-answers" data-your-answers-link className="whitespace-nowrap text-blue-700 underline underline-offset-2">
            {x.hint?.code === "memory_expired" ? t("去重新确认 →", "Confirm it again →") : t("看你存的答案 →", "See your saved answer →")}</Link></>}</p>
        {x.options.length > 0 && x.options.length <= 6 && x.kind === "user" && !voluntary && (
          <p className="mt-0.5 text-xs text-slate-500">{t("选项：", "Options: ")}{x.options.join(" / ")}</p>
        )}
        {/* a draft that failed the fact check: shown to be corrected, with no copy button and never sent to the extension */}
        {x.draft && <p className="mt-1 rounded-md bg-slate-50 p-2 text-sm break-words whitespace-pre-wrap text-slate-600">{x.draft}</p>}
        {x.draft && x.hint?.now && <p data-fact-now className="mt-1 text-sm break-words text-slate-700">{nowLine(t, x.hint.now)}</p>}
        {x.draft && x.hint?.confirm && <StillRight locale={locale} url={`/api/cards/${cardId}/confirm`} confirm={x.hint.confirm} about={x.label} />}
      </div>
    );
  }
  // the AI's answer is not there yet (app/apply/form-pack.ts is still writing, or will on the next try)
  if (x.kind === "ai" && !x.value)
    return (
      <div className="py-2.5">
        <p className="text-xs text-slate-500">{x.label}{req}</p>
        <p className="mt-0.5 animate-pulse text-sm text-slate-500">{t("AI 正在按你的事实写这一题…", "The AI is writing this one from your facts…")}</p>
      </div>
    );
  // legal and voluntary rest on the profile and are changed there; anything else marked is the AI's answer
  const marked = !!x.check && !!x.value, fromProfile = x.check === "legal" || x.check === "voluntary" || x.check === "memory" || x.check === "facts";
  // a marked answer of the AI says so in yellow below: the plain remark would only repeat it
  const note = marked && !fromProfile && x.hint?.code !== "review" ? undefined
    : x.source === "ai" && x.hint?.code !== "review" && x.hint?.code !== "fallback" ? t("AI 按你的事实答的，提交前看一眼", "Answered by AI from your facts: check before you submit") : hintNote(t, x.hint, visa);
  const field = <CopyField label={x.label + (x.required ? " *" : "")} value={x.value} note={note} locale={locale} cardId={cardId} field={x.source || x.id}
    line={`answers.${x.id}`} multiline={x.type === "textarea" || x.value.length > 120} />;
  const kept = x.agreed && <JustKept locale={locale} url={`/api/cards/${cardId}/confirm`} by={x.agreed} about={x.label} boxGoes />;
  if (!marked) return <ToCheck why={kept}>{field}</ToCheck>;
  // answered for the user, from the profile or by the AI: a yellow edge and a sentence, every time, to be checked
  return (
    <ToCheck id={id} kind={x.check!} why={<>
      {x.check === "legal" ? t("按你的档案填的，请核对。", "Filled from your profile, please check.")
        : x.check === "voluntary" ? t("自愿题，按你设的固定答案填的，请核对。", "Voluntary, filled from your standard answers, please check.")
        : x.check === "memory" ? (x.hint?.data === "work_location" ? t("按你档案里的目标地点填的，请核对。", "Filled from the target places in your profile, please check.")
          : t("按你以前的回答填的，请核对。", "Filled from your earlier answer, please check."))
        : x.check === "facts" ? t("按你档案里的经历和简历抬头推出来的，请核对。", "Worked out from your experience and resume header, please check.")
        : x.check === "posting" ? t("从岗位描述里照抄的，请核对。", "Copied from the job posting, please check.")
        : x.hint?.code === "fallback" ? hintNote(t, x.hint)
        : x.options.length > 0 || x.type === "checkbox" ? t("AI 代选的，请核对。", "Chosen by your AI, please check.")
        : t("AI 写的，请核对。", "Written by your AI, please check.")}
      {fromProfile && <>{" "}{x.check === "legal"
        ? <Link href="/profile#conditions" className="underline">{t("在档案里改 →", "Change in your profile →")}</Link>
        : x.check === "memory"
          ? x.hint?.data === "work_location" ? <Link href="/profile#conditions" className="underline">{t("在档案里改 →", "Change in your profile →")}</Link>
            : <Link href="/settings#your-answers" className="underline">{t("在「你的答案」里改 →", "Change in Your answers →")}</Link>
          : x.check === "facts" ? <Link href="/profile" className="underline">{t("看你的档案 →", "See your profile →")}</Link>
          : <Link href="/settings#form-answers" className="underline">{t("在设置里改 →", "Change in Settings →")}</Link>}</>}
      {kept}
    </>}>{field}</ToCheck>
  );
}
