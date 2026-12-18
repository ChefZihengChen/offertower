"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText, send } from "@/lib/labels";

// "语言": the same setting as the "中文 / EN" switch at the top right (api/lang keeps it in a cookie and in the profile).
export function Language({ locale }: { locale: Locale }) {
  const t = tFor(locale);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function pick(lang: Locale) {
    if (busy || lang === locale) return;
    setBusy(true);
    setErr("");
    const r = await send("/api/lang", { lang });
    setBusy(false);
    if (!r.ok) { setErr(t("语言没有切换。", "The language was not changed. ") + errorText(locale, r.code)); return; }
    router.refresh();
  }
  return (
    <fieldset className="min-w-0" data-language>
      <legend className="sr-only">{t("语言", "Language")}</legend>
      {([["zh", "中文"], ["en", "English"]] as const).map(([k, name]) => (
        <label key={k} className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm">
          <input type="radio" name="language" value={k} checked={locale === k} disabled={busy} onChange={() => void pick(k)} />
          <span lang={k === "zh" ? "zh-CN" : "en"} className="font-medium">{name}</span>
        </label>
      ))}
      <p className="mt-1 text-sm text-slate-600">{t("页面右上角的「中文 / EN」也能切换，是同一个设置。", "The language switch at the top right is the same setting.")}</p>
      {err && <p role="alert" className="mt-2 text-sm text-rose-700">{err}</p>}
    </fieldset>
  );
}
