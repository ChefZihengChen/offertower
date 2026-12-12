"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { tFor, type Locale } from "@/lib/i18n";

type Action = "sample_profile" | "new_feed" | "clear_cards" | "limit_3" | "limit_default" | "ai_full" | "ai_clear" | "restart";

export function ToolButtons({ locale }: { locale: Locale }) {
  const t = tFor(locale);
  const router = useRouter();
  const [busy, setBusy] = useState<Action | null>(null);
  const [msg, setMsg] = useState("");
  const tools: { a: Action; label: string; what: string; confirm?: string }[] = [
    { a: "sample_profile", label: t("一键填好测试档案", "Fill a test profile"),
      what: t("五个必答项和一个虚构学生的经历（数据分析硕士，F-1），建档马上完成。", "The five answers and a made-up student's facts; onboarding is done at once.") },
    { a: "new_feed", label: t("马上重出今天的岗位", "Make today's jobs again"),
      what: t("扔掉今天还没处理的卡片，立刻按档案再挑一批。已经想投、不合适的留着。", "Drops today's undecided cards and picks a new batch now. Decided ones stay.") },
    { a: "limit_3", label: t("每天上限改成 3 份", "Daily limit: 3"),
      what: t("想投 3 个就能看到用满后的样子。只改这个账号。", "Three wants show the limit-reached state. This account only.") },
    { a: "limit_default", label: t("上限改回 10 份", "Daily limit: back to 10"), what: t("恢复默认。", "Back to the default.") },
    { a: "ai_full", label: t("模拟今天 AI 次数用满", "Use up today's AI limits"),
      what: t("假装今天的对话、读简历、重新生成、改简历都到了上限（不花钱），去各页面看提示。", "Pretends every AI limit is reached today (costs nothing), to see each message."),
    },
    { a: "ai_clear", label: t("清掉模拟的 AI 用量", "Clear the pretend AI use"), what: t("恢复正常。", "Back to normal.") },
    { a: "clear_cards", label: t("清空卡片和推送", "Clear cards and feeds"),
      what: t("所有卡片、要投的清单、推送都删掉，今天的份数回到 0；档案和经历不动。", "Deletes every card, the to-apply list and feeds; today's count goes back to 0. The profile stays."),
      confirm: t("删掉你所有的卡片和推送？", "Delete all your cards and feeds?") },
    { a: "restart", label: t("回到刚注册", "Start over as a new account"),
      what: t("档案、经历、卡片、推送全清，重新走建档。", "Clears the profile, facts, cards and feeds; onboarding starts again."),
      confirm: t("把档案清回刚安装的样子（经历、卡片、推送都删掉）？", "Reset to a fresh install (experience, cards and feeds are deleted)?") },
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
      "limit 3": t("上限改成 3 份。", "Limit set to 3."), "ai full": t("今天的 AI 次数都用满了。", "AI limits used up for today."),
      "ai clear": t("模拟的 AI 用量清掉了。", "Pretend AI use cleared."), "limit default": t("上限改回 10 份。", "Limit back to 10."),
      not_onboarded: t("还没建档：先点「一键填好测试档案」。", "Not onboarded: fill a test profile first."),
    };
    const res = String(j.result ?? j.error ?? r.status);
    setMsg(res.startsWith("fed ") ? t(`今天的岗位重出了：${res.slice(4)} 个。`, `Today's jobs made again: ${res.slice(4)}.`) : (done[res] ?? res));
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
