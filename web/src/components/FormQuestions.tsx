import { hintNote, hintText } from "@/app/apply/prep-text";
import { CopyField } from "@/components/CopyField";
import type { Form, Question } from "@/lib/form";
import { tFor, type Locale } from "@/lib/i18n";

// The job's own application form, question by question in the form's order, with what to put in each (the fallback
// when the browser extension is not there: copy line by line). Voluntary self-identification and agreements are the
// user's: marked, never answered. So is everything the fixed rules could not settle for certain (lib/form.ts): each
// such row says why in a sentence. visa: the profile's status, named in the note beside an answer that rests on it.
// children: the state of the AI's answers (app/apply/PackNotes.tsx), shown above the list.
export function FormQuestions({ form, cardId, locale, pdfReady, visa = null, children }: {
  form: Form; cardId: number; locale: Locale; pdfReady: boolean; visa?: string | null; children?: React.ReactNode }) {
  const t = tFor(locale);
  const shown = form.questions.filter((x) => x.kind !== "skip");
  const skipped = form.questions.filter((x) => x.kind === "skip");
  const voluntary = (x: Question) => x.section === "EEO" || x.section === "Demographic";
  const mine = shown.filter((x) => x.kind === "user" && !voluntary(x)).length;
  return (
    <div>
      <h2 className="font-semibold">{t(`申请表上的 ${shown.length} 个问题`, `The form's ${shown.length} questions`)}</h2>
      <p className="text-xs text-slate-500">
        {t("按申请表的顺序排好，逐项复制。", "In the form's order; copy each one.")}
        {mine > 0 && t(` 标红的 ${mine} 项要你自己答。`, ` ${mine} marked in red are yours to answer.`)}
      </p>
      {children}
      <div className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200 px-3">
        {shown.map((x, i) => <Row key={`${x.id}-${i}-${x.kind}-${x.value.length}`} x={x} cardId={cardId} locale={locale} pdfReady={pdfReady} visa={visa} />)}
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

function Row({ x, cardId, locale, pdfReady, visa }: { x: Question; cardId: number; locale: Locale; pdfReady: boolean; visa: string | null }) {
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
  if (x.kind === "user" || x.kind === "consent") {
    const voluntary = x.section === "EEO" || x.section === "Demographic";
    const tag = x.kind === "consent" ? t("条款：请自己读完再决定是否勾选", "An agreement: read it and decide yourself")
      : voluntary ? t("自愿填写：答不答、怎么答由你决定，不影响申请", "Voluntary: whether and how to answer is up to you")
      : hintText(t, x.hint) ?? t("你的资料里没有这一项，需要你自己答", "Not in your profile: answer this yourself");
    return (
      <div className="py-2.5">
        <p className="text-xs text-slate-500">{x.label}{req}</p>
        <p className={`mt-0.5 text-sm ${voluntary || x.kind === "consent" ? "text-slate-600" : "text-rose-700"}`}>{tag}</p>
        {x.options.length > 0 && x.options.length <= 6 && x.kind === "user" && !voluntary && (
          <p className="mt-0.5 text-xs text-slate-500">{t("选项：", "Options: ")}{x.options.join(" / ")}</p>
        )}
        {/* a draft that failed the fact check: shown to be corrected, with no copy button and never sent to the extension */}
        {x.draft && <p className="mt-1 rounded-md bg-slate-50 p-2 text-sm break-words whitespace-pre-wrap text-slate-600">{x.draft}</p>}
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
  const note = x.source === "ai" && x.hint?.code !== "review" ? t("AI 按你的事实答的，提交前看一眼", "Answered by AI from your facts: check before you submit") : hintNote(t, x.hint, visa);
  return <CopyField label={x.label + (x.required ? " *" : "")} value={x.value} note={note} locale={locale} cardId={cardId} field={x.source || x.id}
    multiline={x.type === "textarea" || x.value.length > 120} />;
}
