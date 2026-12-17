"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { box, btn, field, focusRing, link } from "@/components/ui";
import { tFor, type Locale, type T } from "@/lib/i18n";
import { send } from "@/lib/labels";
import { MAIL_CHANGED, openMail } from "./MailFailDialog";
import { refreshGuard, useGuardState } from "./useGuardState";
import {
  boxText, boxTitle, caughtUpText, clockText, enableRefusedText, enablingHint, enablingText, failedWhen, failText, firstDoneText, headText,
  aiStoppedText, lastText, noJobsText, noToolText, notMacText, offAlreadyText, offToast, pickText, privacyText, runCounts, runningText, stoppedToast,
  stoppedRefusedText, switchedText, toolName, twiceText, undoRunToast, usableTools, usingText, viewOf, type MailState,
} from "./mail-text";

// "每天自动看邮件" at the top of Applications (docs/specs/每天自动看邮件_设计.md section 2): a blue box while it is off (or one
// line, after its x or while the daily question is open), a line once it is on: when it last looked, how many emails, which jobs
// it changed (each a link to its row), "Undo this check", "Settings". While a check is going: "Stop". The state comes from
// /api/mail and is asked again every few seconds while a check is going; never when nothing is.

const POLL_MS = 3000;
const CLOSED_KEY = "oj-mail-box-closed";
type Toast = { text: string; id: number };

/** The box's x, remembered in this browser. */
function useClosed(): [boolean, (v: boolean) => void] {
  const subscribe = useCallback((fn: () => void) => { window.addEventListener("storage", fn); window.addEventListener(CLOSED_KEY, fn); return () => { window.removeEventListener("storage", fn); window.removeEventListener(CLOSED_KEY, fn); }; }, []);
  const closed = useSyncExternalStore(subscribe, () => { try { return localStorage.getItem(CLOSED_KEY) === "1"; } catch { return false; } }, () => false);
  const set = (v: boolean) => { try { if (v) localStorage.setItem(CLOSED_KEY, "1"); else localStorage.removeItem(CLOSED_KEY); } catch { /* private window */ } window.dispatchEvent(new Event(CLOSED_KEY)); };
  return [closed, set];
}

const netText = (t: T) => t("网络不通，请检查网络后再试一次。", "No connection. Check your network and try again.");

/** initial: the state when the page was drawn; applied: how many jobs the user applied to; compact: the daily question is open
 *  above, so a box that is off shows as one line (one open box on the first screen). */
export function MailAuto({ locale, initial, now: drawnAt, applied, compact, pending }: { locale: Locale; initial: MailState; now: number; applied: number; compact: boolean; pending?: number }) {
  const t = useMemo(() => tFor(locale), [locale]);
  const router = useRouter();
  const [s, setS] = useState<MailState>(initial);
  const [nowMs, setNow] = useState(drawnAt);
  const [busy, setBusy] = useState<"" | "enable" | "stop" | "retry" | "undo" | "off" | "look" | "now">("");
  const [err, setErr] = useState("");
  const [toast, setToast] = useState<Toast | null>(null);
  const [settings, setSettings] = useState(false);
  const [opened, setOpened] = useState(false);   // the one line "Turn on ▸" was pressed: the whole box shows
  const [pickTool, setPickTool] = useState(false);
  const [tool, setTool] = useState<string | null>(null);   // the tool picked in the box before turning it on
  const [tried, setTried] = useState<string | null>(null); // the tool "Turn on" was last pressed with (a failure names it)
  const [saved, setSaved] = useState<"" | "time" | "tool" | "failed">("");
  const [done, setDone] = useState<string>("");   // "Done. Read 12 emails…" after the first run, until the page is left
  const [lookedAgain, setLookedAgain] = useState(false);
  const [closed, setClosed] = useClosed();
  const was = useRef<MailState>(initial);
  const area = useRef<HTMLElement>(null);
  const settingsId = useId();

  // AI stopped (the whole stop or the email check's own): read live from the guard (the same answer the top bar uses), so a
  // stop or a resume up there shows here at once; before its first answer, what /api/mail said
  const g = useGuardState();
  const stoppedNow: "all" | "mail" | null = g
    ? (g.stopped ? "all" : g.stoppedItems?.some((i) => i.kind === "mail" && i.card === null) ? "mail" : null)
    : (s.aiStopped ?? null);
  // the check was skipped from "What AI is doing" (or ended by "Stop all AI"): its line there is gone, so read again now
  const mailInList = g ? g.running.some((x) => x.who === "mail" || x.kind === "mail") : null;
  const view = viewOf(s);
  const going = s.enabling || s.running;
  const toolNow = toolName(s.tools, s.tool ?? tool ?? s.recommended);
  const usable = usableTools(s.tools);

  function say(text: string) {
    setToast({ text, id: Date.now() });
  }
  useEffect(() => {
    if (!toast) return;
    const h = window.setTimeout(() => setToast(null), 8000);
    return () => window.clearTimeout(h);
  }, [toast]);

  /** A new state: what changed since the last one is said (the first run done or not, a check ended: the page's rows are read again). */
  const take = useCallback((n: MailState | null) => {
    if (!n) return;
    const before = was.current;
    was.current = n;
    setS(n);
    setNow(Date.now());
    // "Done. Read 12 emails…" belongs to the first run only: gone once another run starts
    if (n.enabling || n.running) setDone("");
    if (before.enabling && !n.enabling) {
      if (n.enabled && n.lastRun?.ok) {
        const c = runCounts(n.lastRun);
        setDone(firstDoneText(t, n.lastRun.read, c.updated, (c.toPickRun ?? c.toPick) + c.picked > 0, n.lastRun.noJobs || applied === 0));
      }
    }
    if ((before.enabling || before.running) && !n.enabling && !n.running) router.refresh();
  }, [router, t, applied]);

  const reload = useCallback(async () => {
    try {
      const r = await fetch("/api/mail");
      if (r.ok) take((await r.json()) as MailState);
    } catch { /* offline for a moment: the next tick asks again */ }
  }, [take]);

  // the page was opened: once per load of the site (shared with the pop-up); a page reached later reads the state afresh
  useEffect(() => {
    let live = true;
    const o = openMail(10 * 60 * 1000);
    o.p.then((st) => { if (live) { if (o.reused) void reload(); else take(st); } });
    const again = () => { void reload(); };
    window.addEventListener(MAIL_CHANGED, again);
    return () => { live = false; window.removeEventListener(MAIL_CHANGED, again); };
  }, [reload, take]);

  // while a check is going: ask every few seconds; it stops by itself when the check ends or the page is left
  useEffect(() => {
    if (!going) return;
    const h = window.setInterval(() => { if (!document.hidden) void reload(); }, POLL_MS);
    return () => window.clearInterval(h);
  }, [going, reload]);

  // /track#mail (the link on the profile page): the area, opened
  useEffect(() => {
    if (location.hash !== "#mail") return;
    const h = window.setTimeout(() => { setOpened(true); area.current?.scrollIntoView({ block: "start" }); }, 0);
    return () => window.clearTimeout(h);
  }, []);


  useEffect(() => {
    if (mailInList === false && (was.current.running || was.current.enabling)) void reload();
  }, [mailInList, reload]);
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

  async function enable() {
    setBusy("enable");
    setErr("");
    setDone("");
    setTried(tool ?? s.recommended ?? usableTools(s.tools)[0]?.id ?? null);
    const r = await send<{ started: boolean }>("/api/mail/enable", tool ? { tool } : {});
    setBusy("");
    focusArea();
    if (!r.ok) {
      const code = typeof r.data?.code === "string" ? r.data.code : r.code;
      if (code === "no_tool" || code === "unsupported") { await reload(); return; }
      if (code === "ai_stopped") { await stoppedRefused(r.data?.scope); return; }
      setErr(enableRefusedText(t, code));
      return;
    }
    take({ ...s, enabling: true, enableFailed: null });
    void reload();
  }
  async function stop() {
    setBusy("stop");
    const r = await send<{ stopped: boolean }>("/api/mail/stop");
    setBusy("");
    focusArea();
    if (!r.ok) { say(r.code === "network" ? netText(t) : t("没停下来，请再点一次。", "It didn't stop. Press it again.")); return; }
    // stopped false: it had already finished; its result is shown, not "nothing changed"
    if (r.data.stopped !== false) { setDone(""); say(stoppedToast(t)); }
    // the same run is the "Email check" line in "What AI is doing": it goes from there at once too
    void refreshGuard();
    await reload();
  }
  /** Turned away because AI is stopped. scope (the 409's): "mail" when only the email check is stopped, said with where to
   *  resume; else (the whole stop, or an answer without it) that nothing started. Before the answer says, what the page knows. */
  async function stoppedRefused(scope: unknown) {
    await refreshGuard();
    await reload();
    setErr(stoppedRefusedText(t, scope === "mail" || scope === "all" ? scope : stoppedNow));
  }
  async function retry(now = false) {
    setBusy(now ? "now" : "retry");
    setErr("");
    const r = await send<{ started: boolean }>("/api/mail/retry", now ? { now: true } : {});
    setBusy("");
    focusArea();
    if (!r.ok) {
      const code = typeof r.data?.reason === "string" ? r.data.reason : typeof r.data?.code === "string" ? r.data.code : r.code;
      if (code === "off") { say(offAlreadyText(t)); await reload(); return; }   // turned off meanwhile (another tab)
      if (code === "ai_stopped") { await stoppedRefused(r.data?.scope); return; }
      if (code === "no_tool") setErr(t(`没找到 ${toolNow}。确认它还装着并且登录了，再点一次。`, `${toolNow} wasn't found. Make sure it is still installed and signed in, then press it again.`));
      else setErr(enableRefusedText(t, code));
      return;
    }
    take({ ...s, running: true });
    void reload();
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
  async function turnOff() {
    setBusy("off");
    const r = await send("/api/mail/disable");
    setBusy("");
    focusArea();
    // not turned off (launchctl / folder): it is still on, and the page keeps showing it on
    if (!r.ok) { say(r.code === "network" ? netText(t) : t("没关掉，还开着。请再点一次。", "It didn't turn off; it's still on. Press it again.")); await reload(); return; }
    setSettings(false);
    setDone("");
    setOpened(true);
    say(offToast(t));
    await reload();
  }
  async function saveSetting(body: { time?: string; tool?: string }) {
    setSaved("");
    const r = await send("/api/mail/settings", body);
    if (!r.ok) { setSaved("failed"); return; }
    setSaved(body.time ? "time" : "tool");
    window.setTimeout(() => setSaved((x) => (x === "failed" ? x : "")), 2000);
    await reload();
  }
  async function lookAgain() {
    setBusy("look");
    await reload();
    setBusy("");
    setLookedAgain(true);
  }

  /** a company the last check changed: a link to its row (opened, in view) */
  const jump = (card: number) => (e: React.MouseEvent) => {
    e.preventDefault();
    history.replaceState(null, "", `#job-${card}`);
    window.dispatchEvent(new CustomEvent("oj-track-jump", { detail: card }));
  };

  const note = toast && (
    <div key={toast.id} role="status" className="fixed inset-x-0 bottom-4 z-30 flex justify-center px-4 print:hidden">
      <div className="rounded-md bg-slate-900 px-4 py-2 text-sm text-white shadow-lg">{toast.text}</div>
    </div>
  );
  const errLine = err && <p role="alert" className="mt-2 text-sm text-rose-700">{err}</p>;
  // the dots between parts of the line; in a narrow window the parts wrap and a dot would start a line, so they go
  const sep = <span aria-hidden className="hidden text-slate-400 sm:inline">·</span>;

  // ---------------------------------------------------------------------------------------------- F: not a Mac
  if (view === "not_mac")
    return <section id="mail" ref={area} data-mail-auto data-mail-view={view} className="mb-4 scroll-mt-20 text-sm text-slate-600">{notMacText(t)}{note}</section>;

  // ---------------------------------------------------------------------------------------------- E: no tool found
  if (view === "no_tool")
    return (
      <section id="mail" ref={area} data-mail-auto data-mail-view={view} className={`mb-4 scroll-mt-20 ${box.neutral}`}>
        <h2 className="text-sm font-semibold text-slate-900">{boxTitle(t)}</h2>
        <p className="mt-1 max-w-2xl">{noToolText(t)}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" onClick={lookAgain} disabled={busy !== ""} aria-busy={busy === "look"} className={btn.secondarySm}>
            {busy === "look" ? t("正在找…", "Looking…") : t("再找一次", "Look again")}</button>
          {lookedAgain && busy === "" && <span role="status" className="text-slate-600">{t("还是没找到。", "Still not found.")}</span>}
        </div>
        {note}
      </section>
    );

  // ---------------------------------------------------------------------------------------------- A / B: off, or the first run
  if (view === "off" || view === "enabling") {
    const one = view === "off" && !opened && !s.enableFailed && !err && (closed || compact);
    if (one)
      return (
        <section id="mail" ref={area} data-mail-auto data-mail-view="off_line" className="mb-4 flex scroll-mt-20 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-700">
          <span className="font-medium text-slate-800">{boxTitle(t)}</span>{sep}
          <button type="button" onClick={() => { setOpened(true); setClosed(false); }} aria-expanded={false} className={btn.text}>{t("开启 ▸", "Turn on ▸")}</button>
          {note}
        </section>
      );
    const enabling = view === "enabling";
    const pickable = usable.length > 1 && !enabling;
    const chosen = tool ?? s.recommended ?? usable[0]?.id ?? null;
    // the first try failed with this tool; once another tool is picked that reason no longer applies: back to a plain "Turn on"
    // Which tool failed: the answer's (if it says), else the one pressed on this page; after a reload neither may be known,
    // and then picking any tool in the box counts as a change.
    const said = (s.enableFailed as { tool?: string } | null)?.tool ?? null;
    const failedTool = said ?? tried;
    const switched = failedTool ? !!tool && tool !== failedTool : !!tool;
    const failed = s.enableFailed && !enabling && !switched ? s.enableFailed : null;
    return (
      <section id="mail" ref={area} data-mail-auto data-mail-view={view} aria-busy={enabling} className={`relative mb-4 scroll-mt-20 ${box.info}`}>
        <h2 className="pr-10 text-sm font-semibold text-slate-900">{boxTitle(t)}</h2>
        {!enabling && (
          <button type="button" onClick={() => { setClosed(true); setOpened(false); }} aria-label={t("收起成一行（以后都是一行，点「开启」再展开）", "Fold into one line (it stays one line; press Turn on to open it again)")}
            className={`absolute right-1.5 top-1.5 inline-flex h-10 w-10 items-center justify-center rounded-md text-slate-600 hover:bg-blue-100 ${focusRing}`}>×</button>
        )}
        <p className="mt-1 max-w-2xl">{boxText(t, s.time, toolName(s.tools, chosen))}</p>
        <p className="mt-1 max-w-2xl text-slate-600">{privacyText(t)}</p>
        {stoppedNow && !enabling && <p role="status" className="mt-2 max-w-2xl font-medium text-amber-900" data-mail-ai-stopped={stoppedNow}>{aiStoppedText(t, stoppedNow, false)}</p>}
        {applied === 0 && <p className="mt-1 text-slate-600">{noJobsText(t)}</p>}
        {failed && (
          <div role="alert" className="mt-3 rounded-md border border-rose-200 bg-white p-3 text-rose-800" data-mail-enable-failed>
            <p className="font-medium">{t("这次没开成，什么都没留下。", "It didn't turn on, and nothing was left behind.")}</p>
            {/* after a reload the answer does not say which tool failed: no guess, just "the AI tool" */}
            <p className="mt-0.5">{failText(t, failed.reason, failedTool ? toolName(s.tools, failedTool) : t("AI 工具", "AI tool"), s.time, true)}</p>
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
          {enabling ? (
            <>
              <button type="button" disabled aria-busy="true" className={btn.primary}>{enablingText(t)}</button>
              <button type="button" onClick={stop} disabled={busy === "stop"} aria-busy={busy === "stop"} className={btn.secondary} data-mail-stop>
                {busy === "stop" ? t("正在停…", "Stopping…") : t("停下", "Stop")}</button>
            </>
          ) : (
            <button type="button" onClick={enable} disabled={busy !== "" || !chosen} aria-busy={busy === "enable"} className={btn.primary} data-mail-enable>
              {busy === "enable" ? t("正在开启…", "Turning on…") : failed ? t("再试一次", "Try again") : t("开启", "Turn on")}</button>
          )}
          <span className="flex flex-wrap items-center gap-x-2 text-slate-700">
            {pickTool && pickable ? (
              <label className="flex items-center gap-2">
                <span className="shrink-0">{t("用", "Using")}</span>
                <select value={chosen ?? ""} onChange={(e) => { setTool(e.target.value); setPickTool(false); }} className={`${field} w-auto`} autoFocus>
                  {usable.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              </label>
            ) : (
              <>
                <span>{usingText(t, toolName(s.tools, enabling ? s.tool : chosen))}</span>
                {pickable && <>{sep}<button type="button" onClick={() => setPickTool(true)} className={btn.text}>{t("换一个", "Change")}</button></>}
              </>
            )}
          </span>
        </div>
        {enabling && <p className="mt-2 text-slate-600">{enablingHint(t)}</p>}
        {errLine}
        {note}
      </section>
    );
  }

  // ---------------------------------------------------------------------------------------------- C / D / running: on, one line
  const r = s.lastRun;
  const last = r ? lastText(t, r, nowMs, applied) : null;
  // every half hour (7:00, 7:30…); a time set some other way stays in the list
  const halves = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
  const times = halves.includes(s.time) ? halves : [...halves, s.time].sort();
  return (
    <section id="mail" ref={area} tabIndex={-1} data-mail-auto data-mail-view={view} className="mb-4 scroll-mt-20 rounded-md text-sm text-slate-700 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium text-slate-800">{headText(t, s.time)}</span>{sep}
        {view === "running" ? (
          <>
            <span role="status" className="text-slate-700">{runningText(t)}</span>
            {/* the same button as "Skip this run" on the email check's line in "What AI is doing": same words, same action */}
            <button type="button" onClick={stop} disabled={busy === "stop"} aria-busy={busy === "stop"} className={btn.secondarySm} data-mail-stop>
              {busy === "stop" ? t("正在跳过…", "Skipping…") : t("跳过这次", "Skip this run")}</button>
          </>
        ) : view === "failed" && r ? (
          <>
            {/* the reason names the tool that ran (lastRun.tool), not the one chosen now */}
            <span className="min-w-0 break-words text-rose-700" data-mail-fail>{failedWhen(t, r.startedAt, nowMs)}{failText(t, r.reason, toolName(s.tools, r.tool || s.tool), s.time)}</span>
            <button type="button" onClick={() => retry(false)} disabled={busy !== ""} aria-busy={busy === "retry"} className={btn.primarySm} data-mail-retry>
              {busy === "retry" ? t("正在开始…", "Starting…") : t("再试一次", "Try again")}</button>
          </>
        ) : view === "switched" ? (
          <>
            <span className="min-w-0 break-words" data-mail-switched>{switchedText(t, toolNow, s.time)}</span>
            <button type="button" onClick={() => retry(true)} disabled={busy !== ""} aria-busy={busy === "now"} className={btn.secondarySm} data-mail-now-line>
              {busy === "now" ? t("正在开始…", "Starting…") : t("现在看一次", "Check now")}</button>
          </>
        ) : r && last ? (
          <span className="min-w-0 break-words" data-mail-last>
            {last.text}
            {last.list && r.changed.map((c, i) => (
              <span key={c.card}>{i > 0 && t("、", ", ")}<a href={`#job-${c.card}`} onClick={jump(c.card)} className={link}>{c.company || t("（没写公司）", "(no company)")}</a></span>
            ))}
            {last.after}
            {/* the comma stays outside the link, so it does not run into the company names before it */}
            {last.pick > 0 && <>{pickText(t, last.pick, last.old).replace(/^([，,]\s?).*/, "$1")}<a href="#confirm" className={link} data-mail-to-pick>{pickText(t, last.pick, last.old).replace(/^[，,]\s?/, "")}</a></>}
          </span>
        ) : (
          <span>{t("还没看过。", "Not checked yet.")}</span>
        )}
        {view === "on" && r && r.undoable > 0 && !r.stopped && (
          <>{sep}<button type="button" onClick={undoRun} disabled={busy !== ""} className={btn.text} data-mail-undo-run>
            {busy === "undo" ? t("正在改回…", "Changing back…") : t("撤销这次改的", "Undo this check")}</button></>
        )}
        {sep}
        <button type="button" onClick={() => setSettings((x) => !x)} aria-expanded={settings} aria-controls={settingsId} className={`${btn.text} inline-flex min-h-10 items-center sm:min-h-0`} data-mail-settings>
          {t("设置", "Settings")} <span aria-hidden>{settings ? "▾" : "▸"}</span></button>
      </p>
      {stoppedNow && view !== "running" && <p role="status" className="mt-1 max-w-3xl text-amber-900" data-mail-ai-stopped={stoppedNow}>{aiStoppedText(t, stoppedNow, true)}</p>}
      {done && view === "on" && <p role="status" className="mt-1 text-emerald-700" data-mail-done>{done}</p>}
      {s.caughtUp && view === "on" && !done && <p className="mt-1 text-slate-600" data-mail-caught-up>{caughtUpText(t, s.caughtUp)}</p>}
      {settings && (
        <div id={settingsId} className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3" data-mail-settings-panel>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <label className="flex items-center gap-2">
              <span className="shrink-0 font-medium text-slate-800 sm:whitespace-nowrap">{t("每天几点看", "Time each day")}</span>
              <select value={s.time} onChange={(e) => saveSetting({ time: e.target.value })} className={`${field} w-auto`} data-mail-time>
                {times.map((x) => <option key={x} value={x}>{clockText(x)}</option>)}
              </select>
            </label>
            {usable.length > 1 ? (
              <label className="flex items-center gap-2">
                <span className="shrink-0 text-slate-700">{t("用", "Using")}</span>
                <select value={s.tool ?? ""} onChange={(e) => saveSetting({ tool: e.target.value })} className={`${field} w-auto`}>
                  {usable.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              </label>
            ) : <span>{usingText(t, toolNow)}</span>}
            {saved === "time" || saved === "tool" ? <span role="status" className="text-xs text-emerald-700">{t("已保存", "Saved")}</span>
              : saved === "failed" ? <span role="alert" className="text-sm text-rose-700">{t("没存上，请再试一次。", "Not saved. Please try again.")}</span> : null}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <button type="button" onClick={() => retry(true)} disabled={busy !== "" || view === "running"} aria-busy={busy === "now"} className={btn.secondarySm} data-mail-now>
              {busy === "now" ? t("正在开始…", "Starting…") : t("现在看一次", "Check now")}</button>
            <button type="button" onClick={turnOff} disabled={busy !== ""} aria-busy={busy === "off"} className={btn.text} data-mail-off>
              {busy === "off" ? t("正在关…", "Turning off…") : t("关掉自动看邮件", "Turn off email check")}</button>
          </div>
          {view === "running" && <p className="mt-2 text-slate-600">{t("正在看的时候不能再开始一次。", "A check is going; wait for it to finish.")}</p>}
          {r?.aiRuns === 2 && <p className="mt-2 text-slate-600" data-mail-twice>{twiceText(t)}</p>}
        </div>
      )}
      {errLine}
      {note}
    </section>
  );
}
