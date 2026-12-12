"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { aiLimitText, parseAiLimit } from "@/lib/ai-limit-text";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText, send } from "@/lib/labels";

/** canPrint false: the header has no usable name or email, and the preview shows a notice instead of the resume. */
export function ResumeActions({ locale, has, facts, canPrint = true }: { locale: Locale; has: boolean; facts: number; canPrint?: boolean }) {
  const t = tFor(locale);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function make() {
    setBusy(true);
    setErr("");
    const r = await send("/api/resume");
    setBusy(false);
    if (!r.ok) {
      // A fixed code becomes a sentence; the earlier resume, if there is one, is still on the page.
      const lim = parseAiLimit(r.data);
      setErr(lim ? aiLimitText(t, lim) : errorText(locale, r.code));
      return;
    }
    router.refresh();
  }
  return (
    <div className="ml-auto flex max-w-full flex-col items-end gap-2">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button onClick={make} disabled={busy || !facts} className="shrink-0 whitespace-nowrap rounded-md border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-40">
          {busy ? t("正在写…", "Writing…") : err ? t("再试一次", "Try again") : has ? t("按最新档案重新生成", "Rebuild from my facts") : t("生成底稿简历", "Build it")}
        </button>
        {has && canPrint && <button onClick={() => window.print()} className="rounded-md bg-slate-900 px-3 py-1.5 text-sm text-white">{t("打印 / 存为 PDF", "Print / save as PDF")}</button>}
      </div>
      {busy && <p className="text-right text-sm text-slate-500">{t("AI 正在按你的档案写简历，大约需要半分钟，请不要关闭页面。", "The AI is writing the resume from your facts. This takes about half a minute; please keep the page open.")}</p>}
      {err && <p role="alert" className="max-w-md text-right text-sm text-rose-700">{err}</p>}
    </div>
  );
}
