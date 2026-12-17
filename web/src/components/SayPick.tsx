"use client";
import { useState } from "react";
import { tFor, type Locale } from "@/lib/i18n";

/** The sentence that lets the user's AI pick jobs: "今天帮我投 N 个" (.agents/skills/oj-apply). Any authorization may say
 *  it; the AI stops where the user allowed. n: what is left of the day's goal; nothing is shown at 0. line: the one-line
 *  form on Today; otherwise the form for the empty to-apply list. */
export function SayPick({ locale, n, line = false }: { locale: Locale; n: number; line?: boolean }) {
  const t = tFor(locale);
  const [copied, setCopied] = useState(false);
  if (n <= 0) return null;
  const say = t(`今天帮我投 ${n} 个`, `apply to ${n} job${n === 1 ? "" : "s"} today`);
  async function copy() {
    try { await navigator.clipboard.writeText(say); } catch { /* the sentence is on the page to select by hand */ }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }
  const sentence = (
    <>
      <code data-say className={`rounded bg-white px-2 font-mono ring-1 ring-slate-200 ${line ? "py-0.5 text-sm" : "py-1 text-base"}`}>{say}</code>
      <button type="button" onClick={copy} className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs hover:bg-slate-100">{copied ? t("已复制", "Copied") : t("复制", "Copy")}</button>
    </>
  );
  if (line) return (
    <p data-say-pick className="mb-3 flex flex-wrap items-center gap-2 text-sm text-slate-500">{t("不想自己挑？对你的 AI 说", "Rather not pick yourself? Tell your AI")} {sentence}</p>
  );
  return (
    <div data-say-pick className="mx-auto mt-3 max-w-xl text-sm">
      <p>{t("可以让你的 AI 来挑。在 Claude Code、Codex 或 Antigravity 里打开这个项目文件夹，说：", "Your AI can pick for you. Open this project folder in Claude Code, Codex or Antigravity and say:")}</p>
      <p className="mt-2 flex flex-wrap items-center justify-center gap-2">{sentence}</p>
    </div>
  );
}
