"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { shortDate } from "@/app/track/track-text";
import { AllCompanies, FillProgress, knownNames, OffConfirm, PRIMARY, SECOND, sendExtra, useFill, useTurnOff, type FillState } from "@/components/FillParts";
import { fillText } from "@/components/fill-text";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText } from "@/lib/labels";
import { extraLine } from "@/lib/refresh-core.mjs";
import { publishBig } from "./big-summary";

// "大公司岗位" in Settings (docs/specs/大公司岗位_自动补设计.md section 6): on or off, the daily pop-up, and the same progress as in
// the job library. Turning it off says first what goes and what stays, with the numbers of that moment, and takes a second press.
// What it says about itself is also what the section's one-line summary says (big-summary.tsx), at the same moment.
export function BigCompanies({ locale, initial, onboarded }: { locale: Locale; initial: FillState; onboarded: boolean }) {
  const t = tFor(locale);
  const router = useRouter();
  const { s, held, filling, rest, finished, heard, look, lost } = useFill(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const x = s.extra;
  const on = x.choice === "on";
  useEffect(() => { publishBig({ on, n: x.counts.in_library }); }, [on, x.counts.in_library]);
  async function act(body: Parameters<typeof sendExtra>[0]) {
    setBusy(true);
    setMsg(null);
    const r = await sendExtra(body);
    setBusy(false);
    if (!r.ok) { setMsg({ ok: false, text: errorText(locale, r.code) }); return; }
    heard(r.data.extra);
    if (r.data.started === false) setMsg({ ok: false, text: r.data.reason === "no_python" || s.status === "no_python" ? fillText.noPython(t) : fillText.notStarted(t) });
    void look();
  }
  const off = useTurnOff(locale, {
    onExtra: heard,
    onOff: (n) => {
      setMsg({ ok: true, text: n > 0 ? t(`关掉了，移除了 ${n.toLocaleString("en-US")} 个岗位。`, `Turned off. ${n.toLocaleString("en-US")} job${n === 1 ? "" : "s"} removed.`) : t("关掉了。", "Turned off.") });
      router.refresh();
    },
  });

  const today = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(s.now));
  const date = (d: string) => shortDate(d, today);
  const bar = on && filling && !x.skipped_today;
  const line = bar ? null : extraLine({ note: null, swapped: 0, extra: x, now: s.now }, t, date);
  const blocked = !onboarded ? t("建好档案后才会开始更新。", "This starts once your profile is set up.")
    : s.auto === false ? t("自动更新现在是关着的，所以不会自己下载。", "Automatic updates are off, so this won't download by itself.")
    : s.status === "no_python" ? fillText.noPython(t)
    : "";
  const names = knownNames(x.companies, 3);
  const n = x.counts.in_library;
  const wait = busy || off.busy;
  return (
    <div className="rounded-lg border border-slate-200 p-4 text-sm" data-big-companies={on ? "on" : "off"}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1 space-y-1.5">
          <p className="font-medium" data-big-state>
            {!on ? t("现在没开", "Off")
              : x.ever_ok || n > 0 ? t(`开着 · 岗位库里有 ${n.toLocaleString("en-US")} 个`, `On · ${n.toLocaleString("en-US")} job${n === 1 ? "" : "s"} in your library`) + (x.data_date ? t(`，数据日期 ${date(x.data_date)}`, `, data from ${date(x.data_date)}`) : "")
              : bar || x.skipped_today ? t("开着", "On")
              : x.quiet ? t("开着 · 有新数据时直接下载，不再问你", "On · downloads new data without asking")
              : t("开着 · 打开「岗位库」时先问你要不要更新", "On · asks before updating when you open the job library")}
          </p>
          <p className="text-slate-600">
            {x.quiet
              ? t(`有新数据时会直接下载${names.length ? ` ${names.join("、")} 等` : "大"}公司的岗位，不再问你（想先被问一下，勾上下面的选项）。`, `When there is new data, jobs from ${names.length ? `${names.join(", ")} and others` : "big companies"} are downloaded without asking (tick the box below to be asked first). `)
              : t(`每天第一次打开「岗位库」时，有新数据会先问你要不要下载，你点「下载」才加进${names.length ? ` ${names.join("、")} 等` : "大"}公司的岗位（取消勾选下面的选项，就不再问，直接下载）。`, `The first time you open the job library each day, if there is new data it asks before downloading; jobs from ${names.length ? `${names.join(", ")} and others` : "big companies"} are added only after you press Download (untick the box below to stop being asked and download directly). `)}
            {t("数据来自 Stapply，别人整理好的公开岗位数据。", "The data comes from Stapply, a public job dataset put together by someone else. ")}
            {t("第一次约 200 MB，以后有更新时再下载，通常更少。", "The first download is about 200 MB; later ones come only when the data is updated and are usually smaller.")}
          </p>
          <AllCompanies locale={locale} companies={x.companies} />
        </div>
        {/* -mt-[7px]: the 34px button centred on the 20px first line */}
        {!on ? <button type="button" disabled={wait} onClick={() => act({ choice: "on" })} className={`${PRIMARY} w-full shrink-0 sm:-mt-[7px] sm:w-auto`}>{busy ? "…" : t("打开，马上开始更新", "Turn on and start now")}</button>
          : !off.counts && <button type="button" disabled={wait} onClick={off.ask} className={`${SECOND} w-full shrink-0 sm:-mt-[7px] sm:w-auto`}>{off.busy ? "…" : t("关掉", "Turn off")}</button>}
      </div>
      {on && (
        <label className="mt-2 flex min-h-11 w-fit cursor-pointer items-center gap-2 sm:min-h-8">
          <input type="checkbox" checked={!x.quiet} disabled={wait} onChange={(e) => act({ quiet: !e.target.checked })} className="h-4 w-4" />
          {t("每天更新前弹窗告诉我", "Show a pop-up before adding each day")}
        </label>
      )}
      {blocked ? <p className="mt-3 text-amber-800" data-big-blocked>{blocked}</p>
        : bar ? (
          <div className="mt-3">
            <FillProgress locale={locale} held={held} now={s.now} lost={lost} rest={rest} finished={finished} />
            <button type="button" disabled={wait} onClick={() => act({ skipToday: true })} className="mt-1 inline-flex min-h-11 items-center underline disabled:opacity-40 sm:min-h-0">{fillText.skip(t)}</button>
          </div>
        ) : line && (
          <p className="mt-3 text-slate-700" role="status" data-extra-line={line.id}>
            {line.text}
            {line.action && <button type="button" disabled={wait} onClick={() => act(line.action === "continue" ? { continue: true } : { retry: true })} className="ml-2 inline-flex min-h-11 items-center underline disabled:opacity-40 sm:min-h-0">{line.action === "continue" ? fillText.resume(t) : fillText.retry(t)}</button>}
          </p>
        )}
      {off.counts && (
        <div className="mt-4 border-t border-slate-200 pt-4" data-big-confirm>
          <OffConfirm locale={locale} off={off}><p className="mt-1 text-slate-600">{t("以后再打开，要重新下载。", "Turning this back on downloads the data again.")}</p></OffConfirm>
        </div>
      )}
      {!off.counts && off.err && <p role="alert" className="mt-3 text-rose-700">{off.err}</p>}
      {msg && <p role={msg.ok ? "status" : "alert"} className={`mt-3 ${msg.ok ? "text-emerald-700" : "text-rose-700"}`}>{msg.text}</p>}
    </div>
  );
}
