"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import type { AiState } from "@/lib/queue";
import { isClosed } from "./prep-text";

// The pack's state, polled every 3 seconds while it is being made (PRD F12: progress while generating, retry on
// failure). The server reports a run older than 10 minutes as failed, so "Preparing…" always ends (P0-5).
// Once the pack exists, the label says who wrote it: "ready" is only for a pack the user's AI handed in and that passed the
// check. Until then the pack is the user's facts as written, and the label says the AI has not tailored it yet.
export function PrepStatus({ id, prep: prep0, error = null, locale, ai = "waiting", stalled = false, refused = false, sample = false }: {
  sample?: boolean; id: number; prep: string; error?: string | null; locale: Locale; ai?: AiState; stalled?: boolean; refused?: boolean }) {
  const t = tFor(locale);
  const router = useRouter();
  const [prep, setPrep] = useState(prep0);
  const [seen, setSeen] = useState(prep0);
  const [note, setNote] = useState("");
  if (seen !== prep0) { setSeen(prep0); setPrep(prep0); } // the server's state after a refresh wins
  useEffect(() => {
    if (prep !== "running") return;
    const h = window.setInterval(async () => {
      try {
        const r = await fetch(`/api/cards/${id}`);
        if (!r.ok) return;
        const j = await r.json();
        if (j.prep !== "running") { setPrep(j.prep); router.refresh(); }
      } catch {
        // offline for a moment: the next tick asks again
      }
    }, 3000);
    return () => window.clearInterval(h);
  }, [prep, id, router]);
  async function retry(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    setNote("");
    setPrep("running");
    try {
      const r = await fetch(`/api/cards/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "retry" }) });
      const j = await r.json().catch(() => null);
      // "busy": a run is already in progress (another tab, or a double click), so this one is simply watched
      if (r.ok || j?.error === "busy") { router.refresh(); return; }
      setPrep(typeof j?.prep === "string" ? j.prep : prep0);
      setNote(j?.error === "not_wanted" ? t("这个岗位已经不在「要投的」里了，刷新页面看看。", "This job is no longer in your list. Refresh the page.")
        : t("没能开始，请再点一次。", "Could not start. Please try again."));
    } catch {
      setPrep(prep0);
      setNote(t("网络不通，没能开始。请检查网络后再点一次。", "No connection, so it did not start. Check your network and try again."));
    }
  }
  // a made-up sample job is never prepared: one neutral sentence instead of "failed, retry"
  if (sample) return <span data-sample-prep className="text-xs text-slate-500">{t("样例岗位，只用来熟悉操作，不会生成简历", "Sample job, only for practice: no resume is made")}</span>;
  const more = note ? <span className="text-xs text-rose-700" role="status">{note}</span> : null;
  if (prep === "ready") {
    // the job's own page already says "Now: Applied" next to its title, and the to-apply list does not show applied jobs
    if (ai === "applied") return null;
    if (ai === "review") return (
      <>
        <span data-ai="review" className="rounded bg-emerald-50 px-1.5 py-0.5 text-xs text-emerald-800">● {t("AI 写好了，等你看", "Ready for you to review")}</span>
        {refused && <span data-refused className="text-xs text-slate-500">{t("（最近一次重新提交没通过检查，这里仍是上一版通过的）", "(The latest re-submission did not pass the check; this is the earlier version that did.)")}</span>}
      </>
    );
    const label = ai === "working" ? t("◐ AI 正在写", "◐ Your AI is working on it")
      : ai === "revising" ? t("◐ AI 在改（没过检查，正在重写）", "◐ Your AI is revising it (it failed the check)")
      : t("○ 等你的 AI", "○ Waiting for your AI");
    return (
      <>
        <span data-ai={ai} className={`rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-700 ${ai === "working" && !stalled ? "animate-pulse motion-reduce:animate-none" : ""}`}>{label}</span>
        {ai === "waiting" && <span className="text-xs text-slate-500">{t("（现在是还没定制的版本）", "(not tailored yet)")}</span>}
        {stalled && <span data-stalled className="text-xs text-amber-700">{t("AI 好像停下了。回到 AI 那里再发一次「把要投的都改好」", "Your AI seems to have stopped. Send \"tailor all my jobs\" to it again")}</span>}
      </>
    );
  }
  // a closed job cannot be prepared again: no retry
  if (prep === "failed" && isClosed(error)) return <span className="rounded bg-slate-200 px-1.5 py-0.5 text-xs text-slate-600">{t("岗位已下架，没有生成材料", "Job closed: nothing prepared")}</span>;
  if (prep === "failed") return <><button onClick={retry} className="rounded bg-rose-50 px-1.5 py-0.5 text-xs text-rose-800 underline">{t("生成失败，重试", "Failed, retry")}</button>{more}</>;
  if (prep === "running") return <span className="animate-pulse motion-reduce:animate-none rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">{t("正在准备简历…", "Preparing…")}</span>;
  return <><button onClick={retry} className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600 underline">{t("生成材料", "Prepare")}</button>{more}</>;
}
