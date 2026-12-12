"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { errorText, send } from "@/lib/labels";
import { useLocale } from "./LocaleProvider";

export function LangToggle() {
  const locale = useLocale();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function flip() {
    setBusy(true);
    setErr("");
    // The server sets the cookie and, for a signed-in user, saves the language to the profile (P1-7), so emails
    // and the next device use it too.
    const r = await send("/api/lang", { lang: locale === "en" ? "zh" : "en" });
    setBusy(false);
    if (!r.ok) { setErr(errorText(locale, r.code)); return; }
    router.refresh();
  }
  return (
    <span className="relative">
      <button onClick={flip} disabled={busy} aria-label={locale === "en" ? "切换到中文" : "Switch to English"}
        className="rounded border border-slate-300 px-2 py-0.5 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50">
        {locale === "en" ? "中文" : "EN"}
      </button>
      {err && (
        <span role="alert" className="absolute right-0 top-full z-30 mt-2 w-64 rounded-md border border-rose-200 bg-rose-50 p-2 text-xs text-rose-800 shadow">
          {locale === "en" ? "The language was not changed. " : "语言没有切换。"}{err}
        </span>
      )}
    </span>
  );
}
