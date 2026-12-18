"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { companyWord } from "@/components/company";
import { toast } from "@/components/Toast";
import { btn, focusRing, link, tag } from "@/components/ui";
import { atNow, press, useJob, useLive, type Job } from "@/components/useStages";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText } from "@/lib/labels";
import type { Quota } from "@/lib/types";
import { ApplyButtons, ApplyStop } from "./AutoApply";
import { tellMark } from "./batch-store";
import { ByTag } from "./ByTag";
import { LookTag, WrongTag } from "./LookTag";
import { RetailorLine } from "./RetailorLine";
import { ListRow } from "./StartArea";
import { canFill, useAutoApply, type ApplyJob } from "./useAutoApply";

// The jobs whose materials are finished: open the posting, let the extension fill the form, or say it was sent.

export type ReadyJob = Job & ApplyJob & { cardId: number;
  /** the day its application page was opened, as shown ("12/16") */
  opened: string | null;
  /** the profile changed after these materials were written */
  stale: boolean;
  /** and all that is written in them still matches it */
  fits: boolean;
  /** how many answers the user should read before the form is filled */
  look: number;
  /** how many places of the resume do not match the user's facts */
  wrong: number;
  /** and each of those is only to be looked at again, because a fact under it changed */
  maybe: boolean;
  /** there are finished materials (a job that closed before they were has none) */
  written: boolean };

export function ReadyList({ locale, jobs, quota, ai }: { locale: Locale; jobs: ReadyJob[]; quota: Quota; ai: string | null }) {
  const live = useLive();
  // the order this page first had them in; one finished while it is open goes to the end, so no button moves away
  const [seen, setSeen] = useState(jobs);
  const [order, setOrder] = useState(() => jobs.map((j) => j.cardId));
  const [fresh, setFresh] = useState<number[]>([]);
  const [why, setWhy] = useState<number | null>(null);   // the one row whose explanation is open
  if (seen !== jobs) {
    setSeen(jobs);
    const add = jobs.filter((j) => !order.includes(j.cardId)).map((j) => j.cardId);
    if (add.length) { setOrder([...order, ...add]); setFresh([...fresh, ...add]); }
  }
  const at = (j: ReadyJob) => { const i = order.indexOf(j.cardId); return i < 0 ? order.length : i; };
  const rows = [...jobs].sort((a, b) => Number(a.closed) - Number(b.closed) || at(a) - at(b));
  if (!rows.some((j) => { const s = atNow(live, j).stage; return s === "ready" || s === "closed"; })) return null;
  return (
    <ul data-ready className="mt-3 divide-y divide-slate-200 rounded-lg border border-slate-200 empty:hidden">
      {rows.map((j) => <ListRow key={j.cardId} id={j.cardId}><ReadyRow locale={locale} job={j} quota={quota} ai={ai} fresh={fresh.includes(j.cardId)} shown={why === j.cardId} show={setWhy} /></ListRow>)}
    </ul>
  );
}

function ReadyRow({ locale, job, quota, ai, fresh, shown, show }: { locale: Locale; job: ReadyJob; quota: Quota; ai: string | null; fresh: boolean; shown: boolean; show: (id: number | null) => void }) {
  const t = tFor(locale);
  const s = useJob(job, { locale, quota, view: "apply" });
  const a = useAutoApply(job, shown, show);
  const [busy, setBusy] = useState(false);
  const name = job.company || job.title, about = [job.company, job.title].filter(Boolean).join(" · ");
  const ref = { cardId: job.cardId };

  // recorded by the extension after the user pressed Submit: the row goes, and one line says where it went
  const mine = useRef(false), was = useRef(s.stage);
  useEffect(() => {
    if (was.current !== "applied" && s.stage === "applied" && !mine.current)
      toast({ text: t(`「${name}」已投`, `${name}: applied`), actions: [{ text: t("去投递跟进 →", "See Applications →"), href: `/track#job-${job.cardId}` }] });
    was.current = s.stage;
  }, [s.stage, name, job.cardId, t]);

  async function send(action: string) {
    setBusy(true);
    const r = await press(ref, action);
    setBusy(false);
    if (!r.ok) toast({ bad: true, text: errorText(locale, r.code) });
    return r.ok;
  }
  async function applied() {
    mine.current = true;
    if (!(await send("applied"))) { mine.current = false; return; }
    tellMark(job.cardId, true);   // saved: the extension's batch says the same
    toast({ text: t(`「${name}」记为已投`, `${name} marked as applied`), actions: [
      { text: t("撤销", "Undo"), run: async () => { if (await send("unapplied")) tellMark(job.cardId, false); mine.current = false; } },
      { text: t("去投递跟进 →", "See Applications →"), href: `/track#job-${job.cardId}` }] });
  }
  async function remove() {
    show(null);
    if (!(await send("remove"))) return;
    // the materials are kept: "undo" puts the job back with them, nothing is written again
    toast({ text: t(`已移除「${name}」`, `${name} removed`), actions: job.written ? [{ text: t("撤销", "Undo"), run: () => void send("restore") }] : undefined });
  }

  if (s.stage !== "ready" && s.stage !== "closed") return null;
  const closed = s.stage === "closed";
  const small = `inline-flex min-h-10 items-center whitespace-nowrap text-sm sm:min-h-8`;
  const named = (w: string) => t(`${w}：${about}`, `${w}: ${about}`);
  return (
    <div data-ready-row={job.cardId} className={`px-4 py-3 ${closed ? "bg-slate-50" : ""}`}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
        <div className="min-w-0 sm:flex-1">
          <p className="break-words"><Link href={`/apply/${job.cardId}`} className={`rounded-sm hover:underline ${focusRing}`}><b className="font-medium">{companyWord(t, job.company)}</b> <span className="text-sm text-slate-700 max-sm:block sm:ml-1">{job.title}</span></Link></p>
          <p className="mt-1 flex flex-wrap items-center gap-2 empty:hidden">
            {fresh && !closed && <span data-fresh className={tag.good}>{t("刚写好", "Just finished")}</span>}
            {!closed && <ByTag by={job.by} sample={job.sample} auth={job.auth} locale={locale} />}
            {!closed && <WrongTag locale={locale} cardId={job.cardId} n={job.wrong} maybe={job.maybe} job={about} />}
            {!closed && <LookTag locale={locale} cardId={job.cardId} n={job.look} job={about} />}
          </p>
        </div>
        <ApplyButtons locale={locale} a={closed ? { ...a, job: { ...job, closed: true } } : a} />
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-5 max-sm:justify-between">
        {/* a job without a link has "see materials" as its main button already (ApplyButtons) */}
        {job.written && (closed || (!!job.posting && (job.auth === "fill" || !!job.sample)) || canFill(job)) && <Link href={`/apply/${job.cardId}`} aria-label={named(t("看材料", "See materials"))} className={`${small} ${link}`}>{t("看材料", "See materials")}</Link>}
        {!closed && <button type="button" data-applied onClick={() => void applied()} disabled={busy} aria-label={named(t("我已投", "I applied"))} className={`${small} ${btn.text}`}>{t("我已投", "I applied")}</button>}
        <button type="button" data-remove onClick={() => void remove()} disabled={busy} aria-label={named(t("移除", "Remove"))} className={`${small} ${btn.text}`}>{t("移除", "Remove")}</button>
        {job.opened && <span className="text-sm text-slate-500 sm:ml-auto">{t(`${job.opened} 打开过`, `Opened ${job.opened}`)}</span>}
      </div>
      {!closed && <RetailorLine locale={locale} s={s} stale={job.stale} fits={job.fits} ai={ai} about={about} posting={job.posting} />}
      <ApplyStop locale={locale} a={a} onRemove={() => void remove()} className="mt-2" />
    </div>
  );
}
