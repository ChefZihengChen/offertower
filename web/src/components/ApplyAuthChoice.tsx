"use client";
import { tell } from "@/app/apply/batch-store";
import type { ApplyAuth } from "@/lib/apply-auth";
import { tFor, type Locale } from "@/lib/i18n";
import { APPLY_AUTH, APPLY_AUTH_UPLOAD_NOTE } from "@/lib/labels";
import { useSaveOne } from "./useSaveOne";

// "投递授权": how far the user lets us go. Two levels, the second includes the first.
// Only the user sets it, here; their AI can read it, not change it. Taking form filling back takes effect at once: the
// extension is told to drop what it holds and to stop.
const LEVELS = ["materials", "fill"] as const;

function useAuth(locale: Locale, value: ApplyAuth, chosen: boolean) {
  const t = tFor(locale);
  const s = useSaveOne<ApplyAuth>(locale, chosen ? value : null, {
    body: (v) => ({ apply_auth: v }),
    said: (v) => v === "fill" ? t("已保存。下次点【自动申请】，插件会替你填表。", "Saved. Next time you press \"Auto-fill application\", the extension fills the form.")
      : t("已保存。插件不再填新的表。已经打开的表里填好的内容还在，请自己检查。", "Saved. The extension fills no more forms. Anything already filled in open tabs stays there; please check it."),
    after: (v) => { if (v !== "fill") tell("revoke"); },
  });
  const shown = s.v ?? value;
  // not chosen yet: a click on the level already in force still records the choice
  const radio = (k: ApplyAuth) => ({ type: "radio" as const, name: "apply_auth", value: k, checked: shown === k, disabled: s.busy,
    onChange: () => void s.pick(k), onClick: () => { if (s.v === null && k === value) void s.pick(k); } });
  return { ...s, shown, radio };
}

/** The profile page's block. */
export function ApplyAuthForm({ locale, value, chosen }: { locale: Locale; value: ApplyAuth; chosen: boolean }) {
  const t = tFor(locale);
  const { v, shown, radio, note } = useAuth(locale, value, chosen);
  const rows = [["does", t("会做", "Does")], ["doesNot", t("不会做", "Does not")], ["uses", t("用到的个人信息", "Personal details used")]] as const;
  return (
    <fieldset className="min-w-0 rounded-lg border border-slate-200 p-4" data-apply-auth={shown}>
      <legend className="sr-only">{t("投递授权", "What you let it do")}</legend>
      <div className="space-y-3">
        {LEVELS.map((k) => (
          <label key={k} className="flex cursor-pointer items-start gap-2.5 text-sm">
            <input {...radio(k)} aria-label={APPLY_AUTH[k][locale]} aria-describedby={`apply-auth-${k}`} className="mt-1" />
            <span>
              <span className="font-medium">{APPLY_AUTH[k][locale]}</span>
              {k === value && v === null && <>{" "}<span className="ml-1 text-xs text-slate-500">{t("（还没选，先按这个）", "(this is how it works until you choose)")}</span></>}
              <span id={`apply-auth-${k}`} className="mt-0.5 block text-slate-600">{APPLY_AUTH[k].line[locale]}</span>
              {k === "fill" && shown === "fill" && <span data-upload-note className="mt-1 block text-xs text-amber-800">{APPLY_AUTH_UPLOAD_NOTE[locale]}</span>}
            </span>
          </label>
        ))}
      </div>
      <details className="mt-3 text-sm text-slate-700">
        <summary className="cursor-pointer text-slate-600">{t("每一档会做什么、用到哪些个人信息", "What each one does and which personal details it uses")}</summary>
        <div className="mt-2 grid gap-4 sm:grid-cols-2">
          {LEVELS.map((k) => (
            <div key={k}>
              <p className="font-medium">{APPLY_AUTH[k][locale]}</p>
              <dl className="mt-1 space-y-1.5">
                {rows.map(([f, name]) => <div key={f}><dt className="text-xs text-slate-500">{name}</dt><dd>{APPLY_AUTH[k][f][locale]}</dd></div>)}
              </dl>
              {k === "fill" && <p className="mt-1.5 text-xs text-amber-800">{APPLY_AUTH_UPLOAD_NOTE[locale]}</p>}
            </div>
          ))}
        </div>
      </details>
      <p className="mt-3 text-xs text-slate-500">{t("两档都由你自己点 Submit。", "With either one, you click Submit yourself.")}</p>
      {note}
    </fieldset>
  );
}

/** Onboarding, step 3: the same choice, shorter. Nothing waits for it. */
export function ApplyAuthAsk({ locale, value, chosen }: { locale: Locale; value: ApplyAuth; chosen: boolean }) {
  const t = tFor(locale);
  const { v, shown, radio, note, saidSomething } = useAuth(locale, value, chosen);
  return (
    // the one visible title names the group (aria-labelledby), so the question is on the page once, not once more for a screen reader
    <fieldset className="min-w-0 rounded-lg border border-slate-200 p-4" data-apply-auth={shown} aria-labelledby="apply-auth-ask-title">
      <p id="apply-auth-ask-title" className="text-sm font-medium">{t("你允许我们替你做到哪一步？", "How far may we go for you?")}</p>
      <div className="mt-2 space-y-2">
        {LEVELS.map((k) => (
          <label key={k} className="flex cursor-pointer items-start gap-2.5 text-sm">
            <input {...radio(k)} className="mt-1" />
            <span><span className="font-medium">{APPLY_AUTH[k][locale]}</span>
              {k === value && v === null && <>{" "}<span className="ml-1 text-xs text-slate-500">{t("（还没选，先按这个）", "(this is how it works until you choose)")}</span></>}
              <span className="block text-slate-600">{APPLY_AUTH[k].short[locale]}</span>
              {k === "fill" && shown === "fill" && <span className="mt-0.5 block text-xs text-amber-800">{APPLY_AUTH_UPLOAD_NOTE[locale]}</span>}</span>
          </label>
        ))}
      </div>
      {saidSomething ? note : <p className="mt-2 min-h-5 text-xs text-slate-500">{t("以后在「设置」里随时能改。", "Change it any time in Settings.")}</p>}
    </fieldset>
  );
}
