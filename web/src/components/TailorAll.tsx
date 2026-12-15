"use client";
import Link from "next/link";
import { useState } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import { sampleBannerText } from "@/lib/refresh-core.mjs";

/** The one sentence for the user's AI: it does every open task, one after another. `today`: the box on Today after
 *  wanting ("N wanted"); otherwise the line on the to-apply page ("N still wait for your AI"). */
export function TailorAll({ locale, count, today = false }: { locale: Locale; count: number; today?: boolean }) {
  const t = tFor(locale);
  const [copied, setCopied] = useState(false);
  const say = t("把要投的都改好", "tailor all my jobs");
  async function copy() {
    try { await navigator.clipboard.writeText(say); } catch { /* the sentence is on the page to select by hand */ }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }
  if (count <= 0) return null;
  return (
    <div className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-slate-800 print:hidden" data-tailor-all>
      <p>{today
        ? (count === 1
          ? t("还有 1 份在等你的 AI。把下面这句话发给它，它会把这 1 份改好：", "1 still waits for your AI. Send it this sentence and it will tailor this one:")
          : t(`还有 ${count} 份在等你的 AI。把下面这句话发给它，它会把这 ${count} 份都改好：`, `${count} still wait for your AI. Send it this sentence and it will tailor all ${count}:`))
        : t(`还有 ${count} 份等你的 AI：发「把要投的都改好」`, `${count} still wait for your AI: send "tailor all my jobs"`)}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <code className="rounded bg-white px-2 py-1 font-mono text-base ring-1 ring-blue-200" data-say>{say}</code>
        <button type="button" onClick={copy} className="rounded-md border border-blue-300 bg-white px-2.5 py-1 text-xs hover:bg-blue-100">{copied ? t("已复制", "Copied") : t("复制", "Copy")}</button>
      </div>
      <p className="mt-1.5 text-xs text-slate-600">{t("在 Claude Code、Codex 或 Antigravity 里打开这个项目文件夹再发。一次改很多份会用掉较多订阅额度。",
        "Send it in Claude Code, Codex or Antigravity with this project folder open. Tailoring many at once uses more of your AI plan.")}</p>
      {today && (
        <p className="mt-1.5 text-xs text-slate-700">
          {t("改好一份，「要投的」里就会多一份可以投。", "Each one it finishes becomes ready to apply to in To apply.")}{" "}
          <Link href="/apply" className="font-medium text-blue-700 underline">{t("去要投的 →", "To apply →")}</Link>
        </p>
      )}
    </div>
  );
}

/** The marker on a made-up sample job. */
export function SampleTag({ locale, className = "" }: { locale: Locale; className?: string }) {
  return <span data-sample-tag className={`rounded bg-violet-100 px-1.5 py-0.5 text-xs text-violet-800 ${className}`}>{tFor(locale)("样例", "Sample")}</span>;
}

/** auto: the app refreshes the jobs by itself (OJ_AUTO_REFRESH is not 0); status: how the last refresh ended. */
export function SampleBanner({ locale, auto = false, status = null, code = null, onboarded = true }: { locale: Locale; auto?: boolean; status?: string | null; code?: string | null; onboarded?: boolean }) {
  const t = tFor(locale);
  return (
    <p data-sample-banner className="mb-4 rounded-lg border border-violet-200 bg-violet-50 p-3 text-sm text-violet-900" role="note">
      {sampleBannerText({ auto, status, code, onboarded }, t)}
    </p>
  );
}
