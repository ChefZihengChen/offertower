"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { errorText, send } from "@/lib/labels";
import { useLocale } from "./LocaleProvider";
import { focusRing } from "./ui";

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
      <button onClick={flip} disabled={busy} aria-busy={busy} aria-label={locale === "en" ? "EN, 切换到中文" : "中文，Switch to English"} title={locale === "en" ? "切换到中文" : "Switch to English"}
        className={`inline-flex min-h-10 min-w-12 items-center justify-center rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50 md:min-h-8 ${focusRing}`}>
        {/* the button names the language the page is in now (中文 / EN); pressing it switches to the other */}
        {locale === "en" ? "EN" : "中文"}
      </button>
      {err && (
        <span role="alert" className="absolute right-0 top-full z-30 mt-2 w-64 rounded-md border border-rose-200 bg-rose-50 p-2 text-xs text-rose-800 shadow">
          {locale === "en" ? "The language was not changed. " : "语言没有切换。"}{err}
        </span>
      )}
    </span>
  );
}
