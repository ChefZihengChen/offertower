"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { companyWord } from "@/components/company";
import { sendKept } from "@/components/keep";
import { StepLink } from "@/components/StepLink";
import { addWhat, canAdd, costLine, quoteOf, reasonWord, stageWord, starting, stepWord, whereWord, whyNotMade, type Refused } from "@/components/stage-text";
import { toast } from "@/components/Toast";
import { box, btn, focusRing, link, tag } from "@/components/ui";
import { useGuardState } from "@/components/useGuardState";
import { CutList } from "./CutList";
import { atNow, poll, useJob, useLive, type Job } from "@/components/useStages";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText, send } from "@/lib/labels";
import type { Auto, Stage } from "@/lib/queue";
import type { Quota } from "@/lib/types";

// "材料定制中" on the page of jobs to apply to: what the AI is doing for each job, with "pause" and "undo" on every row and
// "pause all" above them. A row stays where it is while the page is open: paused, gone on, or finished ("in the list
// below"), so that no button moves away under the user's pointer.

export type MakingJob = Job & { cardId: number; posting: string | null };
type Tool = { id: string; name: string };

const MAKING: (Stage | null)[] = ["tailoring", "paused", "failed"];
/** Not the user's own doing: the whole line stopped. */
// (cut_*: a stop of all AI or of all writing paused the line, lib/guard; a stop of one job is said on that job's own row)
const STOPPED = ["quota", "signed_out", "not_subscription", "api_cap", "cut_all", "cut_all_ai", "cut_kind", "cut_kind_ai"];
const SHOWN = 5;

/** Failed first, then the ones being written, the paused ones, and the ones in line. */
const rank = (j: { stage: Stage | null; auto: Auto | null }) => (j.stage === "failed" ? 0 : j.stage === "paused" ? 2 : j.auto?.state === "queued" ? 3 : 1);

export function TailoringBlock({ locale, jobs, quota, tool, found }: { locale: Locale; jobs: MakingJob[]; quota: Quota; tool: Tool | null; found: Tool[] }) {
  const t = tFor(locale);
  const router = useRouter();
  const live = useLive();
  // the rows in the order this page first had them; the page is drawn again every time a job moves on
  const [seen, setSeen] = useState(jobs);
  const [rows, setRows] = useState(() => [...jobs].sort((a, b) => rank(a) - rank(b)));
  if (seen !== jobs) {
    setSeen(jobs);
    const fresh = new Map(jobs.map((j) => [j.cardId, j]));
    setRows([...rows.map((r) => fresh.get(r.cardId) ?? r), ...jobs.filter((j) => !rows.some((r) => r.cardId === j.cardId))]);
  }
  const [busy, setBusy] = useState<"pause" | "resume" | "switch" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const guard = useGuardState();

  const now = rows.map((r) => ({ r, at: atNow(live, r) }));
  const here = now.filter((x) => MAKING.includes(x.at.stage));
  const shown = now.filter((x) => MAKING.includes(x.at.stage) || x.at.stage === "ready");
  if (!shown.length) return null;
  const paused = here.filter((x) => x.at.stage === "paused"), going = here.filter((x) => x.at.stage === "tailoring" && x.at.auto);
  const stop = paused.map((x) => x.at.auto?.error ?? "").find((e) => STOPPED.includes(e));
  const other = found.find((f) => f.id !== tool?.id);

  async function all(action: "pause_all" | "resume_all") {
    const r = await sendKept("/api/cards/tailoring", { action });
    if (!r.ok) setErr(r.code);
    await poll();
    router.refresh();
  }
  async function run(what: "pause" | "resume" | "switch") {
    if (busy) return;
    setBusy(what);
    setErr(null);
    if (what === "switch") {
      const r = await send("/api/ai", { tool: other?.id });
      if (!r.ok) { setBusy(null); return setErr(r.code); }
    }
    await all(what === "pause" ? "pause_all" : "resume_all");
    setBusy(null);
  }
  const allOn = (look: string) => <button type="button" data-resume-all onClick={() => void run("resume")} disabled={!!busy} aria-busy={busy === "resume"} className={look}>{paused.length > 1 ? t(`全部继续（${paused.length} 个）`, `Resume all (${paused.length})`) : t("继续", "Resume")}</button>;

  // a long line of waiting jobs folds, so the finished ones stay on the first screen
  const folded = shown.length > SHOWN ? shown.filter((x, i) => i >= SHOWN && x.at.stage === "tailoring" && x.at.auto?.state === "queued") : [];
  const flat = shown.filter((x) => !folded.includes(x));
  const row = (x: (typeof shown)[number]) => <MakingRow key={x.r.cardId} locale={locale} job={x.r} quota={quota} ai={tool?.name ?? null} at={live.at} blockSays={!!stop && x.at.auto?.error === stop} />;
  // which jobs the box speaks of, and when each was paused: the guard's list, only those paused for the reason it says
  const cut = stop ? (guard?.tailorPaused ?? []).filter((p) => p.error === stop) : [];
  const why = stop ? whyNotMade(t, stop, { ai: tool?.name, count: cut.length || paused.filter((x) => x.at.auto?.error === stop).length }) : null;
  const no = err ? whyNotMade(t, err, { ai: tool?.name }) : null;
  return (
    <section data-making aria-labelledby="making-title" className="mt-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 id="making-title" className="text-base font-semibold">{here.length ? t(`材料定制中（${here.length}）`, `Tailoring (${here.length})`) : t("都写好了", "All done")}</h2>
        {here.length > 1 && (
          <div className="flex gap-2 max-sm:w-full sm:ml-auto">
            {going.length > 0 && <button type="button" data-pause-all onClick={() => void run("pause")} disabled={!!busy} aria-busy={busy === "pause"} className={`${btn.secondarySm} max-sm:flex-1`}>{t("全部暂停", "Pause all")}</button>}
            {paused.length > 1 && !why && allOn(`${btn.secondarySm} max-sm:flex-1`)}
          </div>
        )}
      </div>
      {why ? (
        <div data-stopped={stop} className={`mt-3 ${box.attention}`} role="status">
          <p>{(cut.length > 0 && why.lead) || why.text}</p>
          {cut.length > 0 && <CutList locale={locale} rows={cut} timeZone={guard?.timeZone} />}
          {cut.length > 0 && why.rest && <p className="mt-2">{why.rest}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {allOn(btn.primarySm)}
            {other && <button type="button" data-switch onClick={() => void run("switch")} disabled={!!busy} aria-busy={busy === "switch"} className={btn.secondarySm}>{t(`换成 ${other.name} 继续`, `Go on with ${other.name}`)}</button>}
            {why.next.map((n) => n !== "retry" && <StepLink key={n.href} to={n} />)}
          </div>
        </div>
      ) : going.length > 0 && <p className="mt-1 text-sm text-slate-600">{costLine(t, tool?.name ?? null)}{t("可以先去看别的岗位。", " Feel free to look at other jobs.")}</p>}
      {err && <p role="alert" className="mt-2 text-sm text-rose-700">{no?.text ?? errorText(locale, err)}{no?.next.map((n) => n !== "retry" && <span key={n.href} className="ml-2"><StepLink to={n} /></span>)}</p>}
      <ul className="mt-3 divide-y divide-slate-200 rounded-lg border border-slate-200">
        {flat.map(row)}
        {folded.length > 0 && (
          <li>
            <details>
              <summary className={`min-h-10 cursor-pointer rounded-sm px-4 py-2.5 text-sm text-slate-600 ${focusRing}`}>{t(`还有 ${folded.length} 个排队`, `${folded.length} more in line`)}</summary>
              <ul className="divide-y divide-slate-200 border-t border-slate-200">{folded.map(row)}</ul>
            </details>
          </li>
        )}
      </ul>
    </section>
  );
}

/** What the last draft was refused for, asked once for each time the job failed on the check (`when`; null: it did not). */
function useProblems(cardId: number, when: string | null): Refused[] {
  const [got, setGot] = useState<{ when: string; list: Refused[] } | null>(null);
  useEffect(() => {
    if (!when) return;
    let off = false;
    fetch(`/api/cards/${cardId}`).then((r) => (r.ok ? r.json() : null)).then((j: { problems?: Refused[] } | null) => {
      if (!off && Array.isArray(j?.problems)) setGot({ when, list: j.problems });
    }).catch(() => { /* the sentence without the detail stands; the job's own page has it too */ });
    return () => { off = true; };
  }, [cardId, when]);
  return got && got.when === when ? got.list : [];
}

/** at: when the server last answered (ms), so that "taking longer than usual" needs no clock of its own. */
function MakingRow({ locale, job, quota, ai, at, blockSays }: { locale: Locale; job: MakingJob; quota: Quota; ai: string | null; at: number; blockSays: boolean }) {
  const t = tFor(locale);
  const s = useJob(job, { locale, quota, view: "apply" });
  const name = job.company || job.title, about = [job.company, job.title].filter(Boolean).join(" · ");
  const { stage, auto } = s;
  const named = (w: string) => t(`${w}：${about}`, `${w}: ${about}`);
  const problems = useProblems(job.cardId, stage === "failed" && auto?.error === "check_failed" ? auto.since ?? "failed" : null);

  async function undo() {
    const to = await s.undo();
    if (!to) return;
    if (to.stage === "saved") toast({ text: t(`已撤销「${name}」，放回收藏夹了`, `Stopped tailoring ${name}; it is back in Saved jobs`), actions: [{ text: t("去收藏夹", "See Saved jobs"), href: "/saved" }] });
    else toast({ text: t(`已撤销「${name}」，不再定制`, `Stopped tailoring ${name}`), actions: [{ text: t("收藏起来", "Save it"), run: async () => { if (await s.save()) toast({ text: t(`已收藏「${name}」`, `Saved ${name}`) }); } }] });
  }

  const again = s.starting ? starting(t) : t("再试一次", "Try again");
  const button = (w: string, f: () => void) => <button type="button" onClick={f} disabled={s.starting} aria-busy={s.busy} aria-label={named(w)} className={`${btn.secondarySm} whitespace-nowrap max-sm:flex-1`}>{w}</button>;
  const undoIt = <button type="button" onClick={() => void undo()} aria-label={named(t("撤销", "Undo"))} className={`min-h-10 text-sm whitespace-nowrap sm:min-h-8 ${btn.text} max-sm:flex-1`}>{t("撤销", "Undo")}</button>;

  let says: ReactNode, acts: ReactNode, more: ReactNode = null;
  if (stage === "ready") says = <span className="text-emerald-800">{t("✓ 写好了，在下面", "✓ Done, in the list below")}</span>;
  else if (stage === "failed") {
    const first = problems[0], add = !first || canAdd(problems);
    const why = whyNotMade(t, auto?.error, { ai, posting: job.posting, whole: !add }) ?? whyNotMade(t, "other")!;
    says = <span className={tag.bad}>{stageWord(t, stage, auto)}</span>;
    more = (
      <>
        <p className="mt-1 text-slate-700">{why.text}</p>
        {first && (
          <p data-problem className="mt-1 break-words text-slate-900"><b className="font-medium">{whereWord(t, first.where)}</b>{t("：", ": ")}{reasonWord(t, first.problem)}
            {problems.length > 1 && <>{" "}<Link href={`/apply/${job.cardId}`} className={link}>{t("还有别处，看全部 →", "There is more, see all →")}</Link></>}
            {first.text && <span data-said className="block text-slate-600">{quoteOf(t, first, true)}</span>}</p>
        )}
        {first && add && <p data-add-what className="mt-1 text-slate-600">{addWhat(t)}</p>}
      </>
    );
    // adding experience does not help a resume that was too long, or could not be read
    acts = <>{why.next.filter((n) => n === "retry" || add || n.href !== "/profile#facts").map((n, i) => n === "retry" ? <span key="retry" className="contents">{i ? <button type="button" onClick={() => void s.tailor()} disabled={s.busy} aria-label={named(again)} className={`min-h-10 text-sm whitespace-nowrap sm:min-h-8 ${btn.text}`}>{again}</button> : button(again, () => void s.tailor())}</span>
      : <StepLink key={n.href} to={n} look={n.away ? btn.secondarySm : `inline-flex min-h-10 items-center text-sm sm:min-h-8 ${link}`} />)}{undoIt}</>;
  } else if (stage === "paused") {
    says = <><span className={tag.neutral}>{t("已暂停", "Paused")}</span>{auto?.step && !blockSays && <span className="text-slate-600">{t(`停在：${stepWord(t, auto.step)}`, `Stopped at: ${stepWord(t, auto.step)}`)}</span>}</>;
    acts = <>{button(t("继续", "Resume"), () => void s.resume())}{undoIt}</>;
  } else if (stage === "tailoring") {
    const slow = auto?.state === "running" && !!auto.since && at - Date.parse(auto.since) > 5 * 60_000;
    says = !auto ? <span className="text-slate-600">{stageWord(t, stage, auto)}</span>
      : auto.state === "queued" ? <span className={tag.neutral}>{stageWord(t, stage, auto)}</span>
      : <><span className={`${tag.info} animate-pulse motion-reduce:animate-none`}>{stepWord(t, auto.step) || stageWord(t, stage, auto)}</span>{slow && <span className="text-slate-600">{t("比平时久，还在做", "Taking longer than usual")}</span>}</>;
    // one the user's AI does in a chat cannot be paused from here: only taken back
    acts = <>{auto && button(t("暂停", "Pause"), () => void s.pause())}{undoIt}</>;
  } else return null;
  return (
    <li id={stage === "ready" ? undefined : `job-${job.cardId}`} data-making-row={job.cardId} data-stage={stage ?? ""} className="flex scroll-mt-20 flex-col gap-2 px-4 py-3 text-sm sm:flex-row sm:items-center sm:gap-4">
      <div className="min-w-0 sm:flex-1">
        <p className="break-words"><Link href={`/apply/${job.cardId}`} className={`rounded-sm hover:underline ${focusRing}`}><b className="text-base font-medium">{companyWord(t, job.company)}</b> <span className="text-slate-700 max-sm:block sm:ml-1">{job.title}</span></Link></p>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">{says}</p>
        {more}
        {s.refused && <p role="alert" className="mt-1 text-rose-700">{whyNotMade(t, s.refused)?.text ?? errorText(locale, s.refused)}{whyNotMade(t, s.refused)?.next.map((n) => n !== "retry" && <span key={n.href} className="ml-2"><StepLink to={n} /></span>)}</p>}
      </div>
      {acts && <div className="flex flex-wrap items-center gap-x-4 gap-y-1 sm:shrink-0">{acts}</div>}
    </li>
  );
}
