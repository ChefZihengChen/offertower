"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { resumeAi, stopAi } from "@/components/guard-client";
import { onwardFillText } from "@/components/guard-text";
import { aiLogLink, fillStopped, starting } from "@/components/stage-text";
import { StageTag } from "@/components/StageTag";
import { announce, toast } from "@/components/Toast";
import { btn, link as linkLook } from "@/components/ui";
import { refreshGuard, useGuardState } from "@/components/useGuardState";
import { press, useJob, type Job } from "@/components/useStages";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText } from "@/lib/labels";
import type { Quota } from "@/lib/types";
import { toastApplied } from "../applied-undo";
import { ApplyButtons, ApplyStop } from "../AutoApply";
import { byHand, canBatch, fillStopOver, isStopped, resumeFirstText, unsureText, withPause } from "../batch-core";
import { askAllowed, askExt, tell, tellMark, useBackCheck, useBatch, useBatchLink, useWarmUp } from "../batch-store";
import { ByTag } from "../ByTag";
import { useExtensionVersion } from "../ExtensionNote";
import { RetailorLine } from "../RetailorLine";
import { useAutoApply, type ApplyJob } from "../useAutoApply";

/** The top of a job's own page once its materials are finished: the title (children), "open link" and "auto-fill", and under
 *  them where the job stands, "I applied", "tailor again" and "remove". run, inRun: the user goes through the finished jobs
 *  one by one ("one at a time"): then "submitted, next" and "skip for now" are there too. */
export function ApplyActions({ job, quota, ai, locale, run: seen = [], inRun = false, applied, stale, fits, children }: {
  job: Job & ApplyJob & { cardId: number }; quota: Quota; ai: string | null; locale: Locale; run?: number[]; inRun?: boolean; applied: boolean; stale: boolean; fits: boolean; children: ReactNode;
}) {
  const t = tFor(locale);
  const router = useRouter();
  const id = job.id, name = job.company || job.title;
  const s = useJob(job, { locale, quota, view: "apply" });
  const [why, setWhy] = useState<number | null>(null);
  const a = useAutoApply(job, why === id, setWhy);
  const [note, setNote] = useState<ReactNode>(null);
  const [news, setNews] = useState<ReactNode>(null);   // what was just done (a resume), not a problem: one at a time with the note
  const [busy, setBusy] = useState(false);
  // the value of `applied` when "I applied" / "Undo" went through: both buttons stay off until the page shows the new state (the refresh takes a moment)
  const [sentAt, setSentAt] = useState<boolean | null>(null);
  if (sentAt !== null && applied !== sentAt) setSentAt(null);
  const waiting = sentAt === applied;

  // the form may already be open in the batch the list opened (StartArea.tsx): then that tab is the way on
  const version = useExtensionVersion();
  const on = job.auth === "fill" && canBatch(version);
  useWarmUp();
  useBatchLink(on);
  const { batch } = useBatch();
  // the guard's own word on whether this job's form filling is paused right now (whoever paused it: this page, the batch row, another tab,
  // the user's AI): the page follows it, and so do the batch row and the buttons
  const guard = useGuardState();
  const pausedHere = !applied && !!guard?.stoppedItems?.some((x) => x.kind === "fill" && x.card === id);
  // all AI, or all form filling, is stopped: this job's own "Resume" would change nothing the user can see, so the page says where to resume first
  const over = fillStopOver(guard);
  const [resuming, setResuming] = useState(false);
  const found = on && batch.active && !applied ? batch.items.find((i) => i.card_id === id && i.state !== "submitted") : undefined;
  const mine = found ? withPause(found, pausedHere) : undefined;
  // this job's AI was stopped while its form was open: the extension holds nothing for it any more, so the page acts as for a job
  // outside the batch ("自动申请" hands it over again once the user resumed it), and says what happened to the open form
  const stoppedRow = mine && isStopped(mine) ? mine : undefined;
  const row = stoppedRow ? undefined : mine;
  // a form the extension could not fill, or whose tab is gone, is done by hand from here, never sent back to that tab
  const hand = row && byHand(row) ? row.state : null;
  const inBatch = !!row && !hand;
  // the user comes back to this page: what they allow may have changed elsewhere, so the page is drawn again
  useBackCheck(!!version, () => setNote(null));
  // forms are not to be filled: whatever the extension may still hold from before is cleared (as in StartArea.tsx)
  const revoke = !!version && job.auth !== "fill";
  useEffect(() => { if (revoke) tell("revoke"); }, [revoke]);

  async function switchTo() {
    const may = await askAllowed();
    if (may === "unsure") return setNote(unsureText(t));
    // AI is stopped: which stop and where to resume, not "could not confirm what you allow"
    if (typeof may === "object") return setNote(<>{fillStopped(t, may).text} <Link href={aiLogLink(t).href} className={linkLook}>{aiLogLink(t).text}</Link></>);
    if (may === "no") {
      setNote(<>{errorText(locale, "fill_not_allowed")} <Link href="/settings#apply-auth" className={linkLook}>{t("改授权 →", "Change it →")}</Link></>);
      return router.refresh();
    }
    const r = await askExt("batch-focus", { card_id: id });
    setNote(r?.ok ? null : t("没能切过去，请再点一次。", "Could not switch to it. Please try again."));
  }
  /** Pause only this job's form filling (anyone may: no token). The batch row turns "stopped" when the extension reports it. */
  async function pauseFill() {
    setBusy(true);
    setNote(null);
    setNews(null);
    const r = await stopAi({ kind: "fill", card: id });
    await refreshGuard();   // (the page follows the guard: the paused block below says it, so no second note)
    setBusy(false);
    if (!r.ok) setNote(t("没暂停成，请再点一次。", "Could not pause it. Please try again."));
  }
  /** Let this job's form filling go on (the guard's resume, as the yellow bar's). The form that was open does not go on by itself. */
  async function resumeFill() {
    setBusy(true);
    setResuming(true);   // "Resuming…" at once: the answer can take a few seconds
    setNote(null);
    setNews(null);
    const r = await resumeAi({ kind: "fill", card: id });
    await refreshGuard();
    setBusy(false);
    setResuming(false);
    if (r.ok) setNews(<>{onwardFillText(t, name)} <Link href={aiLogLink(t).href} className={linkLook}>{aiLogLink(t).text}</Link></>);
    else setNote(t("没继续成，请再点一次。", "Not resumed. Please try again."));
  }
  // paused again from somewhere else: the earlier "resumed" is not said any more
  if (news && pausedHere) setNews(null);
  /** One action on the job; what went wrong is said in a sentence, never shown as the error itself. */
  async function run(action: string) {
    setBusy(true);
    setNote(null);
    // "Undo Applied" is the same undo as the note's (the job is as it was before the mark: a saved job stays saved, no AI task is opened)
    const r = await press({ cardId: id }, action === "unapplied" ? "undo_applied" : action);
    setBusy(false);
    if (!r.ok) setNote(errorText(locale, r.code));
    else if (action === "applied" || action === "unapplied") tellMark(id, action === "applied");   // saved: tell the extension's batch
    if (r.ok && action === "unapplied") { toast(null); announce(t(`${name}：已撤销「已投」`, `${name}: "Applied" undone`)); }   // the "marked as applied" note and what a screen reader heard are over
    if (r.ok && (action === "applied" || action === "unapplied")) setSentAt(applied);   // the buttons stay off until the page shows the new state
    if (r.ok && action === "applied") toastApplied(t, locale, { name, cardId: id, after: () => router.refresh() });   // 5 seconds, Undo puts it all back
    router.refresh();
    return r.ok;
  }
  async function remove() {
    if (!(await run("remove"))) return;
    toast({ text: t(`已移除「${name}」`, `${name} removed`), actions: [{ text: t("撤销", "Undo"), run: () => void press({ cardId: id }, "restore") }] });
    router.push("/apply");
  }
  const next = `/apply/next?from=${id}&run=${seen.join(",")}`;
  const small = `min-h-10 whitespace-nowrap text-sm sm:min-h-8 ${btn.text}`;
  return (
    <div>
      {/* a narrow window: the title on its own lines, the buttons below it; from sm up, side by side */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-4">
        <div className="min-w-0 sm:flex-1">{children}</div>
        {/* sm:mt-3.5: the 40px buttons centred on the 28px line of the job title (under the 20px company line); the sentence
            of a form left to the user starts at the top as it is */}
        <div className={hand && !inBatch ? "contents" : "sm:mt-3.5"}>
        {inBatch ? (
          <div data-in-batch className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
            {t("这份已经在另一个标签页打开了。", "This form is already open in another tab.")}
            <button type="button" onClick={() => void switchTo()} className={btn.primary}>{t("切过去 →", "Switch to it →")}</button>
            {/* stop only this form: the extension freezes it, the other tabs of the batch go on */}
            <button type="button" data-pause-fill disabled={busy} onClick={() => void pauseFill()} aria-label={`${t("暂停", "Pause")}: ${name}`} className={btn.secondary}>{t("暂停", "Pause")}</button>
          </div>
        ) : hand ? (
          <div data-by-hand={hand} className="flex flex-col items-start gap-2 sm:max-w-md">
            <p className="text-sm text-amber-800">{hand === "no_form" ? t("插件没找到申请表，岗位可能关了。打开原帖看看，还能投就按这一页的答案自己填。", "The extension found no form; the job may have closed. Open the posting: if you can still apply, use the answers on this page.")
              : hand === "timeout" ? t("插件没填完这份。请按这一页的答案自己填。", "The extension did not finish this form. Fill it in yourself with the answers on this page.")
              : t("这份的标签页关了，还没提交。可以按这一页的答案自己填。", "This form's tab was closed and not submitted. You can fill it in yourself with the answers on this page.")}</p>
            {job.posting && <a data-posting href={job.posting} target="_blank" rel="noreferrer" onClick={a.openLink} onAuxClick={a.openLink} className={btn.primary}>{t("打开链接 ↗", "Open link ↗")}</a>}
          </div>
        ) : applied ? job.posting && <a data-posting href={job.posting} target="_blank" rel="noreferrer" className={btn.secondary}>{t("打开链接 ↗", "Open link ↗")}</a>
          : <ApplyButtons locale={locale} a={a} size="md" here />}
        </div>
      </div>
      {pausedHere ? (
        // this job's form filling is paused (the guard says so): the one state, with its one way back; shown whether or not its form is in a batch
        <div data-fill-paused className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-amber-800">
          <p className="min-w-0 break-words">
            {t(`已暂停「${name}」的填表。`, `Form filling for ${name} is paused. `)}
            {stoppedRow?.filled ? t(`已填的 ${stoppedRow.filled} 项留在原来的标签页，没有提交。`, `The ${stoppedRow.filled} filled in stay in that tab, not submitted. `) : ""}
            {t("要接着填：点「继续」，再点「自动申请」（会开新标签页从头填）。也可以照下面的答案自己填。", "To go on: press \"Resume\", then \"Auto-fill application\" (it opens a new tab and starts over). Or fill it in yourself with the answers below.")}
          </p>
          {over ? <p data-resume-first className="min-w-0 break-words font-medium">{resumeFirstText(t, over)}</p>
            : <button type="button" data-resume-fill disabled={busy} aria-busy={resuming || undefined} onClick={() => void resumeFill()} aria-label={`${t("继续", "Resume")}: ${name}`} className={btn.secondary}>{resuming ? t("正在继续…", "Resuming…") : t("继续", "Resume")}</button>}
        </div>
      ) : stoppedRow && !news && (
        // the pause was taken off since (the yellow bar, the list, the batch row): the open form does not go on by itself
        <p data-batch-stopped className="mt-2 text-sm text-amber-800">
          {stoppedRow.filled ? t(`这份表填到一半时，这个岗位的填表暂停了：已填的 ${stoppedRow.filled} 项留在原来的标签页，没有提交。`, `Form filling for this job was paused while its form was being filled: the ${stoppedRow.filled} filled in stay in that tab, not submitted.`)
            : t("这份表填到一半时，这个岗位的填表暂停了，原来的标签页没有提交。", "Form filling for this job was paused while its form was open. That tab was not submitted.")}
          {t("现在填表已经可以继续，但那张表不会自己接着填：点「自动申请」会开新标签页从头填；也可以在那一页照下面的答案自己填完。",
            " Form filling can go on now, but that form does not continue by itself: press \"Auto-fill application\" to open a new tab and start over, or finish it in that tab yourself with the answers below.")}
        </p>
      )}
      {news && !pausedHere && <p data-fill-news role="status" className="mt-2 text-sm text-slate-600">{news}</p>}
      <ApplyStop locale={locale} a={a} here onRemove={() => void remove()} className="mt-3" />
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
        {(applied || !job.closed) && <StageTag locale={locale} stage={applied ? "applied" : s.stage} auto={null} plain />}
        {!applied && <ByTag by={job.by} sample={job.sample} auth={job.auth} locale={locale} />}
        {/* going one by one, "submitted, next" is the way to say it was sent: no second control for the same thing */}
        {applied ? <button type="button" data-unapply disabled={busy || waiting} onClick={() => void run("unapplied")} className={small}>{t("撤销「已投」", "Undo \"Applied\"")}</button>
          : (!inRun || inBatch) && <button type="button" data-applied disabled={busy || waiting} onClick={() => void run("applied")} className={small}>{t("我已投", "I applied")}</button>}
        {/* while it is being tailored again, or should be, the line below has the buttons for it */}
        {!applied && s.stage === "ready" && !s.auto && !s.refused && !stale && <button type="button" data-again disabled={busy || s.busy} aria-busy={s.busy} onClick={() => void s.tailor()} className={small}>{s.starting ? starting(t) : t("重新定制", "Tailor again")}</button>}
        {!applied && <button type="button" data-remove disabled={busy} onClick={() => void remove()} className={small}>{t("移除", "Remove")}</button>}
      </div>
      {!applied && !job.closed && s.stage === "ready" && <RetailorLine locale={locale} s={s} stale={stale} fits={fits} ai={ai} about={name} posting={job.posting} below />}
      {inRun && !applied && !job.closed && !inBatch && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" disabled={busy || waiting} data-submitted-next onClick={async () => { if (await run("applied")) router.push(next); }} className={btn.secondary}>{t("已提交，下一个 →", "Submitted, next →")}</button>
          <button type="button" disabled={busy} data-skip onClick={() => router.push(next)} className={btn.secondary}>{t("先跳过", "Skip for now")}</button>
        </div>
      )}
      {note && <p className="mt-2 text-sm text-rose-700" role="alert">{note}</p>}
    </div>
  );
}
