"use client";
import { useState } from "react";
import { tFor, type Locale } from "@/lib/i18n";

/** The sentence that lets the user's AI pick jobs: "今天帮我投 N 个" (.agents/skills/oj-apply). Any authorization may say
 *  it; the AI stops where the user allowed. n: the number in the example (there is no daily goal: the user says their own,
 *  and the page says so); nothing is shown at 0. For the empty to-apply list. */
export function SayPick({ locale, n }: { locale: Locale; n: number }) {
  const t = tFor(locale);
  const [copied, setCopied] = useState(false);
  if (n <= 0) return null;
  const say = t(`今天帮我投 ${n} 个`, `apply to ${n} job${n === 1 ? "" : "s"} today`);
  async function copy() {
    try { await navigator.clipboard.writeText(say); } catch { /* the sentence is on the page to select by hand */ }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }
  return (
    <div data-say-pick className="mx-auto mt-3 max-w-xl text-sm">
      <p>{t("可以让你的 AI 来挑。在 Claude Code、Codex 或 Antigravity 里打开这个项目文件夹，说：", "Your AI can pick for you. Open this project folder in Claude Code, Codex or Antigravity and say:")}</p>
      <p className="mt-2 flex flex-wrap items-center justify-center gap-2">
        <code data-say className="rounded bg-white px-2 py-1 font-mono text-base ring-1 ring-slate-200">{say}</code>
        <span className="text-slate-600">{t("（数字你自己定）", "(pick your own number)")}</span>
        <button type="button" onClick={copy} className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs hover:bg-slate-100">{copied ? t("已复制", "Copied") : t("复制", "Copy")}</button>
      </p>
    </div>
  );
}
