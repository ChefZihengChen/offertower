"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import { CHECKLIST, DIM_LABEL, KIND_LABEL, MAX_QUESTIONS, SECTION_LABEL, SECTIONS, type PlanView } from "@/lib/interview";

// What the user sees of the interview plan (lib/interview.ts): which experiences will be asked about, the one being
// discussed with the points still open, and what comes after. It answers "how long will this go on" before it is
// asked, and shows that every experience gets its own round of questions.

const mark = { done: "✓", current: "●", todo: "○" } as const;

// In the Chinese interface an experience is named the way the user named it (美团), not by the English a US resume prints.
const orgOf = (locale: Locale, i: PlanView["items"][number]) => (locale === "zh" && i.own?.org) || i.org;
const roleOf = (locale: Locale, i: PlanView["items"][number]) => (locale === "zh" && i.own?.role) || i.role;

/** "Nothing more on this one, next": closes the experience that is being asked about (no fact is added). The user's AI does the same with `interview skip`. */
function SkipButton({ locale, itemKey }: { locale: Locale; itemKey: string }) {
  const t = tFor(locale);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function skip() {
    setBusy(true);
    setFailed(false);
    try {
      const r = await fetch("/api/interview/skip", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ item: itemKey }) });
      if (!r.ok) setFailed(true);
      else router.refresh();
    } catch { setFailed(true); }
    setBusy(false);
  }
  return (
    <div className="ml-5 mt-1">
      <button type="button" data-skip-item onClick={skip} disabled={busy} className="rounded text-xs text-slate-600 underline hover:text-slate-900 disabled:opacity-50">
        {t("这段没更多了，下一段", "Nothing more on this one, next")}
      </button>
      {failed && <span role="alert" className="ml-2 text-xs text-rose-700">{t("没成功，再点一次", "That did not work, try again")}</span>}
    </div>
  );
}

function Items({ locale, plan }: { locale: Locale; plan: PlanView }) {
  const t = tFor(locale);
  return (
    <>
      {!plan.items.length && (
        <p className="mt-2 text-slate-500">{t("先盘点经历。列出来之后，这里会显示要聊的每一段。", "First the inventory. Once your experiences are listed, each one shows up here.")}</p>
      )}
      <ul className="mt-2 space-y-2">
        {plan.items.map((i) => (
          <li key={i.id} className={i.status === "done" ? "text-emerald-700" : i.status === "current" ? "text-slate-900" : "text-slate-500"}>
            <div className="flex items-baseline gap-2">
              <span aria-hidden className={i.status === "current" ? "text-blue-700" : ""}>{mark[i.status]}</span>
              <span className={`min-w-0 flex-1 break-words ${i.status === "current" ? "font-medium" : ""}`}>
                {orgOf(locale, i)}{roleOf(locale, i) ? ` · ${roleOf(locale, i)}` : ""}
                {i.kind !== "experience" && <span className="text-slate-500">{locale === "zh" ? `（${KIND_LABEL[i.kind].zh}）` : ` (${KIND_LABEL[i.kind].en})`}</span>}
              </span>
              <span className="shrink-0 text-xs text-slate-500">
                {i.status === "done" ? t("已问完", "Done") : i.status === "current" ? t(`已问 ${i.asked} 个问题`, `${i.asked} asked`) : t("待聊", "To come")}
              </span>
            </div>
            {i.status === "current" && (
              <div className="ml-5 mt-1 flex flex-wrap gap-1">
                {CHECKLIST[i.kind].map((d) => (
                  <span key={d} className={`rounded-full border px-2 py-0.5 text-xs ${i.covered.includes(d) ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-slate-200 text-slate-500"}`}>
                    {i.covered.includes(d) ? "✓ " : ""}{DIM_LABEL[d][locale]}
                  </span>
                ))}
              </div>
            )}
            {i.status === "current" && <SkipButton locale={locale} itemKey={i.key} />}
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
  const done = plan.items.filter((i) => i.status === "done").length, all = plan.items.length;
  const cur = plan.items.find((i) => i.id === plan.current);
  if (plan.complete) return t("访谈完成", "Interview complete");
  if (!plan.inventory || !all) return t("第一步：盘点经历", "Step one: the inventory");
  // named by the item's own number, as the AI activity page and `interview next` do (e3 is "experience 3"), then how many are done
  if (cur) {
    const n = /^[epd](\d+)$/.exec(cur.id)?.[1] ?? String(done + 1);
    const what = cur.kind === "project" ? t(`第 ${n} 个项目`, `Project ${n}`) : cur.kind === "education" ? t(`第 ${n} 段教育`, `Education ${n}`) : t(`第 ${n} 段经历`, `Experience ${n}`);
    return `${what} · ${orgOf(locale, cur)}${t(`（已完成 ${done}/${all}）`, ` (${done} of ${all} done)`)}`;
  }
  const s = SECTIONS.find((x) => !plan.sections[x]);
  return t(`${all} 段经历已问完 · ${s ? SECTION_LABEL[s].zh : ""}`, `${all} experiences done · ${s ? SECTION_LABEL[s].en : ""}`);
}

export function InterviewProgress({ locale, plan, compact }: { locale: Locale; plan: PlanView; compact?: boolean }) {
  const t = tFor(locale);
  if (compact) {
    return (
      <details className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
        <summary className="cursor-pointer select-none text-slate-700">{t("访谈进度", "Progress")}：{progressLine(locale, plan)}</summary>
        <Items locale={locale} plan={plan} />
      </details>
    );
  }
  return (
    <div className="rounded-lg border border-slate-200 p-4 text-sm">
      <p className="font-medium">{t("访谈进度", "Interview progress")}</p>
      <p className="mt-1 text-xs text-slate-500">{progressLine(locale, plan)}</p>
      <Items locale={locale} plan={plan} />
      <p className="mt-3 text-xs text-slate-500">{t(
        `工作经历最多问 ${MAX_QUESTIONS.experience} 个问题，项目最多 ${MAX_QUESTIONS.project} 个，教育最多 ${MAX_QUESTIONS.education} 个；讲清楚了会提前进入下一段。`,
        `A work experience gets at most ${MAX_QUESTIONS.experience} questions, a project ${MAX_QUESTIONS.project} and an education ${MAX_QUESTIONS.education}, and fewer once it is clear.`)}</p>
    </div>
  );
}
