"use client";
import { tFor, type Locale } from "@/lib/i18n";
import { KIND_LABEL, SECTION_LABEL, SECTIONS, type PlanView } from "@/lib/interview";

// What the user sees of the interview plan (lib/interview.ts): which experiences will be asked about, the one being
// discussed, and what comes after. It answers "how long will this go on" before it is
// asked, and shows that every experience gets its own round of questions.

const mark = { done: "✓", current: "●", todo: "○" } as const;

// In the Chinese interface an experience is named the way the user named it (美团), not by the English a US resume prints.
const orgOf = (locale: Locale, i: PlanView["items"][number]) => (locale === "zh" && i.own?.org) || i.org;
const roleOf = (locale: Locale, i: PlanView["items"][number]) => (locale === "zh" && i.own?.role) || i.role;

/** asked: the item the question on the screen is about. Usually the plan's current one; a further question about one already told is not. */
function Items({ locale, plan, asked }: { locale: Locale; plan: PlanView; asked?: string }) {
  const t = tFor(locale), back = plan.items.some((i) => i.key === asked);
  const at = (i: PlanView["items"][number]) => (back && i.key === asked ? "current" : back && i.status === "current" ? "todo" : i.status);
  return (
    <>
      {!plan.items.length && (
        <p className="mt-2 text-slate-500">{t("有了经历，这里会显示要聊的每一段。", "Each of your experiences shows up here once it is known.")}</p>
      )}
      <ul className="mt-2 space-y-2">
        {plan.items.map((i) => (
          <li key={i.id} className={at(i) === "done" ? "text-emerald-700" : at(i) === "current" ? "text-slate-900" : "text-slate-500"}>
            <div className="flex items-baseline gap-2">
              <span aria-hidden className={at(i) === "current" ? "text-blue-700" : ""}>{mark[at(i)]}</span>
              <span className={`min-w-0 flex-1 break-words ${at(i) === "current" ? "font-medium" : ""}`}>
                {orgOf(locale, i)}{roleOf(locale, i) ? ` · ${roleOf(locale, i)}` : ""}
                {i.kind !== "experience" && <span className="text-slate-500">{locale === "zh" ? `（${KIND_LABEL[i.kind].zh}）` : ` (${KIND_LABEL[i.kind].en})`}</span>}
              </span>
              <span className="shrink-0 text-xs text-slate-500">
                {i.quiet ? t("简历上够了", "Enough on file") : at(i) === "done" ? t("聊过了", "Done") : at(i) === "current" ? t("正在聊", "Now") : t("待聊", "To come")}
              </span>
            </div>
          </li>
        ))}
      </ul>
      <ul className="mt-3 flex flex-wrap gap-x-3 gap-y-1 border-t border-slate-100 pt-2 text-xs">
        {SECTIONS.filter((s) => s !== "education" || !plan.items.some((i) => i.kind === "education")).map((s) => (
          <li key={s} className={plan.sections[s] ? "text-emerald-700" : plan.next === s ? "font-medium text-slate-900" : "text-slate-500"}>
            {plan.sections[s] ? mark.done : plan.next === s ? mark.current : mark.todo} {SECTION_LABEL[s][locale]}
          </li>
        ))}
      </ul>
    </>
  );
}

/** One line that says where the interview is. */
export function progressLine(locale: Locale, plan: PlanView): string {
  const t = tFor(locale);
  const asks = plan.items.filter((i) => !i.quiet), done = asks.filter((i) => i.status === "done").length, all = asks.length;
  const cur = plan.items.find((i) => i.id === plan.current);
  if (plan.complete) return t("都聊完了", "All told");
  if (!plan.inventory || !all) return t("先列一下有哪些经历", "First a list of your experiences");
  // by name, and how many are behind the user: the same count as above the question
  if (cur) return `${orgOf(locale, cur)}${t(`（${all} 段里的第 ${done + 1} 段）`, ` (${done + 1} of ${all})`)}`;
  const s = SECTIONS.find((x) => !plan.sections[x]);
  if (!done) return t(`先问简历上没有的，再聊 ${all} 段经历`, `First what the resume does not say, then ${all} experiences`);
  return t(`${all} 段经历都聊过了 · ${s ? SECTION_LABEL[s].zh : ""}`, `${all} experiences done · ${s ? SECTION_LABEL[s].en : ""}`);
}

export function InterviewProgress({ locale, plan, asked, compact }: { locale: Locale; plan: PlanView; asked?: string; compact?: boolean }) {
  const t = tFor(locale);
  if (compact) {
    return (
      <details className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
        <summary className="cursor-pointer select-none text-slate-700">{t("聊到哪了：", "Where we are: ")}{progressLine(locale, plan)}</summary>
        <Items locale={locale} plan={plan} asked={asked} />
      </details>
    );
  }
  return (
    <div className="rounded-lg border border-slate-200 p-4 text-sm">
      <p className="font-medium">{t("聊到哪了", "Where we are")}</p>
      <p className="mt-1 text-xs text-slate-500">{progressLine(locale, plan)}</p>
      <Items locale={locale} plan={plan} asked={asked} />
      <p className="mt-3 text-xs text-slate-500">{t("和你想找的工作最相关的两段多问几句，其余的一两句就过。在 AI 对话里讲过的这里也算数，不会再问。",
        "The two that matter most for the work you want get a few more questions, the others one or two. What you told your AI in a chat counts here too and is not asked again.")}</p>
    </div>
  );
}
