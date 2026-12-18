"use client";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { btn } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText, send } from "@/lib/labels";

/**
 * place "empty": the one big button in the empty state (facts but no base resume yet).
 * place "header": next to the title once there is a base resume: rebuild it, and print it.
 * canPrint false: the header has no usable name or email, and the preview shows a notice instead of the resume.
 */
export function ResumeActions({ locale, place, canPrint = true }: { locale: Locale; place: "empty" | "header"; canPrint?: boolean }) {
  const t = tFor(locale);
  const router = useRouter();
  const [sending, setSending] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [err, setErr] = useState("");
  // a second press before the page shows the new resume would make one more version: the button stays busy from the
  // press until the refreshed page is in (the transition), and a press while busy does nothing
  const running = useRef(false);
  const busy = sending || refreshing;
  async function make() {
    if (running.current || busy) return;
    running.current = true;
    setSending(true);
    setErr("");
    const r = await send("/api/resume");
    running.current = false;
    if (!r.ok) {
      setSending(false);
      // A fixed code becomes a sentence; the earlier resume, if there is one, is still on the page.
      setErr(errorText(locale, r.code));
      return;
    }
    startRefresh(() => { setSending(false); router.refresh(); });
  }
  // the page only lays the facts out (no AI here), so the busy text says "laying out", not "writing"
  const busyText = t("正在排版…", "Laying it out…");
  if (place === "empty") {
    return (
      <div className="flex flex-col items-center">
        <button type="button" onClick={make} disabled={busy} aria-busy={busy} className={btn.primary}>
          {busy ? busyText : err ? t("再试一次", "Try again") : t("生成底稿简历", "Build my base resume")}
        </button>
        {err && <p role="alert" className="mt-2 max-w-md text-center text-sm text-rose-700">{err}</p>}
      </div>
    );
  }
  return (
    <div className="flex w-full flex-col gap-2 sm:ml-auto sm:w-auto sm:items-end">
      <div className="flex flex-wrap gap-2 max-sm:*:flex-1 sm:justify-end">
        <button type="button" onClick={make} disabled={busy} aria-busy={busy} className={btn.secondary}>
          {busy ? busyText : err ? t("再试一次", "Try again") : t("按最新档案重新生成", "Rebuild from my facts")}
        </button>
        {canPrint && <button type="button" onClick={() => window.print()} className={btn.primary}>{t("打印 / 存为 PDF", "Print / save as PDF")}</button>}
      </div>
      {err && <p role="alert" className="max-w-md text-sm text-rose-700 sm:text-right">{err}</p>}
    </div>
  );
}
