"use client";
import { useState } from "react";
import { field } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";
import { PLACES_IN_RANGE, placeText, ruleFigure, ruleText, dollars, type SalaryData } from "@/lib/salary-rule";

/** What is typed for the expected salary, every box as text: one object for the whole question, so a choice left and come back to keeps what was typed. */
export type SalaryDraft = { mode: SalaryData["mode"]; min: string; max: string; period: "year" | "hour"; at: string; adjust: string; floor: string; fallback: "self" | "fixed" };
const word = (n: number | undefined) => (n == null ? "" : String(n));
export const salaryDraft = (d: SalaryData | null): SalaryDraft => ({ mode: d?.mode ?? "default", min: word(d?.min), max: word(d?.max), period: d?.period ?? "year",
  at: word(d?.at ?? 50), adjust: word(d?.adjust), floor: word(d?.floor), fallback: d?.fallback ?? "self" });
/** What is sent to POST /api/answers beside { action, key, version } (lib/answers.ts cleanSalary checks it). */
export const salaryBody = (d: SalaryDraft) => ({ mode: d.mode, min: d.min, max: d.max, period: d.period, ...(d.mode === "range" ? { at: d.at, adjust: d.adjust, floor: d.floor, fallback: d.fallback } : {}) });
/** The rule typed so far, in one line, as the settings page shows it once it is saved. */
export function draftText(d: SalaryDraft) {
  const n = (s: string) => (s.trim() ? Number(s.replace(/[,$%\s]/g, "")) || undefined : undefined);
  return ruleText({ mode: "range", at: Number(d.at.replace(/[%\s]/g, "")), adjust: n(d.adjust), floor: n(d.floor), period: d.period, fallback: d.fallback, min: n(d.min), max: n(d.max) });
}

const row = "mt-1 flex flex-wrap items-end gap-x-2 gap-y-2";
const box = `${row} pl-[21px]`;   // under a radio button: in line with its words
const small = "mb-1 block text-xs text-slate-600";

/** The boxes for a figure of the user's own (min, max, per year or hour). */
function Figures({ locale, v, set, unit = false }: { locale: Locale; v: SalaryDraft; set: (x: Partial<SalaryDraft>) => void; /** the unit is chosen elsewhere: say it here */ unit?: boolean }) {
  const t = tFor(locale);
  const usd = !unit ? t("美元", "USD") : v.period === "hour" ? t("美元/小时", "USD per hour") : t("美元/年", "USD per year");
  return (
    <>
      <label className="block w-36"><span className={small}>{t(`最低（${usd}）`, `From (${usd})`)}</span><input className={field} inputMode="numeric" placeholder={v.period === "hour" ? "45" : "90,000"} value={v.min} onChange={(e) => set({ min: e.target.value })} /></label>
      <label className="block w-28"><span className={small}>{t("最高（可不填）", "To (optional)")}</span><input className={field} inputMode="numeric" value={v.max} onChange={(e) => set({ max: e.target.value })} /></label>
    </>
  );
}
function Per({ locale, v, set }: { locale: Locale; v: SalaryDraft; set: (x: Partial<SalaryDraft>) => void }) {
  const t = tFor(locale);
  return (
    <label className="block w-24"><span className={small}>{t("按", "Per")}</span>
      <select className={field} value={v.period} onChange={(e) => set({ period: e.target.value === "hour" ? "hour" : "year" })}>
        <option value="year">{t("年", "year")}</option><option value="hour">{t("小时", "hour")}</option></select></label>
  );
}

/** The user's own rule: where in the posted range, a few percent more or less, a floor, and what to do when no range is posted; with an example worked out. Onboarding shows it under a choice of its own (flush: from the left edge, where its choices and its button stand). */
export function Rule({ locale, v, set, flush = false }: { locale: Locale; v: SalaryDraft; set: (x: Partial<SalaryDraft>) => void; flush?: boolean }) {
  const line = flush ? row : box;
  const t = tFor(locale);
  // "my own percentage" stays chosen while a number is typed, also when it passes one that has a name (50)
  const [own, setOwn] = useState(!PLACES_IN_RANGE.some((p) => String(p.at) === v.at));
  const n = (s: string) => Number(s.replace(/[,$%\s]/g, ""));
  const at = v.at.trim() === "" ? NaN : n(v.at), adjust = v.adjust.trim() ? n(v.adjust) : 0, floor = v.floor.trim() ? n(v.floor) : undefined;
  const floored = v.floor.trim() !== "";
  const hourly = v.period === "hour", lo = hourly ? 40 : 100000, hi = hourly ? 60 : 140000;
  const ok = Number.isInteger(at) && at >= 0 && at <= 100 && Number.isInteger(adjust) && adjust >= -50 && adjust <= 100 && (floor === undefined || floor > 0);
  return (
    <div className="space-y-2" data-salary-rule>
      <div className={line}>
        <label className="block w-56"><span className={small}>{t("取原帖范围的", "In the posted range, take")}</span>
          <select className={field} data-salary-at value={own ? "own" : v.at} onChange={(e) => { const mine = e.target.value === "own"; setOwn(mine); set({ at: mine ? "" : e.target.value }); }}>
            {PLACES_IN_RANGE.map((p) => <option key={p.at} value={p.at}>{p.name[locale]}</option>)}
            <option value="own">{t("自己定百分比", "My own percentage")}</option></select></label>
        {own && (
          <label className="block w-48"><span className={small}>{t("位置（0 是最低，100 是最高）", "Position (0 bottom, 100 top)")}</span>
            <input className={field} data-salary-percent inputMode="numeric" placeholder="60" value={v.at} onChange={(e) => set({ at: e.target.value })} /></label>
        )}
        <label className="block w-44"><span className={small}>{t("再加减 %（可不填）", "Add or take off % (optional)")}</span>
          <input className={field} data-salary-adjust placeholder={t("如 5 或 -5", "e.g. 5 or -5")} value={v.adjust} onChange={(e) => set({ adjust: e.target.value })} /></label>
      </div>
      <div className={line}>
        <label className="block w-44"><span className={small}>{t("不低于（美元，可不填）", "Never below (USD, optional)")}</span>
          <input className={field} data-salary-floor inputMode="numeric" value={v.floor} onChange={(e) => set({ floor: e.target.value })} /></label>
        {/* one unit for the floor and the figure below: asked beside the first of them that is filled in */}
        {floored && <Per locale={locale} v={v} set={set} />}
      </div>
      <div className={line}>
        <label className="block w-56"><span className={small}>{t("原帖没写范围时", "When no range is posted")}</span>
          <select className={field} data-salary-fallback value={v.fallback} onChange={(e) => set({ fallback: e.target.value === "fixed" ? "fixed" : "self" })}>
            <option value="self">{t("留给我自己填", "Leave it for me")}</option><option value="fixed">{t("填我自己的数字", "Use my own figure")}</option></select></label>
        {v.fallback === "fixed" && <Figures locale={locale} v={v} set={set} unit={floored} />}
        {v.fallback === "fixed" && !floored && <Per locale={locale} v={v} set={set} />}
      </div>
      {ok && <p className={`${flush ? "" : "pl-[21px] "}text-xs text-slate-600`} data-salary-example>{(() => {
        const r = ruleFigure(lo, hi, hourly ? "hour" : "year", { at, adjust, floor }), place = placeText({ at, adjust });
        const range = `${dollars(lo)}–${dollars(hi)}`;
        return t(`例：原帖写 ${range}，会填 ${dollars(r.n)}（${r.floored ? "不低于你设的数" : place.zh}）。`, `Example: for a posted ${range}, the form says ${dollars(r.n)} (${r.floored ? "the least you set" : place.en}).`);
      })()}</p>}
    </div>
  );
}

/** "How should expected salary be answered?": the four ways, the boxes right under the one they belong to. Used in Settings, "Your answers"; any page that asks the
 *  question can show it. `name`: the radio group's name, one per page. */
export function SalaryFields({ locale, name, value, onChange }: { locale: Locale; name: string; value: SalaryDraft; onChange: (v: SalaryDraft) => void }) {
  const t = tFor(locale);
  const set = (x: Partial<SalaryDraft>) => onChange({ ...value, ...x });
  const ways = [
    ["default", t("照默认做法", "The default way"), t("按原帖薪资范围的四分之一分位取整填；原帖没写范围，就留给你自己填。", "The first quartile of the posted range, rounded; left for you when the posting gives no range.")],
    ["range", t("按我定的规则，从原帖范围里取", "My own rule, from the posted range"), t("比如中位数、最高数，或范围里的某个百分比。", "For example the median, the top, or some percentage of the way up.")],
    ["fixed", t("用我自己的数字或区间", "Use my own figure or range"), ""],
    ["self", t("每次都留给我自己填", "Always leave it for me"), t("每张表都标红，由你自己写数字。", "Marked in red on every form, for you to fill in.")],
  ] as const;
  return (
    <fieldset className="space-y-2 text-sm"><legend className="text-slate-700">{t("期望薪资这一题怎么填：", "How to answer expected salary:")}</legend>
      {ways.map(([m, label, sub]) => (
        <div key={m}>
          <label className="flex cursor-pointer items-start gap-2 py-0.5">
            <input type="radio" name={name} value={m} className="mt-1" checked={value.mode === m} onChange={() => set({ mode: m })} />
            <span><span className="text-slate-900">{label}</span>{sub && <span className="block text-xs text-slate-500">{sub}</span>}</span>
          </label>
          {m === "range" && value.mode === "range" && <Rule locale={locale} v={value} set={set} />}
          {m === "fixed" && value.mode === "fixed" && <div className={box}><Figures locale={locale} v={value} set={set} /><Per locale={locale} v={value} set={set} /></div>}
        </div>
      ))}
    </fieldset>
  );
}
