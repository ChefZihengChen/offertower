"use client";
import { useState } from "react";
import { tFor, type Locale } from "@/lib/i18n";

// "交给你的 AI": where a step needs AI, the page says which program to open and what
// to say there, with the sentence ready to copy (spec v2, DEC-004). With cardId, the button first makes a task for
// that job (api/tasks) and the sentence names it: "改简历 #12". The AI then works through `node oj.mjs`.
export function HandToAi({ locale, phrase, why, cardId, taskId: t0, folder, live }: {
  locale: Locale; phrase?: string; why: string; cardId?: number; taskId?: number | null;
  /** the project folder on this computer, said by name (a new user does not know which folder "this project" is) */
  folder?: string;
  /** the page shows the AI's progress by itself: no "refresh when it is done" */
  live?: boolean;
}) {
  const t = tFor(locale);
  const [taskId, setTaskId] = useState<number | null>(t0 ?? null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);
  // the number is the job's own (the card the page is about, the same in the address bar), never the task's
  const say = cardId ? (taskId ? t(`改简历 #${cardId}`, `tailor #${cardId}`) : null) : phrase ?? t("开始", "start");

  async function make() {
    setBusy(true);
    setErr("");
    const r = await fetch("/api/tasks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "tailor", card_id: cardId }) }).catch(() => null);
    const b = r ? await r.json().catch(() => null) : null;
    setBusy(false);
    if (r?.ok && b?.id) setTaskId(b.id);
    else if (b?.error === "sample_job") setErr(t("这是样例岗位，只用来熟悉操作，不会生成简历。", "This is a sample job, only for practice: no resume is made for it."));
    else setErr(t("没能建好待办，请刷新页面再试。", "Could not make the task. Refresh the page and try again."));
  }
  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); } catch { /* the sentence is on the page to select by hand */ }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="mb-3 rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-slate-800 print:hidden" data-hand-to-ai>
      <p className="font-medium">{t("交给你的 AI", "Hand it to your AI")}</p>
      <p className="mt-1">{why}</p>
      {say ? (
        <>
          <p className="mt-2">{t("在 Claude Code、Codex 或 Antigravity 里打开这个项目文件夹，说：", "Open this project folder in Claude Code, Codex or Antigravity and say:")}</p>
          {folder && <p className="mt-1 text-xs text-slate-600" data-folder>{t("项目文件夹：", "The project folder: ")}<code className="break-all rounded bg-white px-1 py-0.5 font-mono ring-1 ring-blue-200">{folder}</code></p>}
          <div className="mt-1.5 flex items-center gap-2">
            <code className="rounded bg-white px-2 py-1 font-mono text-base ring-1 ring-blue-200" data-say>{say}</code>
            <button type="button" onClick={() => copy(say)} className="rounded-md border border-blue-300 bg-white px-2.5 py-1 text-xs hover:bg-blue-100">
              {copied ? t("已复制", "Copied") : t("复制", "Copy")}
            </button>
          </div>
          <p className="mt-2 text-xs text-slate-600">{live ? t("它交上来的每一句都会先按你的事实检查一遍，编了东西的会被退回。", "Everything it hands in is checked against your facts first; anything made up is sent back.")
            : t("做完后刷新这一页就能看到结果。它交上来的每一句都会先按你的事实检查一遍，编了东西的会被退回。",
            "Refresh this page when it is done. Everything it hands in is checked against your facts first; anything made up is sent back.")}</p>
        </>
      ) : (
        <button type="button" disabled={busy} onClick={make} className="mt-2 rounded-md bg-blue-700 px-3 py-1.5 text-white hover:bg-blue-800 disabled:opacity-50">
          {busy ? "…" : t("交给你的 AI", "Hand it to your AI")}
        </button>
      )}
      {err && <p className="mt-2 text-rose-700">{err}</p>}
    </div>
  );
}
