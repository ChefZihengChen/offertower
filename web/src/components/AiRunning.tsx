"use client";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocale } from "./LocaleProvider";
import { btn, focusRing, link } from "./ui";
import { dismissInterrupted, endRun, resumeAi, skipMail, stopAi, type Scope } from "./guard-client";
import { sendKept } from "./keep";
import { stepWord, whyNotMade } from "./stage-text";
import { refreshGuard } from "./useGuardState";
import { poll, press } from "./useStages";
import { MAIL_CHANGED } from "./MailFailDialog";
import { tFor } from "@/lib/i18n";
import type { Auto } from "@/lib/queue";
import { chatPausedNote, clock, cutNote, goneJob, cutText, cutTitle, kindOf, kindTitle, listJobName, mailSkipDone, mailSkipNote, pausedStep, pausedWriteStep, runStep, type GuardState, type Kind, type T } from "./guard-text";

// "AI 在做的事" (docs/specs/AI底线_设计.md 1.6.1): what runs now and what the user paused, one line each, with Pause or
// Resume on the right. A pause of writing is the same state as the job's own Pause button on the Apply page (the tailoring's
// `paused`: docs/specs/AI底线.md 4.1): there is one state, not two. So the writing rows come from the tailoring (`tailorPaused`) and
// their buttons are the rows' own buttons (press pause / resume); the guard's single stops (the user's AI stopped one job or all
// writing with `oj.mjs stop`) are listed too, and their Resume also goes on with the writing (api/guard/resume).
// A floating panel under the count from 640px; a sheet from the bottom in a narrow window.

/** writing: a job whose writing is paused (the tailoring's own state); not a stop of the guard's, so it is resumed like the page's row. */
/** scope: what Pause / Resume send; never empty (an empty scope is "stop all AI"). run: a running task of a kind the page does
 *  not know: it can only be ended by its own number. */
/** undo: the job whose tailoring this row is: "撤销" takes it back (the same as the row's Undo under "Tailoring" on the Apply page): its
 *  writing ends and the job leaves the list of jobs being tailored. Only this job is touched. */
type Row = { key: string; kind: Kind | null; card: number | null; name: string; step: string; paused: boolean; scope: Scope | null; run?: string; note?: string; skip?: boolean; writing?: boolean; undo?: number; lift?: boolean };
/** id: the kind, or for the rows without one "job" (jobs paused one by one) and "other" (other tasks running now). */
type Group = { id: Kind | "job" | "other"; kind: Kind | null; title: string; rows: Row[]; pausedAll: boolean };
const KNOWN: Kind[] = ["tailor", "fill", "mail", "chat"];

export function groupsOf(t: T, locale: "zh" | "en", s: GuardState): Group[] {
  const items = s.stoppedItems ?? [];
  const groupPaused = new Set(items.filter((i) => i.card === null && i.kind && i.kind !== "chat").map((i) => i.kind));
  const rows: Row[] = [];
  for (const r of s.running) {
    const said = kindOf(r), k = said && KNOWN.includes(said) ? said : null, card = r.card ?? r.jobId ?? null;
    if (k === null) {
      const since = clock(locale, r.startedAt, s.timeZone);
      rows.push({ key: `r:${r.runId}`, kind: null, card, name: card !== null ? listJobName(t, r, card) : kindTitle(t, null), paused: false, scope: null, run: r.runId || undefined,
        step: t(`在做${since ? `（${since} 开始）` : ""}。结束后不会接着做。`, `Running${since ? ` (since ${since})` : ""}. It will not go on after you end it.`) });
      continue;
    }
    // the email check's row says what it is doing (the group's title already says "看邮件"); it is never paused, only
    // this run is skipped (its own button)
    if (k === "mail") { rows.push({ key: `r:${r.runId}`, kind: k, card: null, name: runStep(t, r, k), step: mailSkipNote(t), paused: false, scope: null, skip: true }); continue; }
    rows.push({ key: `r:${r.runId}`, kind: k, card, name: k === "chat" ? kindTitle(t, k) : card !== null ? listJobName(t, r, card) : kindTitle(t, k), step: runStep(t, r, k), paused: false,
      scope: k === "chat" ? { kind: "chat" } : { kind: k, card }, undo: k === "tailor" && card !== null ? card : undefined });
  }
  for (const i of items) {
    if (i.card === null && i.kind && i.kind !== "chat") continue;        // a whole kind: said on the group's title
    const k = i.kind;
    rows.push({ key: `s:${i.kind}:${i.card}`, kind: k, card: i.card, name: k === "chat" || i.card === null ? kindTitle(t, k) : listJobName(t, i, i.card), step: pausedStep(t, i, clock(locale, i.at, s.timeZone)),
      paused: true, scope: i.kind || i.card ? { kind: i.kind, card: i.card } : null, note: k === "chat" ? chatPausedNote(t) : undefined,
      // one job's writing stopped by the user's AI (`oj.mjs stop card:N --only tailor`): 撤销 takes it back, then lifts that stop (nothing is left to resume)
      ...(k === "tailor" && i.card !== null ? { undo: i.card, lift: true } : {}) });
  }
  // writing paused by the page's own Pause, by a stop of all AI or by a used-up plan: the same state the rows under "Tailoring" show. A job the
  // guard also lists (stopped alone with `oj.mjs stop`) is listed once, from the guard's item (its Resume goes on with the writing).
  const word = (x: string) => stepWord(t, x as Auto["step"]);
  for (const p of s.tailorPaused ?? []) {
    if (items.some((i) => i.kind === "tailor" && i.card === p.card)) continue;
    rows.push({ key: `w:${p.card}`, kind: "tailor", card: p.card, name: listJobName(t, p, p.card), step: pausedWriteStep(t, p, clock(locale, p.at, s.timeZone), word),
      paused: true, scope: { kind: "tailor", card: p.card }, writing: true, undo: p.card });
  }
  const groups: Group[] = [
    ...KNOWN.map((k) => ({ id: k, kind: k, title: kindTitle(t, k), rows: rows.filter((r) => r.kind === k), pausedAll: groupPaused.has(k) })),
    { id: "other", kind: null, title: t("其他 AI 任务", "Other AI tasks"), rows: rows.filter((r) => r.kind === null && !r.paused), pausedAll: false },
    { id: "job", kind: null, title: t("单独暂停的岗位", "Jobs paused one by one"), rows: rows.filter((r) => r.kind === null && r.paused), pausedAll: false },
  ];
  return groups.filter((g) => g.rows.length || g.pausedAll);
}

export function AiRunning({ state, onClose, returnTo, anchor }: { state: GuardState; onClose: () => void; returnTo: () => void; anchor: React.RefObject<HTMLElement | null> }) {
  const locale = useLocale();
  const t = tFor(locale);
  const panel = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [errCode, setErrCode] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const groups = groupsOf(t, locale, state);

  useEffect(() => { title.current?.focus(); }, []);
  // The panel is put on <body> (the header's blur would otherwise hold a fixed panel inside it). From 640px it sits
  // under the count, its right edge under the count's right edge; below that it is a sheet at the bottom (CSS).
  useLayoutEffect(() => {
    const place = () => {
      const p = panel.current, a = anchor.current;
      if (!p) return;
      if (!a || window.innerWidth < 640) { p.style.top = ""; p.style.right = ""; return; }
      const r = a.getBoundingClientRect();
      // while all AI is stopped the red bar sits right under the header, with "Resume AI" at its right end: the panel opens below it, not over it
      const bar = document.querySelector<HTMLElement>("[data-stopped-bar]")?.getBoundingClientRect();
      p.style.top = `${Math.round(Math.max(r.bottom, bar && bar.bottom > 0 ? bar.bottom : 0) + 8)}px`;
      p.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right))}px`;
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [anchor]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(); returnTo(); return; }
      if (e.key !== "Tab" || !panel.current) return;
      const all = [...panel.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled])")];
      if (!all.length) return;
      const first = all[0], last = all[all.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === title.current)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    const out = (e: MouseEvent) => { if (panel.current && !panel.current.contains(e.target as Node) && !(e.target as HTMLElement).closest("[data-ai-count]")) onClose(); };
    document.addEventListener("keydown", key);
    document.addEventListener("mousedown", out);
    return () => { document.removeEventListener("keydown", key); document.removeEventListener("mousedown", out); };
  }, [onClose, returnTo]);

  /** Pause or resume one thing. Writing goes through the tailoring's own press (the same one as the job's row: one state); the rest, and a
   *  stop the guard holds, through the guard (its resume also goes on with the writing: api/guard/resume). */
  async function act(key: string, scope: Scope, pause: boolean, writing = false) {
    setBusy(key); setErr(null);
    let ok: boolean, code = "";
    if (scope.kind === "tailor" && scope.card && (pause || writing)) {
      const r = await press({ cardId: scope.card }, pause ? "pause" : "resume");
      ok = r.ok; code = r.ok ? "" : r.code;
    } else if (scope.kind === "tailor" && !scope.card && !pause && writing) {
      const r = await sendKept("/api/cards/tailoring", { action: "resume_all" });
      ok = r.ok; code = r.ok ? "" : r.code;
    } else if (scope.kind === "tailor" && !scope.card && pause) {
      const r = await sendKept("/api/cards/tailoring", { action: "pause_all" });
      ok = r.ok; code = r.ok ? "" : r.code;
    } else {
      const r = pause ? await stopAi(scope) : await resumeAi(scope);
      ok = r.ok;
      const w = (r.data as { writing?: { error?: string } } | null)?.writing;
      if (ok && w && "error" in w && w.error) { ok = false; code = w.error; }
    }
    await Promise.all([refreshGuard(), poll()]);
    setBusy(null);
    if (!ok) { setErr(key + (pause ? ":p" : ":r")); setErrCode(code); }
  }
  /** End one task by its own number: nothing else is stopped or paused. */
  async function endOne(key: string, run: string) {
    setBusy(key); setErr(null); setNotice(null);
    const r = await endRun(run);
    await Promise.all([refreshGuard(), poll()]);
    setBusy(null);
    if (!r.ok || !r.data) { setErr(key + ":e"); return; }
    setNotice(r.data.ended ? t("已结束这一次，别的 AI 照常。", "This run has ended. Other AI goes on as usual.")
      : t("它刚刚自己做完了，没有东西要结束。", "It had just finished by itself, so there was nothing to end."));
    title.current?.focus();          // the line (and its button) is gone: keep the focus inside the list
  }
  /** Take one job's tailoring back (the Apply page's Undo): nothing else is paused, stopped or resumed. */
  async function undoOne(key: string, card: number, name: string, lift?: boolean) {
    setBusy(key); setErr(null); setNotice(null);
    const r = await press({ cardId: card }, "undo");
    // its tailoring is gone now, so lifting the stop of this one job starts nothing
    const lifted = r.ok && lift ? (await resumeAi({ kind: "tailor", card })).ok : true;
    await Promise.all([refreshGuard(), poll()]);
    setBusy(null);
    if (!r.ok) { setErr(key + ":u"); return; }
    // taken back, but the stop of this job is still on: said on its line, which stays (pressing again lifts it)
    if (!lifted) { setErr(key + ":l"); return; }
    setNotice(t(`已撤销「${name}」，不再定制。别的 AI 照常。`, `Took back ${name}: it is no longer being tailored. Other AI goes on as usual.`));
    title.current?.focus();          // the line (and its button) is gone: keep the focus inside the list
  }
  async function skip(key: string) {
    setBusy(key); setErr(null); setNotice(null);
    const r = await skipMail();
    await refreshGuard();
    setBusy(null);
    if (!r.ok) setErr(key + ":s"); else setNotice(mailSkipDone(t));
    // the same run is the line at the top of Applications ("Skip this run" there): it reads again at once
    window.dispatchEvent(new Event(MAIL_CHANGED));
  }
  async function dismiss(key: string, scope: Scope | "all") {
    setBusy(key); setErr(null);
    const r = await dismissInterrupted(scope);
    await refreshGuard();
    setBusy(null);
    if (!r.ok) setErr(key + ":d");
    else title.current?.focus();          // the line (and its button) is gone: keep the focus inside the list
  }
  const errText = (e: string) => e.endsWith(":p") ? t("没暂停成，再点一次。", "Not paused; press again.") : e.endsWith(":s") ? t("没跳过成，再点一次。", "Not skipped; press again.")
    : e.endsWith(":d") ? t("没关掉，再点一次。", "Not closed; press again.") : e.endsWith(":e") ? t("没结束成，再点一次。", "Not ended; press again.") : e.endsWith(":u") ? t("没撤销成，再点一次。", "Not taken back; press again.")
    : e.endsWith(":l") ? t("已撤销，不再定制；但这一项的暂停没去掉，再点一次「撤销」。", "Taken back, no longer tailored; but its pause is still on. Press Undo again.")
    // writing could not go on (no AI tool found, no experience yet...): the same words as the row's
    : whyNotMade(t, errCode)?.text ?? t("没继续成，再点一次。", "Not resumed; press again.");
  const cuts = state.interrupted ?? [];

  return createPortal(
    <>
      {/* the narrow window's sheet has a shade behind it; from 640px the panel floats without one */}
      <div className="fixed inset-0 z-40 bg-slate-900/30 sm:hidden" aria-hidden onClick={onClose} />
      <div ref={panel} role="dialog" aria-modal="false" aria-labelledby="oj-ai-running-title" data-ai-running
        className="fixed inset-x-0 bottom-0 z-50 max-h-[80vh] overflow-y-auto rounded-t-xl border border-slate-200 bg-white p-4 text-sm shadow-xl sm:inset-x-auto sm:bottom-auto sm:max-h-[70vh] sm:w-[420px] sm:max-w-[calc(100vw-1rem)] sm:rounded-lg sm:shadow-lg">
        <div className="flex items-center gap-2">
          <h2 ref={title} id="oj-ai-running-title" tabIndex={-1} className="text-sm font-semibold text-slate-900 focus:outline-none">{t("AI 在做的事", "What AI is doing")}</h2>
          <button type="button" onClick={() => { onClose(); returnTo(); }} aria-label={t("关上清单", "Close the list")}
            className={`ml-auto inline-flex h-10 w-10 items-center justify-center rounded-md text-lg text-slate-600 hover:bg-slate-100 sm:h-8 sm:w-8 ${focusRing}`}>×</button>
        </div>
        {state.stopped && (
          <p className="mt-2 text-sm text-amber-900">{groups.length
          ? t("所有 AI 已停下。点「恢复 AI」后，下面暂停的还暂停着，要接着做哪件就点它的「继续」。", "All AI is stopped. After you press \"Resume AI\", the ones below stay paused; press \"Resume\" on the ones you want to go on.")
          : t("所有 AI 已停下。点「恢复 AI」后就能再做事了。", "All AI is stopped. Press \"Resume AI\" and it can work again.")}</p>
        )}
        {!groups.length && !cuts.length && !state.stopped && <p className="mt-2 text-slate-600">{t("现在没有 AI 在做事，也没有暂停的。", "No AI is running and nothing is paused.")}</p>}
        {notice && <p className="mt-2 text-slate-700" role="status">{notice}</p>}
        {groups.map((g) => {
          const running = g.rows.filter((r) => !r.paused && r.scope).length;
          const gkey = `g:${g.id}`;
          return (
            <section key={gkey} className="mt-3 border-t border-slate-200 pt-3 first-of-type:border-t-0 first-of-type:pt-0" data-ai-group={g.id}>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-medium text-slate-800">{g.title}</h3>
                {g.pausedAll && <span className="text-amber-800">{t("已全部暂停", "All paused")}</span>}
                {g.kind && g.kind !== "mail" && g.kind !== "chat" && (g.pausedAll
                  ? !state.stopped && <button type="button" disabled={busy === gkey} onClick={() => act(gkey, { kind: g.kind }, false)} className={`ml-auto ${btn.secondarySm}`}>{busy === gkey ? t("正在继续…", "Resuming…") : t("全部继续", "Resume all")}</button>
                  : running >= 2 ? <button type="button" disabled={busy === gkey} onClick={() => act(gkey, { kind: g.kind }, true)} className={`ml-auto ${btn.secondarySm}`}>{busy === gkey ? t("正在暂停…", "Pausing…") : t("全部暂停", "Pause all")}</button>
                  // several jobs whose writing is paused: the same "Resume all" as at the top of the Tailoring block
                  : g.kind === "tailor" && !state.stopped && g.rows.filter((r) => r.writing).length >= 2 && <button type="button" disabled={busy === gkey} onClick={() => act(gkey, { kind: "tailor" }, false, true)} className={`ml-auto ${btn.secondarySm}`}>{busy === gkey ? t("正在继续…", "Resuming…") : t("全部继续", "Resume all")}</button>)}
              </div>
              {err?.startsWith(gkey + ":") && <p className="mt-1 text-rose-700" role="alert">{errText(err)}</p>}
              <ul className="mt-1 divide-y divide-slate-100">
                {g.rows.map((r) => (
                  <li key={r.key} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center" data-ai-row>
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-slate-900">{r.card && r.kind !== "chat" && r.name !== goneJob(t, r.card) ? <Link href={`/apply/${r.card}`} className={link}>{r.name}</Link> : r.name}</p>
                      <p className={r.paused ? "text-amber-800" : "text-slate-600"}>{r.step}</p>
                      {r.note && <p className="text-slate-600">{r.note}</p>}
                      {err?.startsWith(r.key + ":") && <p className="text-rose-700" role="alert">{errText(err)}</p>}
                    </div>
                    {r.skip && <button type="button" disabled={busy === r.key} aria-label={`${t("跳过这次", "Skip this run")}: ${r.name}`} onClick={() => skip(r.key)} className={`w-full sm:w-auto ${btn.secondarySm}`} data-mail-skip>{busy === r.key ? t("正在跳过…", "Skipping…") : t("跳过这次", "Skip this run")}</button>}
                    {r.run && <button type="button" disabled={busy === r.key} aria-label={`${t("结束这一次", "End this run")}: ${r.name}`} onClick={() => endOne(r.key, r.run!)} className={`w-full sm:w-auto ${btn.secondarySm}`} data-end-run={r.run}>{busy === r.key ? t("正在结束…", "Ending…") : t("结束这一次", "End this run")}</button>}
                    {r.scope && (r.paused
                      ? !state.stopped && <button type="button" disabled={busy === r.key} aria-label={`${t("继续", "Resume")}: ${r.name}`} onClick={() => act(r.key, r.scope!, false, r.writing)} className={`w-full sm:w-auto ${btn.secondarySm}`}>{busy === r.key ? t("正在继续…", "Resuming…") : t("继续", "Resume")}</button>
                      : <button type="button" disabled={busy === r.key} aria-label={`${t("暂停", "Pause")}: ${r.name}`} onClick={() => act(r.key, r.scope!, true)} className={`w-full sm:w-auto ${btn.secondarySm}`}>{busy === r.key ? t("正在暂停…", "Pausing…") : t("暂停", "Pause")}</button>)}
                    {r.undo !== undefined && <button type="button" disabled={busy === r.key} aria-label={`${t("撤销", "Undo")}: ${r.name}`} onClick={() => undoOne(r.key, r.undo!, r.name, r.lift)} className={`w-full sm:w-auto ${btn.secondarySm}`} data-undo-tailor={r.undo}>{busy === r.key ? t("正在撤销…", "Undoing…") : t("撤销", "Undo")}</button>}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        {cuts.length > 0 && (
          <section className="mt-3 border-t border-slate-200 pt-3 first-of-type:border-t-0" data-ai-group="cut">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-medium text-slate-800">{cutTitle(t, cuts.length)}</h3>
              {cuts.length >= 2 && <button type="button" disabled={busy === "cut:all"} onClick={() => dismiss("cut:all", "all")} className={`ml-auto ${btn.secondarySm}`} data-cut-close-all>{t("全部关掉", "Close all")}</button>}
            </div>
            <p className="mt-1 text-slate-600">{cutNote(t)}</p>
            {err?.startsWith("cut:all:") && <p className="mt-1 text-rose-700" role="alert">{errText(err)}</p>}
            <ul className="mt-1 divide-y divide-slate-100">
              {cuts.map((c) => {
                const key = `cut:${c.kind}:${c.card}`, l = cutText(t, c, clock(locale, c.at, state.timeZone));
                return (
                  <li key={key} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center" data-cut-row>
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-slate-900">{c.card !== null && l.name !== goneJob(t, c.card) ? <Link href={`/apply/${c.card}`} className={link}>{l.name}</Link> : l.name}</p>
                      <p className="text-slate-600">{l.step}</p>
                      {err?.startsWith(key + ":") && <p className="text-rose-700" role="alert">{errText(err)}</p>}
                    </div>
                    <button type="button" disabled={busy === key} aria-label={`${t("关掉", "Close")}: ${l.name}`} onClick={() => dismiss(key, { kind: c.kind, card: c.card })} className={`w-full sm:w-auto ${btn.secondarySm}`} data-cut-close>{t("关掉", "Close")}</button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-200 pt-3 text-slate-600">
          {/* while all AI is stopped that button is not on the page: the way back is said instead */}
          <span>{state.stopped ? t("想让 AI 接着做：点页面上方红条里的「恢复 AI」。", "To let AI work again, press \"Resume AI\" in the red bar at the top of the page.")
            : t("想停下所有 AI：点右上的「停下所有 AI」。", "To stop all AI, press \"Stop all AI\" at the top right.")}</span>
          <Link href="/ai-log" className={`inline-flex min-h-10 items-center sm:min-h-0 ${link}`} onClick={onClose}>{t("看 AI 记录 →", "See AI activity →")}</Link>
        </p>
      </div>
    </>,
    document.body,
  );
}
