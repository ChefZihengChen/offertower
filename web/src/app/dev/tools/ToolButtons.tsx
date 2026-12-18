"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { tFor, type Locale } from "@/lib/i18n";

type Action = "sample_profile" | "new_feed" | "clear_cards" | "restart";

export function ToolButtons({ locale }: { locale: Locale }) {
  const t = tFor(locale);
  const router = useRouter();
  const [busy, setBusy] = useState<Action | null>(null);
  const [msg, setMsg] = useState("");
  const tools: { a: Action; label: string; what: string; confirm?: string }[] = [
    { a: "sample_profile", label: t("一键填好测试档案", "Fill a test profile"),
      what: t("五个必答项和一个虚构学生的经历（数据分析硕士，F-1），建档马上完成。", "The five answers and a made-up student's facts; onboarding is done at once.") },
    { a: "new_feed", label: t("给岗位库的岗位建一批卡片（测试用）", "Make a batch of cards for library jobs (testing)"),
      what: t("扔掉还没处理的旧卡片，按档案挑一批岗位各建一张卡片，方便测试流程。岗位库本身不靠它；已经选过的留着。", "Drops undecided cards and makes cards for a batch of jobs that fit the profile, so a test can walk the flow. The library does not need it. Decided ones stay.") },
    { a: "clear_cards", label: t("清空卡片", "Clear cards"),
      what: t("所有卡片、收藏、等待投递的岗位（连同旧的每日岗位记录）都删掉，今天的份数回到 0；档案和经历不动。", "Deletes every card, saved job and ready job (and the old daily lists); today's count goes back to 0. The profile stays."),
      confirm: t("删掉你所有的卡片？", "Delete all your cards?") },
    { a: "restart", label: t("回到刚注册", "Start over as a new account"),
      what: t("档案、经历、卡片全清（连同旧的每日岗位记录），重新走建档。", "Clears the profile, facts and cards (and the old daily lists); onboarding starts again."),
      confirm: t("把档案清回刚安装的样子（经历、卡片都删掉）？", "Reset to a fresh install (experience and cards are deleted)?") },
  ];
  async function run(a: Action, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(a);
    setMsg("");
    const r = await fetch("/api/dev/tools", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: a }) });
    const j = await r.json().catch(() => ({}));
    setBusy(null);
    const done: Record<string, string> = {
      filled: t("测试档案填好了。", "Test profile filled."), cleared: t("清空了。", "Cleared."), restarted: t("回到刚注册了。", "Back to a new account."),
      not_onboarded: t("还没建档：先点「一键填好测试档案」。", "Not onboarded: fill a test profile first."),
    };
    const res = String(j.result ?? j.error ?? r.status);
    setMsg(res.startsWith("fed ") ? t(`建好了 ${res.slice(4)} 张卡片。`, `Made ${res.slice(4)} cards.`) : (done[res] ?? res));
    router.refresh();
  }
  return (
    <div className="mt-5 space-y-2">
      {tools.map((x) => (
        <div key={x.a} className="flex flex-col gap-2 rounded-lg border border-slate-200 p-3 sm:flex-row sm:items-center">
          <button disabled={!!busy} onClick={() => run(x.a, x.confirm)}
            className={`shrink-0 rounded-md px-3 py-1.5 text-sm text-white disabled:opacity-40 ${x.confirm ? "bg-rose-700" : "bg-slate-900"}`}>
            {busy === x.a ? "…" : x.label}
          </button>
          <span className="text-sm text-slate-600">{x.what}</span>
        </div>
      ))}
      {msg && <p className="pt-1 text-sm text-emerald-700" role="status">{msg}</p>}
    </div>
  );
}
