"use client";
import { SponsorFix } from "@/components/SponsorFix";
import { useSaveOne } from "@/components/useSaveOne";
import { tFor, type Locale } from "@/lib/i18n";
import { f1WorkAsk, F1_WORK_NOTE, VISA } from "@/lib/labels";
import { isF1, sponsorDiffers } from "@/lib/work-auth";
import { VOLUNTARY, VOLUNTARY_KEYS, type VoluntaryAnswers, type VoluntaryKey } from "@/lib/voluntary";

// "申请表固定答案": the questions most US forms repeat. Work authorization and
// sponsorship are only shown here, as the form rules will answer them (legal comes from legalFillOf in
// app/apply/form-pack.ts); they are changed under "What you look for". The voluntary ones are set here (or told to the
// user's AI, which hands them in); what is on file stays between this page and the extension: no AI is shown it.
export function StandardAnswers({ locale, legal, visa, f1Work, needsSponsor, voluntary, chosen }: {
  locale: Locale; legal: { authorized: string; sponsor: string }; visa: string | null; f1Work: string | null; needsSponsor: boolean | null; voluntary: VoluntaryAnswers;
  /** the voluntary questions the user has answered (lib/setup.ts voluntaryAnswered); the others say so instead of showing "Prefer not to say" as if picked */
  chosen: string[];
}) {
  const t = tFor(locale);
  const empty = t("还没填，这类题会留给你。", "Not filled in yet, so these questions are left to you.");
  const rows = [
    { label: t("现在能合法在美国工作吗", "Legally authorized to work in the US"), value: legal.authorized,
      note: visa === "f1_student" && legal.authorized === "Yes" ? F1_WORK_NOTE[locale] : "",
      why: !visa ? empty : legal.authorized ? t(`按你的身份：${VISA[visa]?.zh ?? visa}`, `From your status: ${VISA[visa]?.en ?? visa}`)
        : visa === "f1_student" ? f1WorkAsk(f1Work, locale)
        : t(`留空，由你本人回答（你的身份选的是「${VISA[visa]?.zh ?? visa}」）`, `Left blank for you to answer (your status is "${VISA[visa]?.en ?? visa}")`) },
    { label: t("需要公司担保签证吗", "Need visa sponsorship"), value: legal.sponsor, note: "",
      why: isF1(visa) ? t("你是 F-1：问「现在或将来」一律答需要", "You are on F-1: \"now or in the future\" is always Yes") : needsSponsor === null ? empty : legal.sponsor ? (needsSponsor ? t("你选了「需要」", "You chose Yes") : t("你选了「不需要」", "You chose No")) : t("留空，由你本人回答", "Left blank for you to answer") },
  ];
  return (
    <div className="rounded-lg border border-slate-200" data-form-answers>
      <div className="p-4">
        <h3 className="text-sm font-medium">{t("工作许可和担保", "Work authorization and sponsorship")}</h3>
        <dl className="mt-2 space-y-2 text-sm">
          {rows.map((r) => (
            <div key={r.label} data-legal={r.value || "blank"} className="sm:flex sm:items-baseline sm:gap-3">
              <dt className="text-slate-700 sm:w-64 sm:shrink-0">{r.label}</dt>
              <dd>{r.value && <b className="mr-2">{r.value}</b>}<span className="text-slate-500">{r.why}</span>
                {r.note && <span data-f1-note className="mt-0.5 block text-xs text-slate-500">{r.note}</span>}</dd>
            </div>
          ))}
        </dl>
        {sponsorDiffers(visa, needsSponsor) && <SponsorFix locale={locale} />}
        <p className="mt-2 text-xs text-slate-500">{t("换个问法，答案可能反过来，所以按题目的意思答；拿不准的题会留给你。", "The right answer can flip with the wording, so each one is answered by what the question asks; unclear ones are left to you.")}</p>
        <p className="mt-1 text-xs text-slate-500">{t("这两项来自「我的档案」里的「求职条件」。", "These come from \"What you look for\" in your profile.")} <a href="/profile#conditions" className="text-blue-700 underline">{t("去改 →", "Change →")}</a></p>
      </div>
      <div className="border-t border-slate-200 p-4">
        <h3 className="text-sm font-medium">{t("自愿回答的题", "Voluntary questions")}</h3>
        <VoluntaryFields locale={locale} voluntary={voluntary} chosen={chosen} />
      </div>
      <p className="border-t border-slate-200 px-4 py-3 text-xs text-slate-500">{t("签名、日期、同意条款和背景调查授权永远留给你本人。", "Signatures, dates, agreements and background check consent are always left to you.")}</p>
    </div>
  );
}

/** The voluntary self-identification answers (lib/voluntary.ts), one dropdown each, saved as soon as one is picked. On the settings page and in
 *  onboarding: "Prefer not to say" is always there and is what an unanswered one counts as. */
export function VoluntaryFields({ locale, voluntary, chosen }: { locale: Locale; voluntary: VoluntaryAnswers; chosen: string[] }) {
  const t = tFor(locale);
  return (
    <div data-voluntary-fields>
      <div className="mt-2 space-y-1">{VOLUNTARY_KEYS.map((k) => <One key={k} k={k} locale={locale} value={chosen.includes(k) ? voluntary[k] : null} />)}</div>
      <p className="mt-1 text-sm text-slate-600">{t("种族：表上只写 Asian 时，选东亚裔、南亚裔或东南亚裔也会填 Asian；表上分得更细时就填你选的那一项。退伍军人：没当过兵就选「从没服过兵役」。",
        "Race: on a form that only says Asian, East, South or Southeast Asian is filled in as Asian; on one that splits it, as the part you chose. Veteran: if you never served, choose \"Never served in the military\".")}</p>
      <p className="mt-1 text-sm text-slate-600">{t("表上有和你的选择完全对应的选项才会填，填好后标黄，提交前请看一眼；没有对应选项的留给你。没在这里列出的同类题，只在表上有「不愿透露」这一项时按它填。",
        "A question is filled only when the form has an option that says exactly your answer, and it is marked in yellow for you to look over before you submit; one with no such option is left to you. Other questions of this kind that are not listed here are answered \"Prefer not to say\" only when the form offers that option.")}</p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-500">
        <li>{t("这些题是自愿的，选「不愿透露」不影响你的申请。", "These are voluntary. \"Prefer not to say\" does not affect your application.")}</li>
        <li>{t("答案只存在这台电脑上，只用来准备和填写申请表。存好的答案不给你的 AI 看；你在对话里说的，会经过它。", "Your answers stay on this computer and are used only to prepare and fill forms. Your AI is not shown what is saved; what you say in a chat passes through it.")}</li>
      </ul>
    </div>
  );
}

function One({ k, locale, value }: { k: VoluntaryKey; locale: Locale; value: string | null }) {
  const t = tFor(locale);
  const { v, busy, pick, note, saidSomething } = useSaveOne<string>(locale, value, {
    body: (x) => ({ voluntary_answers: { [k]: x } }),
    said: () => tFor(locale)("已保存。之后打开的申请表用新的答案。", "Saved. Forms you open from now on use it."),
  });
  return (
    <div className="py-1">
      <label className="block text-sm sm:flex sm:items-center sm:gap-3">
        <span className="text-slate-700 sm:w-64 sm:shrink-0">{VOLUNTARY[k].label[locale]}</span>
        <select data-voluntary={k} value={v ?? ""} disabled={busy} onChange={(e) => void pick(e.target.value)}
          className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-3 py-1.5 sm:mt-0 sm:max-w-sm">
          {/* not chosen yet: forms get "Prefer not to say" meanwhile, and choosing it is a choice like any other */}
          {v == null && <option value="" disabled>{t("还没选（表上先按「不愿透露」填）", "Not chosen yet (forms say \"Prefer not to say\")")}</option>}
          {Object.entries(VOLUNTARY[k].values).map(([x, name]) => <option key={x} value={x}>{name[locale]}</option>)}
        </select>
      </label>
      {saidSomething && note}
    </div>
  );
}
