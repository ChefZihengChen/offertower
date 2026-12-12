"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import { isClosed } from "./prep-text";

// The pack's state, polled every 3 seconds while it is being made (PRD F12: progress while generating, retry on
// failure). The server reports a run older than 10 minutes as failed, so "Preparing…" always ends (P0-5).
export function PrepStatus({ id, prep: prep0, error = null, locale }: { id: number; prep: string; error?: string | null; locale: Locale }) {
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
  const more = note ? <span className="text-xs text-rose-700" role="status">{note}</span> : null;
  if (prep === "ready") return <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-xs text-emerald-800">{t("材料好了", "Ready")}</span>;
  // a closed job cannot be prepared again: no retry
  if (prep === "failed" && isClosed(error)) return <span className="rounded bg-slate-200 px-1.5 py-0.5 text-xs text-slate-600">{t("岗位已下架，没有生成材料", "Job closed: nothing prepared")}</span>;
  if (prep === "failed") return <><button onClick={retry} className="rounded bg-rose-50 px-1.5 py-0.5 text-xs text-rose-800 underline">{t("生成失败，重试", "Failed, retry")}</button>{more}</>;
  if (prep === "running") return <span className="animate-pulse rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">{t("正在准备简历…", "Preparing…")}</span>;
  return <><button onClick={retry} className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600 underline">{t("生成材料", "Prepare")}</button>{more}</>;
}
