"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { btn, link } from "@/components/ui";
import { tFor, type Locale, type T } from "@/lib/i18n";
import { send } from "@/lib/labels";
import { UPDATES_JUMP } from "@/app/track/track-text";
import { MailConnect } from "./MailConnect";
import { refreshGuard, useGuardState } from "./useGuardState";
import { codeOf, scopeOf, syncMail, tellMail, useMailState } from "./useMailState";
import {
  aiStoppedText, caughtUpText, connectedOf, enableRefusedText, enablingHint, enablingText, failedWhen, failText, firstDoneText, firstStoppedToast, lastText,
  noToolText, notMacText, offAlreadyText, pickText, runCounts, runningText, scheduleOf, scheduleWhereText, SETTINGS_PLACE, stoppedRefusedText,
  stoppedToast, switchedText, syncHint, syncingLabel, syncLabel, toolName, undoRunToast, viewOf, type MailState,
} from "./mail-text";

// Email sync at the top of Applications (Zane 2026-12-17): a "Sync email" button that checks what came since the last sync, the
// line about the last sync (how many emails, which jobs it changed, each a link to its row, "Undo this check", the emails to
// pick), and while a sync is going "Skip this run". The daily background check is switched in the settings, not here: only a
// small pointer to it. Before the first sync, the button opens "Connect your email first" (MailConnect).

type Toast = { text: string; id: number };
const netText = (t: T) => t("网络不通，请检查网络后再试一次。", "No connection. Check your network and try again.");

/** initial: the state when the page was drawn; applied: how many jobs the user applied to; pending: the emails to pick below;
 *  mailChanged: the jobs listed under "Changed from email" in the card of updates below. */
export function MailAuto({ locale, initial, now: drawnAt, applied, pending, mailChanged = 0 }: { locale: Locale; initial: MailState; now: number; applied: number; pending?: number; mailChanged?: number }) {
  const t = useMemo(() => tFor(locale), [locale]);
  const router = useRouter();
  const [busy, setBusy] = useState<"" | "sync" | "stop" | "undo" | "look">("");
  const [err, setErr] = useState("");
  const [toast, setToast] = useState<Toast | null>(null);
  const [connecting, setConnecting] = useState(false);   // "Connect your email first" is open
  const [tried, setTried] = useState<string | null>(null); // the tool the first sync was last started with (a failure names it)
  const [done, setDone] = useState("");                    // "Connected. Read 12 emails…" after the first sync, until the page is left
  const [lookedAgain, setLookedAgain] = useState(false);
  const area = useRef<HTMLElement>(null);

  const { s: st, nowMs: tick, reload, take, was } = useMailState(initial, (before, n) => {
    // "Connected. Read 12 emails…" belongs to the first sync only: gone once another starts
    if (n.enabling || n.running) setDone("");
    if (before?.enabling && !n.enabling && connectedOf(n) && n.lastRun?.ok) {
      const c = runCounts(n.lastRun);
      setDone(firstDoneText(t, n.lastRun.read, c.updated, (c.toPickRun ?? c.toPick) + c.picked > 0, n.lastRun.noJobs));
      setConnecting(false);
    }
    if ((before?.enabling || before?.running) && !n.enabling && !n.running) router.refresh();
  });
  const s = st ?? initial;
  const nowMs = Math.max(tick, drawnAt);

  // AI stopped (the whole stop or the email check's own): read live from the guard (the same answer the top bar uses), so a
  // stop or a resume up there shows here at once; before its first answer, what /api/mail said
  const g = useGuardState();
  const stoppedNow: "all" | "mail" | null = g
    ? (g.stopped ? "all" : g.stoppedItems?.some((i) => i.kind === "mail" && i.card === null) ? "mail" : null)
    : (s.aiStopped ?? null);
  // the sync was skipped from "What AI is doing" (or ended by "Stop all AI"): its line there is gone, so read again now
  const mailInList = g ? g.running.some((x) => x.who === "mail" || x.kind === "mail") : null;
  const view = viewOf(s);
  const connected = connectedOf(s);
  const sched = scheduleOf(s);
  const toolNow = toolName(s.tools, s.tool ?? s.recommended);

  function say(text: string) { setToast({ text, id: Date.now() }); }
  useEffect(() => {
    if (!toast) return;
    const h = window.setTimeout(() => setToast(null), 8000);
    return () => window.clearTimeout(h);
  }, [toast]);

  // /track#mail (an older link): the area, in view
  useEffect(() => {
    if (location.hash !== "#mail") return;
    const h = window.setTimeout(() => area.current?.scrollIntoView({ block: "start" }), 0);
    return () => window.clearTimeout(h);
  }, []);
  useEffect(() => {
    if (mailInList === false && (was.current?.running || was.current?.enabling)) void reload();
  }, [mailInList, reload, was]);
  // the questions below changed in number (answered, undone, or closed by themselves when the job moved on): the line's
  // "N 封要你选一下" reads again, whatever closed them
  const pendingWas = useRef(pending);
  useEffect(() => {
    if (pending === pendingWas.current) return;
    pendingWas.current = pending;
    void reload();
  }, [pending, reload]);

  /** After a press, the keyboard focus goes to the area (its result), not back to the top of the page. */
  const focusArea = () => window.setTimeout(() => {
    const el = area.current;
    if (!el) return;
    if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
    el.focus({ preventScroll: true });
  }, 80);

  /** "Sync email" (and "Try again"): connected, one sync; not yet, the first one with the tool picked in the panel. */
  async function sync(tool?: string) {
    setBusy("sync");
    setErr("");
    setDone("");
    if (tool) setTried(tool);
    const r = await syncMail(connected, connected ? null : tool);
    setBusy("");
    focusArea();
    if (!r.ok) {
      const code = codeOf(r);
      if (code === "no_tool" || code === "unsupported") { await reload(); return; }
      if (code === "off" || code === "not_enabled") { say(offAlreadyText(t)); await reload(); return; }   // disconnected meanwhile (another tab)
      if (code === "ai_stopped") { await stoppedRefused(scopeOf(r)); return; }
      setErr(enableRefusedText(t, code));
      return;
    }
    take({ ...s, ...(connected ? { running: true } : { enabling: true, enableFailed: null }) });
    tellMail();
    void reload();
  }
  async function stop() {
    setBusy("stop");
    const r = await send<{ stopped: boolean }>("/api/mail/stop");
    setBusy("");
    focusArea();
    if (!r.ok) { say(r.code === "network" ? netText(t) : t("没停下来，请再点一次。", "It didn't stop. Press it again.")); return; }
    // stopped false: it had already finished; its result is shown, not "nothing changed"
    // the first sync's button says "Stop" and so does its message; a later sync's says "Skip this run"
    if (r.data.stopped !== false) { setDone(""); say(view === "enabling" ? firstStoppedToast(t, (s as { enablingSchedule?: boolean }).enablingSchedule === true) : stoppedToast(t)); }
    // the same run is the "Email check" line in "What AI is doing": it goes from there at once too
    void refreshGuard();
    await reload();
  }
  /** Turned away because AI is stopped. scope (the 409's): "mail" when only the email check is stopped, said with where to
   *  resume; else (the whole stop, or an answer without it) that nothing started. Before the answer says, what the page knows. */
  async function stoppedRefused(scope: "all" | "mail" | null) {
    await refreshGuard();
    await reload();
    setErr(stoppedRefusedText(t, scope ?? stoppedNow));
  }
  async function undoRun() {
    const id = s.lastRun?.runId;
    if (!id) return;
    setBusy("undo");
    const r = await send<{ undone: number; skipped: number; kept?: number }>("/api/mail/undo-run", { runId: id });
    setBusy("");
    focusArea();
    if (!r.ok) { say(r.code === "network" ? netText(t) : t("没改回去，请再试一次。", "Nothing was changed back. Please try again.")); return; }
    say(undoRunToast(t, r.data.undone ?? 0, r.data.skipped ?? 0, r.data.kept ?? 0));
    router.refresh();
    await reload();
  }
  async function lookAgain() {
    setBusy("look");
    await reload();
    setBusy("");
    setLookedAgain(true);
  }

  /** a company the last sync changed: a link to its row (opened, in view) */
  const jump = (card: number) => (e: React.MouseEvent) => {
    e.preventDefault();
    history.replaceState(null, "", `#job-${card}`);
    window.dispatchEvent(new CustomEvent("oj-track-jump", { detail: card }));
  };

  /** a tab of the card of updates below (Updates.tsx), opened and in view */
  const toTab = (tab: "pick" | "mail") => (e: React.MouseEvent) => {
    e.preventDefault();
    window.dispatchEvent(new CustomEvent(UPDATES_JUMP, { detail: tab }));
  };

  const note = toast && (
    <div key={toast.id} role="status" className="fixed inset-x-0 bottom-4 z-30 flex justify-center px-4 print:hidden">
      <div className="rounded-md bg-slate-900 px-4 py-2 text-sm text-white shadow-lg">{toast.text}</div>
    </div>
  );
  const errLine = err && <p role="alert" className="mt-2 text-sm text-rose-700" data-mail-err>{err}</p>;
  // the dots between parts of the line; in a narrow window the parts wrap and a dot would start a line, so they go
  const sep = <span aria-hidden className="hidden text-slate-400 sm:inline">·</span>;
  const shell = (children: React.ReactNode) => (
    <section id="mail" ref={area} tabIndex={-1} data-mail-auto data-mail-view={view} aria-busy={view === "enabling" || view === "running"}
      className="mb-4 scroll-mt-20 rounded-md text-sm text-slate-700 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600">
      {children}{errLine}{note}
    </section>
  );

  // ---------------------------------------------------------------------------------------------- not a Mac / no tool found
  if (view === "not_mac") return shell(<p className="text-slate-600">{notMacText(t)}</p>);
  if (view === "no_tool")
    return shell(
      <p className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="max-w-2xl">{noToolText(t)}</span>
        <button type="button" onClick={lookAgain} disabled={busy !== ""} aria-busy={busy === "look"} className={btn.secondarySm}>
          {busy === "look" ? t("正在找…", "Looking…") : t("再找一次", "Look again")}</button>
        {lookedAgain && busy === "" && <span role="status" className="text-slate-600">{t("还是没找到。", "Still not found.")}</span>}
      </p>,
    );

  const r = s.lastRun;
  const last = connected && r ? lastText(t, r, nowMs) : null;
  const going = view === "enabling" || view === "running";
  // the first sync failed: the panel stays open with its reason (until another tool is picked there)
  const firstFail = !connected && !going && s.enableFailed ? { reason: s.enableFailed.reason as string | null, tool: (s.enableFailed as { tool?: string }).tool ?? tried } : null;
  const panel = !connected && !going && (connecting || !!firstFail);

  return shell(
    <>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {going ? (
          <button type="button" disabled aria-busy="true" className={btn.secondarySm} data-mail-sync>{syncingLabel(t)}</button>
        ) : view === "failed" ? (
          <button type="button" onClick={() => sync()} disabled={busy !== ""} aria-busy={busy === "sync"} className={btn.primarySm} data-mail-sync data-mail-retry>
            {busy === "sync" ? t("正在开始…", "Starting…") : t("再试一次", "Try again")}</button>
        ) : (
          <button type="button" onClick={() => (connected ? sync() : setConnecting(true))} disabled={busy !== "" || panel} aria-busy={busy === "sync"}
            aria-expanded={connected ? undefined : panel} className={btn.secondarySm} data-mail-sync>
            {busy === "sync" ? t("正在开始…", "Starting…") : syncLabel(t)}</button>
        )}
        {view === "enabling" ? (
          <>
            <span role="status">{enablingText(t)}</span>
            <button type="button" onClick={stop} disabled={busy === "stop"} aria-busy={busy === "stop"} className={btn.text} data-mail-stop>
              {busy === "stop" ? t("正在停…", "Stopping…") : t("停下", "Stop")}</button>
          </>
        ) : view === "running" ? (
          <>
            <span role="status">{runningText(t)}</span>
            {/* the same button as "Skip this run" on the email check's line in "What AI is doing": same words, same action */}
            <button type="button" onClick={stop} disabled={busy === "stop"} aria-busy={busy === "stop"} className={btn.secondarySm} data-mail-stop>
              {busy === "stop" ? t("正在跳过…", "Skipping…") : t("跳过这次", "Skip this run")}</button>
          </>
        ) : view === "failed" && r ? (
          // the reason names the tool that ran (lastRun.tool), not the one chosen now
          <span className="min-w-0 break-words text-rose-700" data-mail-fail>{failedWhen(t, r.startedAt, nowMs)}{failText(t, r.reason, toolName(s.tools, r.tool || s.tool), s.time, false, sched)}</span>
        ) : view === "switched" ? (
          <span className="min-w-0 break-words" data-mail-switched>{switchedText(t, toolNow, s.time, sched)}</span>
        ) : !connected ? (
          <span className="text-slate-600">{applied === 0 ? t("还没连上邮箱。连上后会从投递确认信里找出你投过的岗位。", "Email isn't connected yet. Once it is, the jobs you applied to are found from their confirmation emails.")
            : t("还没连上邮箱。", "Email isn't connected yet.")}</span>
        ) : r && last ? (
          <span className="min-w-0 break-words" data-mail-last>
            {/* up to three companies are named, each a link to its row; more go to the "Changed by email" tab of the card of
                updates below (one line here however many emails came; Zane 2026-12-22) */}
            {last.list && r.changed.length > 3 && mailChanged > 0 ? <>{last.text.replace(/[：:]\s?$/, "")}{t("（", " (")}<a href="#updates" onClick={toTab("mail")} className={link} data-mail-see-changed>{t("看是哪些", "see which")}</a>{t("）", ")")}</>
              : <>{last.text}{last.list && r.changed.map((c, i) => (
                <span key={c.card}>{i > 0 && t("、", ", ")}<a href={`#job-${c.card}`} onClick={jump(c.card)} className={link}>{c.company || t("（没写公司）", "(no company)")}</a></span>
              ))}</>}
            {last.after}
            {/* the comma stays outside the link, so it does not run into the company names before it */}
            {last.pick > 0 && <>{pickText(t, last.pick, last.old).replace(/^([，,]\s?).*/, "$1")}<a href="#confirm" onClick={toTab("pick")} className={link} data-mail-to-pick>{pickText(t, last.pick, last.old).replace(/^[，,]\s?/, "")}</a></>}
          </span>
        ) : (
          <span>{t("还没同步过。", "Not synced yet.")}</span>
        )}
        {view === "on" && r && r.undoable > 0 && !r.stopped && (
          // takes back every change of this sync: a button of its own, apart from the links of the line
          <><button type="button" onClick={undoRun} disabled={busy !== ""} className={`${btn.secondarySm} sm:ml-1`} data-mail-undo-run>
            {busy === "undo" ? t("正在改回…", "Changing back…") : t("撤销这次改的", "Undo this check")}</button></>
        )}
      </p>
      {view === "enabling" && <p className="mt-1 text-slate-600">{enablingHint(t)}</p>}
      {/* the same small words as next to "Sync email" in the settings; the daily switch is only pointed to */}
      <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-600" data-mail-hint>
        <span>{syncHint(t, connected)}</span>{sep}
        <Link href={SETTINGS_PLACE.href} className={link} data-mail-schedule-link>{scheduleWhereText(t, connected && sched, s.time)}</Link>
      </p>
      {stoppedNow && !going && <p role="status" className="mt-1 max-w-3xl text-amber-900" data-mail-ai-stopped={stoppedNow}>{aiStoppedText(t, stoppedNow, connected, sched)}</p>}
      {done && view === "on" && <p role="status" className="mt-1 text-emerald-700" data-mail-done>{done}</p>}
      {sched && s.caughtUp && view === "on" && !done && <p className="mt-1 text-slate-600" data-mail-caught-up>{caughtUpText(t, s.caughtUp)}</p>}
      {panel && <MailConnect t={t} s={s} mode="sync" busy={busy === "sync"} failed={firstFail} onStart={(tool) => void sync(tool)} onCancel={() => setConnecting(false)} />}
    </>,
  );
}
