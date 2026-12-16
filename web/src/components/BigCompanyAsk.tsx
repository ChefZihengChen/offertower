"use client";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText, send } from "@/lib/labels";
import type { ExtraView } from "@/lib/refresh-core.mjs";

// The optional big-company jobs (docs/specs/大公司岗位_设计.md): the one question on Today, and the pieces it shares with the
// switch on the profile page (app/profile/BigCompanies.tsx). Nothing here asks the source anything before the user said yes:
// the company names come from the project's own list, and the download size is a sentence, measured on 2026-12-15.

/** The well-known names, as people say them, and as the company list writes them. Only those on the list are shown. */
const KNOWN: [string, string][] = [["NVIDIA", "NVIDIA"], ["Amazon", "Amazon.com"], ["Google", "Google"], ["Apple", "Apple"], ["Meta", "Meta Platforms"], ["Tesla", "Tesla"], ["TikTok", "TikTok"]];
const plain = (name: string) => KNOWN.find(([, n]) => n === name)?.[0] ?? name;
/** The first `n` well-known companies that are on the list. */
export const knownNames = (companies: string[], n = KNOWN.length) => KNOWN.filter(([, name]) => companies.includes(name)).slice(0, n).map(([say]) => say);

export function AllCompanies({ locale, companies }: { locale: Locale; companies: string[] }) {
  const t = tFor(locale);
  if (!companies.length) return null;
  return (
    <details className="mt-1">
      <summary className="cursor-pointer text-slate-600 underline">{t("看全部公司", "See all companies")}</summary>
      <p className="mt-1 text-slate-600" data-all-companies>{companies.map(plain).join(t("、", ", "))}</p>
    </details>
  );
}

// ------------------------------------------------------------------------------------------------ the switch's door

export type ExtraReply = { ok: boolean; removed?: number; kept?: number; extra: ExtraView };
const CHANGED = "oj-extra-changed";
/** Change the switch, or try again now. When it worked, the status line on this page is told at once (onExtraChanged). */
export async function sendExtra(body: { choice: "on" | "off" } | { retry: true }) {
  const r = await send<ExtraReply>("/api/refresh/extra", body);
  if (r.ok) window.dispatchEvent(new CustomEvent(CHANGED, { detail: r.data.extra }));
  return r;
}
export function onExtraChanged(f: (x: ExtraView) => void) {
  const h = (e: Event) => f((e as CustomEvent<ExtraView>).detail);
  window.addEventListener(CHANGED, h);
  return () => window.removeEventListener(CHANGED, h);
}

// ------------------------------------------------------------------------------------------------ the question

function Part({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="sm:grid sm:grid-cols-[5.5rem_1fr] sm:gap-2">
      <dt className="font-medium text-slate-900 sm:font-normal sm:text-slate-500">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

/** Asked once on Today. `show` is decided by the page when it opens and kept: answering "did you apply?" above refreshes the
 *  page, and this must not pop up under the user's pointer then. */
export function BigCompanyAsk({ locale, show: fromServer, companies }: { locale: Locale; show: boolean; companies: string[] }) {
  const t = tFor(locale);
  const router = useRouter();
  const [show] = useState(fromServer);
  const [said, setSaid] = useState<"on" | "off" | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (!show || said === "on") return null;   // "on": the status line above says what happens now
  if (said === "off") return <p role="status" data-big-ask="off" className="mb-4 text-sm text-slate-500">{t("好，先不补。想要的时候，去「我的档案」里打开。", "OK, not adding them. You can turn this on in your profile.")}</p>;

  async function answer(choice: "on" | "off") {
    setBusy(true);
    setErr("");
    const r = await sendExtra({ choice });
    setBusy(false);
    if (!r.ok) return setErr(errorText(locale, r.code));
    setSaid(choice);
    router.refresh();   // also lets the swipe deck measure its height again
  }
  const names = knownNames(companies);
  const btn = "min-h-11 flex-1 rounded-md px-5 py-2 disabled:opacity-40 sm:min-h-0 sm:flex-none";
  return (
    <section data-big-ask="" className="mb-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-800" aria-labelledby="big-ask-title">
      <h2 id="big-ask-title" className="font-semibold">{t("要不要补上大公司的岗位？", "Add jobs from big companies?")}</h2>
      <dl className="mt-2 space-y-1.5">
        <Part label={t("补哪些", "Companies")}>
          {names.length > 0 && t(`${names.join("、")} 等。`, `${names.join(", ")} and others. `)}
          {t("我们读不了这些公司的招聘页，所以岗位库里缺它们。", "We can't read their career pages ourselves, so their jobs are missing here.")}
          <AllCompanies locale={locale} companies={companies} />
        </Part>
        <Part label={t("数据来自", "Source")}>{t("Stapply，别人整理好的公开岗位数据。可能比官网慢，投之前要先打开官网确认岗位还在。", "Stapply, a public job dataset put together by someone else. It can lag behind, so check the company site before you apply.")}</Part>
        <Part label={t("要下载", "Download")}>{t("第一次大约 200 MB，下载要几分钟，之后还要整理一会儿。建议连着 Wi-Fi，网页照常用。", "About 200 MB the first time. The download takes a few minutes, and sorting the jobs takes a little longer. Wi-Fi is best; you can keep using the app.")}</Part>
      </dl>
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={busy} onClick={() => answer("on")} className={`${btn} bg-blue-700 text-white hover:bg-blue-800`}>{busy ? "…" : t("补上", "Add them")}</button>
        <button type="button" disabled={busy} onClick={() => answer("off")} className={`${btn} border border-slate-300 bg-white hover:bg-slate-100`}>{t("先不用", "Not now")}</button>
      </div>
      <p className="mt-2 text-xs text-slate-500">{t("只是下载岗位，你的资料不会发出去。以后在「我的档案」里随时能开关。", "This only downloads jobs; none of your information is sent. You can switch it on or off in your profile any time.")}</p>
      {err && <p className="mt-2 text-rose-700" role="alert">{err}</p>}
    </section>
  );
}
