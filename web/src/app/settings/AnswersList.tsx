"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { btn, field, tag } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";
import { send } from "@/lib/labels";

// "你的答案" in Settings (docs/specs/申请表答案记忆.md, phase one): every common question the forms ask again, with the user's answer when there is one
// and otherwise what the app does by default. One answer is changed here (the change goes into every material already made: the forms read it when
// they are opened), put back to the default way with "Undo" in its place, and each says who changed it last (you or your AI). Plain first version:
// the layout is for the interaction designer to refine.

type Who = "user" | "ai";
type L = { zh: string; en: string };
type Salary = { mode: "default" | "fixed" | "self"; min?: number; max?: number; period?: "year" | "hour" };
export type AnswerItem = { key: string; kind: "yesno" | "text" | "salary" | "places"; name: L; sample: string; fallback: L; stale: boolean; profile: boolean; interns: boolean;
  set: boolean; answer: string | null; data: Salary | null; expires_on: string | null; expired: boolean; by: Who | null; at: string | null; version: number; said: string | null };
export type AnswersData = { items: AnswerItem[]; count: number };
type Edit = { key: string; answer: string; mode: Salary["mode"]; min: string; max: string; period: "year" | "hour"; busy: boolean; err: string | null };
type Bar = { key: string; version: number; busy: boolean; err: string | null };

const ERR = {
  bad_value: { zh: "这个值不对，请检查后再存。", en: "That value does not fit this question. Check it and save again." },
  empty: { zh: "答案不能是空的。", en: "The answer cannot be empty." },
  too_long: { zh: "答案太长（最多 200 个字符）。", en: "The answer is too long (at most 200 characters)." },
  key_shaped: { zh: "这段话看起来像密码或密钥，不会被保存。", en: "That looks like a password or access key, so it is not saved." },
  changed: { zh: "这一项刚被改过（可能是你的 AI），已经刷新，请再看一眼。", en: "This answer was just changed (maybe by your AI). It has been refreshed: look again." },
  gone: { zh: "这一项刚被删掉，已经刷新。", en: "This answer was just deleted. It has been refreshed." },
} as Record<string, L>;

export function AnswersList({ locale, initial, places, never, neverNote }: { locale: Locale; initial: AnswersData; places: string; never: { key: string; name: L }[]; neverNote: L }) {
  const t = tFor(locale);
  const [items, setItems] = useState(initial.items);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [bars, setBars] = useState<Record<string, Bar>>({});
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const word = (l: L) => l[locale];
  const say = (code: string | undefined) => (code && ERR[code] ? word(ERR[code]) : t("没存上，请再试一次。", "It was not saved. Try again."));
  async function reload() {
    try { const r = await fetch("/api/answers", { cache: "no-store" }); if (r.ok) setItems(((await r.json()) as AnswersData).items); } catch { /* the page stays as it is */ }
  }
  const when = (at: string | null) => (mounted && at ? new Intl.DateTimeFormat(locale === "en" ? "en-US" : "zh-CN", { month: "short", day: "numeric" }).format(new Date(at)) : "");
  const shownAnswer = (i: AnswerItem) => {
    if (i.kind === "salary") {
      if (i.data?.mode === "self") return t("总是留给我自己填", "Always left for me");
      if (i.data?.mode === "default") return t("照默认做法（你同意过）", "The default way (you agreed)");
    }
    return i.answer ?? "";
  };

  function open(i: AnswerItem) {
    setEdit({ key: i.key, answer: i.kind === "salary" || i.kind === "yesno" ? (i.answer ?? "") : i.answer ?? "", mode: i.data?.mode ?? "default",
      min: i.data?.min != null ? String(i.data.min) : "", max: i.data?.max != null ? String(i.data.max) : "", period: i.data?.period ?? "year", busy: false, err: null });
  }
  async function save(i: AnswerItem) {
    if (!edit) return;
    setEdit({ ...edit, busy: true, err: null });
    const body = i.kind === "salary" ? { mode: edit.mode, min: edit.min, max: edit.max, period: edit.period } : { answer: edit.answer };
    const r = await send<{ item: AnswerItem }>("/api/answers", { action: "set", key: i.key, version: i.version, ...body });
    if (r.ok) {
      setItems((xs) => xs.map((x) => (x.key === i.key ? r.data.item : x)));
      setBars(({ [i.key]: _gone, ...rest }) => { void _gone; return rest; });
      setEdit(null);
      return;
    }
    if (r.code === "changed" || r.code === "gone") { await reload(); setEdit(null); }
    setEdit((e) => (e ? { ...e, busy: false, err: say(r.code) } : e));
  }
  async function reset(i: AnswerItem) {
    setBars((b) => ({ ...b, [i.key]: { key: i.key, version: 0, busy: true, err: null } }));
    const r = await send<{ removed: { version: number } }>("/api/answers", { action: "remove", key: i.key, version: i.version });
    if (r.ok) {
      setBars((b) => ({ ...b, [i.key]: { key: i.key, version: r.data.removed.version, busy: false, err: null } }));
      setItems((xs) => xs.map((x) => (x.key === i.key ? { ...x, set: false, answer: null, data: null, expires_on: null, expired: false, version: r.data.removed.version } : x)));
      return;
    }
    setBars(({ [i.key]: _gone, ...rest }) => { void _gone; return rest; });
    await reload();
  }
  async function undo(i: AnswerItem) {
    const bar = bars[i.key];
    if (!bar) return;
    setBars((b) => ({ ...b, [i.key]: { ...bar, busy: true, err: null } }));
    const r = await send<{ item: AnswerItem }>("/api/answers", { action: "restore", key: i.key, version: bar.version });
    if (r.ok) {
      setItems((xs) => xs.map((x) => (x.key === i.key ? r.data.item : x)));
      setBars(({ [i.key]: _gone, ...rest }) => { void _gone; return rest; });
      return;
    }
    setBars((b) => ({ ...b, [i.key]: { ...bar, busy: false, err: say(r.code) } }));
    await reload();
  }

  return (
    <div data-your-answers>
      <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
        {items.map((i) => {
          const bar = bars[i.key], editing = edit?.key === i.key ? edit : null;
          return (
            <li key={i.key} data-answer={i.key} data-set={i.set ? "yes" : "no"} className="px-4 py-3">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <b className="text-sm">{word(i.name)}</b>
                <span className="text-xs text-slate-500">{t("例如：", "e.g. ")}{i.sample}</span>
              </div>
              {bar ? (
                <p className="mt-1 text-sm text-slate-600" data-undo-bar>
                  {t("已恢复成默认做法。", "Back to the default way.")}{" "}
                  <button type="button" className={btn.text} disabled={bar.busy} onClick={() => void undo(i)}>{t("撤销", "Undo")}</button>
                  {bar.err && <span className="ml-2 text-rose-700">{bar.err}</span>}
                </p>
              ) : i.profile ? (
                <p className="mt-1 text-sm text-slate-600">
                  {places ? <><b className="mr-2 font-medium text-slate-900" data-answer-value>{places}</b>{t("取自「我的档案」里的目标地点。", "Taken from the target places in your profile.")}</>
                    : <>{word(i.fallback)}</>}{" "}
                  <Link href="/profile" className="text-blue-700 underline underline-offset-2">{t("在档案里改 →", "Change in your profile →")}</Link>
                </p>
              ) : i.set ? (
                <p className="mt-1 text-sm text-slate-600">
                  <b className="mr-2 font-medium text-slate-900" data-answer-value>{shownAnswer(i)}</b>
                  <span className="text-xs text-slate-500">{i.by === "ai" ? t("你的 AI 按你的话存的", "Saved by your AI from your words") : t("你自己设的", "Set by you")}{when(i.at) && ` · ${when(i.at)}`}</span>
                  {i.expires_on && !i.expired && <span className="ml-2 text-xs text-slate-500">{t(`有效到 ${i.expires_on}`, `valid until ${i.expires_on}`)}</span>}
                  {i.expired && <span className={`ml-2 ${tag.attention}`} data-expired>{t("已过期，不会再填：请重新确认", "Expired, no longer filled in: please confirm again")}</span>}
                </p>
              ) : (
                <p className="mt-1 text-sm text-slate-500">{t("现在的默认做法：", "What happens now: ")}{word(i.fallback)}</p>
              )}
              {editing && (
                <form className="mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); void save(i); }} data-answer-form>
                  {i.kind === "yesno" && (
                    <fieldset className="flex gap-4 text-sm"><legend className="sr-only">{word(i.name)}</legend>
                      {["Yes", "No"].map((v) => (
                        <label key={v} className="flex items-center gap-1.5"><input type="radio" name={`a-${i.key}`} checked={editing.answer === v} onChange={() => setEdit({ ...editing, answer: v })} />{v === "Yes" ? t("是 (Yes)", "Yes") : t("否 (No)", "No")}</label>
                      ))}
                    </fieldset>
                  )}
                  {i.kind === "text" && (
                    <label className="block text-sm"><span className="sr-only">{word(i.name)}</span>
                      <input className={field} value={editing.answer} maxLength={200} onChange={(e) => setEdit({ ...editing, answer: e.target.value })}
                        placeholder={i.key === "start_date" ? t("例如：2027-06-01，或「录用后两周」", "e.g. 2027-06-01, or two weeks after an offer") : t("写成表上要填的话（英文）", "Write it the way the form should say it (in English)")} /></label>
                  )}
                  {i.kind === "salary" && (
                    <div className="space-y-2 text-sm">
                      {([["default", t("照默认做法：按原帖薪资范围的四分之一分位填；原帖没写就留给我自己填", "The default way: the first quartile of the posted range; left for me when the posting gives none")],
                        ["fixed", t("用我自己的数字或区间", "Use my own figure or range")], ["self", t("总是留给我自己填", "Always leave it for me to fill in")]] as const).map(([m, label]) => (
                        <label key={m} className="flex items-start gap-1.5"><input type="radio" name={`a-${i.key}`} className="mt-1" checked={editing.mode === m} onChange={() => setEdit({ ...editing, mode: m })} /><span>{label}</span></label>
                      ))}
                      {editing.mode === "fixed" && (
                        <div className="flex flex-wrap items-end gap-2 pl-5">
                          <label className="block"><span className="block text-xs text-slate-500">{t("最低（美元）", "From (USD)")}</span><input className={`${field} w-32`} inputMode="numeric" value={editing.min} onChange={(e) => setEdit({ ...editing, min: e.target.value })} /></label>
                          <label className="block"><span className="block text-xs text-slate-500">{t("最高（可不填）", "To (optional)")}</span><input className={`${field} w-32`} inputMode="numeric" value={editing.max} onChange={(e) => setEdit({ ...editing, max: e.target.value })} /></label>
                          <label className="block"><span className="block text-xs text-slate-500">{t("按", "Per")}</span>
                            <select className={`${field} w-28`} value={editing.period} onChange={(e) => setEdit({ ...editing, period: e.target.value === "hour" ? "hour" : "year" })}>
                              <option value="year">{t("年", "year")}</option><option value="hour">{t("小时", "hour")}</option></select></label>
                        </div>
                      )}
                    </div>
                  )}
                  {i.stale && <p className="text-xs text-slate-500">{t("这类答案会变，存下来 90 天后会请你再确认一次。", "This kind of answer goes stale: you will be asked to confirm it again after 90 days.")}</p>}
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="submit" className={btn.primarySm} disabled={editing.busy}>{t("保存", "Save")}</button>
                    <button type="button" className={btn.secondarySm} onClick={() => setEdit(null)}>{t("取消", "Cancel")}</button>
                    {editing.err && <span role="alert" className="text-sm text-rose-700">{editing.err}</span>}
                  </div>
                </form>
              )}
              {!editing && !bar && !i.profile && (
                <div className="mt-1.5 flex gap-3 text-sm">
                  <button type="button" className={btn.text} onClick={() => open(i)}>{i.set ? t("改", "Change") : t("设置", "Set")}</button>
                  {i.set && <button type="button" className={btn.text} onClick={() => void reset(i)}>{t("恢复默认", "Back to default")}</button>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-xs text-slate-500" data-never>{word(neverNote)}{" "}{never.map((n) => word(n.name)).join(locale === "zh" ? "、" : ", ")}</p>
    </div>
  );
}
