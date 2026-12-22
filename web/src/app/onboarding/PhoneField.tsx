"use client";
import { btn } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";
import { codeIn, PHONE_CODES, PHONE_WHY, phoneOnFile, readPhone, type PhoneCode, type PhoneWhy } from "@/lib/phone";

// The phone of the resume header: the country code, the number, and what is wrong with it right under the box (lib/phone.ts). A number
// that fits is written as "+1 617 555 0123" when the box is left. One that was saved before this check is shown as it is, with a hint
// and a button; nothing is rewritten until the user presses it.
export function PhoneField({ locale, value, code, onFile, why, busy, onChange, onProblem, onFix }: {
  locale: Locale; value: string; code: PhoneCode; onFile: string; why: PhoneWhy | null; busy: boolean;
  onChange: (value: string, code: PhoneCode) => void; onProblem: (why: PhoneWhy | null) => void; onFix: (value: string) => void;
}) {
  const t = tFor(locale);
  const old = value.trim() && value.trim() === onFile.trim() ? phoneOnFile(value) : null;
  /** Leaving the box, or another country chosen: tidy a number that fits, say what is wrong with one that does not. */
  function settle(text: string, chosen: PhoneCode) {
    if (!text.trim() || text.trim() === onFile.trim()) return onProblem(null);
    const r = readPhone(text, chosen);
    if (r.ok) onChange(r.value, r.code);
    onProblem(r.ok ? null : r.why);
  }
  function pick(next: PhoneCode) {
    // the number stays, without the old country code in front of it
    const own = codeIn(value), bare = own && own !== "other" && next !== "other" && own !== next ? value.trim().replace(new RegExp(`^(?:\\+|00)\\s*${own}[\\s-]*`), "") : value;
    onChange(bare, next);
    settle(bare, next);
  }
  const example = PHONE_CODES.find((c) => c.code === code)!.example;
  return (
    <div data-field="phone" className="block text-sm">
      <label htmlFor="header-phone" className="mb-1 block font-medium text-slate-700">{t("电话（建议填美国号码）", "Phone (a US number if you have one)")}</label>
      <div className="flex flex-wrap gap-2 sm:flex-nowrap">
        <select aria-label={t("国家码", "Country code")} value={code} onChange={(e) => pick(e.target.value as PhoneCode)}
          className="w-full rounded-md border border-slate-300 bg-white px-2 py-2 sm:w-44 sm:shrink-0">
          {PHONE_CODES.map((c) => <option key={c.code} value={c.code}>{c[locale]}</option>)}
        </select>
        <input id="header-phone" type="tel" autoComplete="tel" maxLength={40} placeholder={example} value={value} aria-invalid={!!why || undefined} aria-describedby="header-phone-note"
          onChange={(e) => { onChange(e.target.value, codeIn(e.target.value) ?? code); onProblem(null); }} onBlur={() => settle(value, code)}
          className={`w-full min-w-0 rounded-md border px-3 py-2 ${why ? "border-rose-500" : "border-slate-300"}`} />
      </div>
      <div id="header-phone-note">
        {why ? (
          <p role="alert" data-phone-problem={why} className="mt-1 rounded-md bg-rose-50 p-2 text-sm text-rose-800">
            {PHONE_WHY[why][locale]}{" "}
            {why === "looks_cn" && <button type="button" onClick={() => pick("86")} className={btn.text}>{t("改成 +86", "Switch to +86")}</button>}
          </p>
        ) : old && old.state !== "ok" ? (
          <p data-phone-old={old.state} className="mt-1 rounded-md bg-amber-50 p-2 text-sm text-amber-900">
            {old.state === "fix" ? t("这是以前存的号码，写法不统一，有的申请表会认不出。", "This number was saved earlier in another form, and some application forms may not read it.")
              : <>{t("这是以前存的号码，看起来不对，请改一下。", "This number was saved earlier and does not look right. Please correct it.")} {PHONE_WHY[old.why][locale]}</>}{" "}
            {old.state === "fix" && <button type="button" disabled={busy} onClick={() => onFix(old.value)} className={btn.text}>{t(`改成 ${old.value}`, `Change to ${old.value}`)}</button>}
          </p>
        ) : (
          <p className="mt-1 text-xs text-slate-500">{t("没有可以先空着。", "Leave it empty if you have none yet.")}</p>
        )}
      </div>
    </div>
  );
}
