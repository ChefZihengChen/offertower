"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { aiLogLink, fillStopped, starting } from "@/components/stage-text";
import { StageTag } from "@/components/StageTag";
import { toast } from "@/components/Toast";
import { btn, link as linkLook } from "@/components/ui";
import { press, useJob, type Job } from "@/components/useStages";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText } from "@/lib/labels";
import type { Quota } from "@/lib/types";
import { ApplyButtons, ApplyStop } from "../AutoApply";
import { byHand, canBatch, unsureText } from "../batch-core";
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
  const [busy, setBusy] = useState(false);

  // the form may already be open in the batch the list opened (StartArea.tsx): then that tab is the way on
  const version = useExtensionVersion();
  const on = job.auth === "fill" && canBatch(version);
  useWarmUp();
  useBatchLink(on);
  const { batch } = useBatch();
  const row = on && batch.active && !applied ? batch.items.find((i) => i.card_id === id && i.state !== "submitted") : undefined;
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
  /** One action on the job; what went wrong is said in a sentence, never shown as the error itself. */
  async function run(action: string) {
    setBusy(true);
    setNote(null);
    const r = await press({ cardId: id }, action);
    setBusy(false);
    if (!r.ok) setNote(errorText(locale, r.code));
    else if (action === "applied" || action === "unapplied") tellMark(id, action === "applied");   // saved: tell the extension's batch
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
        {inBatch ? (
          <div data-in-batch className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
            {t("这份已经在另一个标签页打开了。", "This form is already open in another tab.")}
            <button type="button" onClick={() => void switchTo()} className={btn.primary}>{t("切过去 →", "Switch to it →")}</button>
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
      <ApplyStop locale={locale} a={a} here onRemove={() => void remove()} className="mt-3" />
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
        {(applied || !job.closed) && <StageTag locale={locale} stage={applied ? "applied" : s.stage} auto={null} plain />}
        {!applied && <ByTag by={job.by} sample={job.sample} auth={job.auth} locale={locale} />}
        {/* going one by one, "submitted, next" is the way to say it was sent: no second control for the same thing */}
        {applied ? <button type="button" data-unapply disabled={busy} onClick={() => void run("unapplied")} className={small}>{t("撤销「已投」", "Undo \"Applied\"")}</button>
          : (!inRun || inBatch) && <button type="button" data-applied disabled={busy} onClick={() => void run("applied")} className={small}>{t("我已投", "I applied")}</button>}
        {/* while it is being tailored again, or should be, the line below has the buttons for it */}
        {!applied && s.stage === "ready" && !s.auto && !s.refused && !stale && <button type="button" data-again disabled={busy || s.busy} aria-busy={s.busy} onClick={() => void s.tailor()} className={small}>{s.starting ? starting(t) : t("重新定制", "Tailor again")}</button>}
        {!applied && <button type="button" data-remove disabled={busy} onClick={() => void remove()} className={small}>{t("移除", "Remove")}</button>}
      </div>
      {!applied && !job.closed && s.stage === "ready" && <RetailorLine locale={locale} s={s} stale={stale} fits={fits} ai={ai} about={name} posting={job.posting} below />}
      {inRun && !applied && !job.closed && !inBatch && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" disabled={busy} data-submitted-next onClick={async () => { if (await run("applied")) router.push(next); }} className={btn.secondary}>{t("已提交，下一个 →", "Submitted, next →")}</button>
          <button type="button" disabled={busy} data-skip onClick={() => router.push(next)} className={btn.secondary}>{t("先跳过", "Skip for now")}</button>
        </div>
      )}
      {note && <p className="mt-2 text-sm text-rose-700" role="alert">{note}</p>}
    </div>
  );
}
