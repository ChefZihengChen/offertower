"use client";
import { announce } from "@/components/Toast";
import { btn } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";
import { bothWays, codeIn, PHONE_CODES, PHONE_WHY, phoneOnFile, readPhone, shownPhone, type PhoneCode, type PhoneWhy } from "@/lib/phone";

// The phone of the resume header: the country code, the number, and what is wrong with it right under the box (lib/phone.ts). The value
// is the whole number ("+1 617 555 0123", as stored and printed); the box shows it without the code the dropdown already says. A number
// typed, pasted or filled in by the browser with its own +1, +86 or +91 is recognised once it is whole. One that was saved before this
// check is shown as it is, with a hint and a button; nothing is rewritten until the user presses it. saves: the button under an old
// number saves it at once (the profile page); in onboarding it only fills the box.
export function PhoneField({ locale, value, code, onFile, why, busy, saves, onChange, onProblem, onFix }: {
  locale: Locale; value: string; code: PhoneCode; onFile: string; why: PhoneWhy | null; busy: boolean; saves?: boolean;
  onChange: (value: string, code: PhoneCode) => void; onProblem: (why: PhoneWhy | null) => void; onFix: (value: string) => void;
}) {
  const t = tFor(locale);
  const old = value.trim() && value.trim() === onFile.trim() ? phoneOnFile(value) : null;
  const named = (c: PhoneCode) => PHONE_CODES.find((x) => x.code === c)![locale];
  /** A change that may move the dropdown by itself: said to a screen reader, the keyboard stays where it is. */
  function change(next: string, to: PhoneCode, chosen = code) {
    if (to !== chosen) announce(t(`国家码已切到 ${named(to)}`, `Country code changed to ${named(to)}`));
    onChange(next, to);
  }
  /** The number without the +1, +86 or +91 in front of it, when it starts with `own`. */
  const without = (text: string, own: PhoneCode) => text.normalize("NFKC").trim().replace(new RegExp(`^(?:\\+|00)\\s*${own}[\\s-]*`), "");
  function typed(text: string) {
    const own = codeIn(text), r = own ? readPhone(text) : null;
    // not whole yet: nothing moves while it is being typed
    if (r?.ok) change(r.code === "other" ? text : r.value, r.code); else onChange(text, code);
    onProblem(null);
  }
  /** Leaving the box, or another country chosen: tidy a number that fits, say what is wrong with one that does not. */
  function settle(text: string, chosen: PhoneCode) {
    if (!text.trim() || text.trim() === onFile.trim()) return onProblem(null);
    const r = readPhone(text, chosen), own = codeIn(text);
    if (r.ok) change(r.value, r.code, chosen);
    // its own code goes to the dropdown, the digits stay in the box
    else if (own && own !== "other") change(without(text, own), own, chosen);
    onProblem(r.ok ? null : r.why);
  }
  function pick(next: PhoneCode) {
    // the number stays, without the old country code in front of it
    const own = codeIn(value), bare = own && own !== "other" && own !== next ? without(value, own) : value;
    onChange(bare, next);
    settle(bare, next);
  }
  const example = PHONE_CODES.find((c) => c.code === code)!.example;
  const read = value.trim() ? readPhone(value, code) : null;
  /** Both readings as buttons; `choose` takes the one pressed. */
  const two = (text: string, choose: (x: { code: PhoneCode; value: string }) => void) => (
    <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
      {bothWays(text).map((x) => (
        <button key={x.code} type="button" data-phone-read={x.code} disabled={busy} onClick={() => choose(x)} className={btn.text}>{x.code === "1" ? t("美国", "US") : t("中国", "China")} {x.value}</button>
      ))}
    </span>
  );
  return (
    <div data-field="phone" className="block text-sm">
      <label htmlFor="header-phone" className="mb-1 block font-medium text-slate-700">{t("电话（建议填美国号码）", "Phone (a US number if you have one)")}</label>
      <div className="flex flex-wrap gap-2 sm:flex-nowrap">
        <select aria-label={t("国家码", "Country code")} value={code} onChange={(e) => pick(e.target.value as PhoneCode)}
          className="w-full rounded-md border border-slate-300 bg-white px-2 py-2 sm:w-44 sm:shrink-0">
          {PHONE_CODES.map((c) => <option key={c.code} value={c.code}>{c[locale]}</option>)}
        </select>
        <input id="header-phone" type="tel" autoComplete="tel" maxLength={40} placeholder={example} value={shownPhone(value, code)} aria-invalid={!!why || undefined} aria-describedby="header-phone-note"
          onChange={(e) => typed(e.target.value)} onBlur={() => settle(value, code)}
          className={`w-full min-w-0 rounded-md border px-3 py-2 ${why ? "border-rose-500" : "border-slate-300"}`} />
      </div>
      <div id="header-phone-note">
        {why ? (
          <div role="alert" data-phone-problem={why} className="mt-1 rounded-md bg-rose-50 p-2 text-sm text-rose-800">
            {PHONE_WHY[why][locale]}{" "}
            {why === "looks_cn" && <button type="button" onClick={() => pick("86")} className={btn.text}>{t("改成中国号码 +86", "Change to China +86")}</button>}
            {why === "either" && two(value, (x) => { change(x.value, x.code); onProblem(null); })}
          </div>
        ) : old && old.state !== "ok" ? (
          <div data-phone-old={old.state} className="mt-1 rounded-md bg-amber-50 p-2 text-sm text-amber-900">
            {old.state === "fix" ? t("这是以前存的号码，写法不统一，有的申请表会认不出。", "This number was saved earlier in another form, and some application forms may not read it.")
              : <>{t("这是以前存的号码，看起来不对，请改一下。", "This number was saved earlier and does not look right. Please correct it.")} {PHONE_WHY[old.why][locale]}</>}{" "}
            {old.state === "fix" && <button type="button" disabled={busy} onClick={() => onFix(old.value)} className={btn.text}>{saves ? t(`存成 ${old.value}`, `Save as ${old.value}`) : t(`改成 ${old.value}`, `Change to ${old.value}`)}</button>}
            {old.state === "bad" && old.why === "either" && two(value, (x) => onFix(x.value))}
          </div>
        ) : (
          <p className="mt-1 text-xs text-slate-500">
            {read?.ok ? <span data-phone-shown>{t(`简历和申请表上写成 ${read.value}。`, `Shown as ${read.value} on your resume and application forms.`)}</span>
              : code === "other" ? t("写上 + 和国家码，比如 +44 20 7946 0958。", "Start with + and the country code, for example +44 20 7946 0958.")
              : !value.trim() ? t("没有可以先空着。", "Leave it empty if you have none yet.") : null}
          </p>
        )}
      </div>
    </div>
  );
}
