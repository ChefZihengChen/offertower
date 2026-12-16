"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { shortDate } from "@/app/track/track-text";
import { AllCompanies, knownNames, sendExtra } from "@/components/BigCompanyAsk";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText } from "@/lib/labels";
import { extraLine, type ExtraView } from "@/lib/refresh-core.mjs";

// "大公司岗位" on the profile (docs/specs/大公司岗位_设计.md section 5): the switch for the optional jobs from outside data. Turning
// it off says first what goes and what stays, with the real numbers, and takes a second press.

type S = { extra: ExtraView; auto: boolean; status: string | null; now: number };

export function BigCompanies({ locale, initial, onboarded }: { locale: Locale; initial: S; onboarded: boolean }) {
  const t = tFor(locale);
  const router = useRouter();
  const [s, setS] = useState(initial);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [retried, setRetried] = useState(false);
  const question = useRef<HTMLHeadingElement>(null);
  const x = s.extra;
  const on = x.choice === "on";
  // Something is on its way (or was just asked for): look every 5 seconds, so the numbers here follow. Otherwise the page stands still.
  const moving = on && (x.phase != null || retried);
  useEffect(() => {
    if (!moving) return;
    const h = window.setInterval(async () => {
      if (document.hidden) return;
      try {
        const r = await fetch("/api/refresh/status", { cache: "no-store" });
        if (!r.ok) return;
        const next = (await r.json()) as S;
        setS(next);
        if (next.extra.phase != null) setRetried(false);
      } catch { /* the next tick asks again */ }
    }, 5_000);
    return () => window.clearInterval(h);
  }, [moving]);
  useEffect(() => { if (asking) question.current?.focus(); }, [asking]);

  // "trying again" is only said until the try shows up as a phase, or for a short while when another update goes first
  useEffect(() => {
    if (!retried) return;
    const h = window.setTimeout(() => setRetried(false), 20_000);
    return () => window.clearTimeout(h);
  }, [retried]);

  /** The numbers in the question are read when it is opened, not when the page was. */
  async function ask() {
    setMsg(null);
    setBusy(true);
    try {
      const r = await fetch("/api/refresh/status", { cache: "no-store" });
      if (r.ok) setS((await r.json()) as S);
    } catch { /* the numbers the page has will do */ }
    setBusy(false);
    setAsking(true);
  }
  async function act(body: Parameters<typeof sendExtra>[0]) {
    setBusy(true);
    setMsg(null);
    const r = await sendExtra(body);
    setBusy(false);
    if (!r.ok) {
      const now = r.data?.extra as ExtraView | undefined;   // switched in another tab: show what it is now
      if (r.status === 409 && now) setS((o) => ({ ...o, extra: now }));
      else setMsg({ ok: false, text: errorText(locale, r.code) });
      return null;
    }
    setS((o) => ({ ...o, extra: r.data.extra, now: Date.now() }));
    return r.data;
  }
  async function turnOff() {
    const r = await act({ choice: "off" });
    if (!r) return;
    setAsking(false);
    const n = r.removed ?? 0;
    setMsg({ ok: true, text: n > 0 ? t(`关掉了，移除了 ${n} 个岗位。`, `Turned off. ${n} job${n === 1 ? "" : "s"} removed.`) : t("关掉了。", "Turned off.") });
    router.refresh();
  }

  const today = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(s.now));
  const date = (d: string) => shortDate(d, today);
  // the same sentence as the line on Today, without "jobs updated ..."
  const line = extraLine({ note: null, swapped: 0, extra: x, now: s.now }, t, date);
  const blocked = !onboarded ? t("建好档案后才会开始下载。", "The download starts once your profile is set up.")
    : !s.auto ? t("自动更新现在是关着的，所以不会自己下载。", "Automatic updates are off, so this won't download by itself.")
    : s.status === "no_python" ? t("没找到 Python，现在下载了也用不上。装好 Python 3 后重启网页。", "Python was not found, so the data can't be used yet. Install Python 3 and restart the web app.")
    : "";
  const names = knownNames(x.companies, 3);
  const c = x.counts;
  const jobs = (n: number) => `${n} job${n === 1 ? "" : "s"}`;
  const primary = "min-h-11 w-full shrink-0 rounded-md bg-blue-700 px-4 py-1.5 text-white hover:bg-blue-800 disabled:opacity-40 sm:min-h-0 sm:w-auto";
  const second = "min-h-11 w-full shrink-0 rounded-md border border-slate-300 bg-white px-4 py-1.5 hover:bg-slate-50 disabled:opacity-40 sm:min-h-0 sm:w-auto";
  return (
    <div className="rounded-lg border border-slate-200 p-4 text-sm" data-big-companies={on ? "on" : "off"}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1 space-y-1.5">
          <p className="font-medium" data-big-state>
            {!on ? t("现在没开", "Off")
              : x.ever_ok || c.in_library > 0 ? t(`开着 · 岗位库里有 ${c.in_library} 个`, `On · ${jobs(c.in_library)} in your library`) + (x.data_date ? t(`，数据日期 ${date(x.data_date)}`, `, data from ${date(x.data_date)}`) : "")
              : t("开着 · 还没下载好", "On · not downloaded yet")}
          </p>
          <p className="text-slate-600">
            {names.length > 0 && t(`补上 ${names.join("、")} 等公司的岗位。`, `Adds jobs from ${names.join(", ")} and others. `)}
            {t("数据来自 Stapply，别人整理好的公开岗位数据，可能比官网慢。", "The data comes from Stapply, a public job dataset put together by someone else. It can lag behind company sites.")}
          </p>
          {!on && <p className="text-slate-600">{t("第一次大约下载 200 MB，要几分钟，之后还要整理一会儿。建议连着 Wi-Fi。", "The first download is about 200 MB and takes a few minutes; sorting the jobs takes a little longer. Wi-Fi is best.")}</p>}
          <AllCompanies locale={locale} companies={x.companies} />
        </div>
        {!on ? <button type="button" disabled={busy} onClick={() => act({ choice: "on" })} className={primary}>{busy ? "…" : t("补上", "Add them")}</button>
          : !asking && <button type="button" disabled={busy} onClick={ask} className={second}>{busy ? "…" : t("关掉", "Turn off")}</button>}
      </div>
      {blocked ? <p className="mt-3 text-amber-800" data-big-blocked>{blocked}</p>
        : on && retried ? <p className="mt-3 text-slate-700" role="status">{t("好，马上再试一次。", "OK, trying again now.")}</p>
        : on && line && (
          <p className="mt-3 text-slate-700" role="status" data-extra-line={line.id}>
            {line.text}
            {(x.problem === "failed" || x.problem === "partial") && x.phase == null && <button type="button" disabled={busy} onClick={async () => { if (await act({ retry: true })) setRetried(true); }} className="ml-2 underline disabled:opacity-40">{t("现在再试", "Try now")}</button>}
          </p>
        )}
      {on && asking && (
        <div className="mt-4 border-t border-slate-200 pt-4" data-big-confirm>
          <h3 ref={question} tabIndex={-1} className="font-semibold focus:outline-none">{t("确定关掉吗？", "Turn this off?")}</h3>
          {x.phase != null && <p className="mt-1">{t("下载会停下。", "The download will stop.")}</p>}
          {c.will_remove > 0 || c.will_remove_undecided > 0 ? (
            <>
              <p className="mt-2 text-slate-500">{t("会移除", "Removed")}</p>
              <ul className="list-disc pl-5">
                <li>{t(`岗位库里的 ${c.will_remove} 个大公司岗位`, `${c.will_remove} big-company job${c.will_remove === 1 ? "" : "s"} in your library`)}</li>
                {c.will_remove_undecided > 0 && <li>{t(`「今天的岗位」里你还没选的 ${c.will_remove_undecided} 个`, `${c.will_remove_undecided} you haven't decided on in Today`)}</li>}
              </ul>
            </>
          ) : <p className="mt-2">{t("岗位库里没有要移除的大公司岗位，关掉后不再下载。", "There are no big-company jobs to remove. Nothing more will be downloaded.")}</p>}
          <p className="mt-2 text-slate-500">{t("会保留", "Kept")}</p>
          {c.will_keep > 0
            ? <ul className="list-disc pl-5"><li>{t(`你标过想投、已投或不合适的 ${c.will_keep} 个，做好的简历和答案也都在`, `${c.will_keep} you marked Want, Applied or Not a fit, with the resumes and answers already made`)}</li></ul>
            : <p>{t("你还没有标过大公司岗位，没有要保留的", "You haven't marked any big-company jobs, so there is nothing to keep")}</p>}
          <p className="mt-2 text-slate-600">{c.will_remove_undecided > 0 && t("今天的推荐会变少，不会马上补新的。", "Today's picks will get shorter and won't be refilled right away. ")}{t("以后再打开，要重新下载。", "Turning this back on downloads the data again.")}</p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <button type="button" disabled={busy} onClick={turnOff} className="min-h-11 w-full rounded-md bg-slate-900 px-4 py-1.5 text-white hover:bg-slate-700 disabled:opacity-40 sm:min-h-0 sm:w-auto">{busy ? t("正在移除…", "Removing…") : t("关掉并移除", "Turn off and remove")}</button>
            <button type="button" disabled={busy} onClick={() => setAsking(false)} className={second}>{t("先不关", "Keep it on")}</button>
          </div>
        </div>
      )}
      {msg && <p role={msg.ok ? "status" : "alert"} className={`mt-3 ${msg.ok ? "text-emerald-700" : "text-rose-700"}`}>{msg.text}</p>}
    </div>
  );
}
