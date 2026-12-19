"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { MailConnect } from "@/components/MailConnect";
import { btn, field, focusRing, link } from "@/components/ui";
import { refreshGuard, useGuardState } from "@/components/useGuardState";
import { codeOf, scheduleMail, scopeOf, syncMail, tellMail, useMailState } from "@/components/useMailState";
import {
  aiStoppedText, clockText, connectedOf, disconnectLabel, disconnectText, enableRefusedText, enablingText, failedWhen, failText, firstDoneText,
  goTrackText, lastSyncLine, mailSummary, nextRunText, noToolText, notMacText, offAlreadyText, offToast, runCounts, runningText, scheduleLabel, scheduleOf,
  scheduleOffText, scheduleOffToast, scheduleOnText, scheduleOnToast, schedulePendingText, scheduleStoppedText, stoppedRefusedText, stoppedToast, syncHint, syncingLabel, syncLabel,
  firstStoppedToast,
  toolName, twiceText, usableTools, viewOf,
} from "@/components/mail-text";
import { tFor, type Locale } from "@/lib/i18n";
import { send } from "@/lib/labels";

// "Email tracking" in the settings (docs/specs/岗位库和设置页_设计.md section 4, Zane 2026-12-17), top to bottom: the switch
// "Check email in the background" (off until the user turns it on), "Last sync: time", "Sync email" (the same button as on Applications) with "Only checks email since
// the last sync", "See results in Applications →", and at the bottom "Disconnect email". Everything it needs it reads itself
// (/api/mail). The one-line summary beside the section's title is mailSummary in components/mail-text.ts (read on the server
// by mail-summary.ts).

export function MailSync({ locale }: { locale: Locale }) {
  const t = useMemo(() => tFor(locale), [locale]);
  const [busy, setBusy] = useState<"" | "sync" | "switch" | "stop" | "off" | "look">("");
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [connecting, setConnecting] = useState<"" | "sync" | "schedule">("");
  const [tried, setTried] = useState<string | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const [saved, setSaved] = useState<"" | "ok" | "failed">("");
  const area = useRef<HTMLDivElement>(null);
  const { s, nowMs, reload, take } = useMailState(null, (before, n) => {
    if (before?.enabling && !n.enabling && connectedOf(n) && n.lastRun?.ok) {
      const c = runCounts(n.lastRun);
      setMsg({ text: firstDoneText(t, n.lastRun.read, c.updated, (c.toPickRun ?? c.toPick) + c.picked > 0, n.lastRun.noJobs) });
      setConnecting("");
    }
  });
  const g = useGuardState();
  const stoppedNow: "all" | "mail" | null = g
    ? (g.stopped ? "all" : g.stoppedItems?.some((i) => i.kind === "mail" && i.card === null) ? "mail" : null)
    : (s?.aiStopped ?? null);
  // /settings#email-alerts (the pointer on Applications) is opened and brought into view by the page's sections (Sections.tsx).
  // The line beside the title is drawn by the server (mail-summary.ts): when what it says changes here (connected, the switch,
  // a new sync), the page draws it again.
  const router = useRouter();
  const line = s ? mailSummary(t, s, nowMs) : null;
  const lineKey = line ? `${line.kind}:${line.lastAt ?? ""}` : "";
  const lastKey = useRef("");
  useEffect(() => {
    if (!lineKey) return;
    const before = lastKey.current;
    lastKey.current = lineKey;
    if (before && before !== lineKey) router.refresh();
  }, [lineKey, router]);

  if (!s) return <p className="text-sm text-slate-600" data-mail-sync-settings="loading">{t("正在读取…", "Loading…")}</p>;
  const view = viewOf(s);
  const connected = connectedOf(s);
  const sched = connected && scheduleOf(s);
  const going = view === "enabling" || view === "running";
  // the switch was turned on before email was connected: it turns on once the first sync works
  const pendingOn = s.enabling && (s as { enablingSchedule?: boolean }).enablingSchedule === true;
  const usable = usableTools(s.tools);
  const toolNow = toolName(s.tools, s.tool ?? s.recommended);
  const r = s.lastRun;

  if (view === "not_mac") return <p className="text-sm text-slate-600" data-mail-sync-settings={view}>{notMacText(t)}</p>;
  if (view === "no_tool")
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-slate-700" data-mail-sync-settings={view}>
        <span className="max-w-2xl">{noToolText(t)}</span>
        <button type="button" disabled={busy !== ""} aria-busy={busy === "look"} onClick={async () => { setBusy("look"); await reload(); setBusy(""); }} className={btn.secondarySm}>
          {busy === "look" ? t("正在找…", "Looking…") : t("再找一次", "Look again")}</button>
      </div>
    );

  /** A press turned away: why, in place (it stays until the next press). */
  // switchOn: the press was the daily switch being turned on (a stop says the switch can't be turned on now, not "not synced")
  async function refused(rr: Parameters<typeof codeOf>[0], switchOn = false) {
    const code = codeOf(rr);
    if (code === "ai_stopped") {
      await refreshGuard();
      await reload();
      if (switchOn) setConnecting("");
      setMsg({ text: switchOn ? scheduleStoppedText(t, scopeOf(rr) ?? stoppedNow) : stoppedRefusedText(t, scopeOf(rr) ?? stoppedNow), bad: true });
      return;
    }
    if (code === "off" || code === "not_enabled") { setMsg({ text: offAlreadyText(t), bad: true }); await reload(); return; }
    if (code === "no_tool" || code === "unsupported") { await reload(); return; }
    setMsg({ text: enableRefusedText(t, code), bad: true });
  }
  async function sync(tool?: string) {
    setBusy("sync");
    setMsg(null);
    if (tool) setTried(tool);
    const rr = await syncMail(connected, connected ? null : tool);
    setBusy("");
    if (!rr.ok) { await refused(rr); return; }
    take({ ...s!, ...(connected ? { running: true } : { enabling: true, enableFailed: null }) });
    tellMail();
    void reload();
  }
  async function setSchedule(on: boolean, tool?: string) {
    setBusy("switch");
    setMsg(null);
    if (tool) setTried(tool);
    const rr = await scheduleMail(on, tool);
    setBusy("");
    if (!rr.ok) {
      if (!on && rr.code !== "network" && codeOf(rr) !== "ai_stopped") { setMsg({ text: t("没关掉，还开着。请再点一次。", "It didn't turn off; it's still on. Press it again."), bad: true }); await reload(); return; }
      await refused(rr, on);
      return;
    }
    if (connected) setMsg({ text: on ? scheduleOnToast(t, s!.time) : scheduleOffToast(t, stoppedNow) });
    tellMail();
    await reload();
  }
  async function stop() {
    setBusy("stop");
    const rr = await send<{ stopped: boolean }>("/api/mail/stop");
    setBusy("");
    if (!rr.ok) { setMsg({ text: t("没停下来，请再点一次。", "It didn't stop. Press it again."), bad: true }); return; }
    // the first sync's button says "Stop" and so does its message; a later sync's says "Skip this run"
    if (rr.data.stopped !== false) setMsg({ text: view === "enabling" ? firstStoppedToast(t, pendingOn) : stoppedToast(t) });
    void refreshGuard();
    tellMail();
    await reload();
  }
  async function disconnect() {
    setBusy("off");
    const rr = await send("/api/mail/disconnect");
    setBusy("");
    setConfirmOff(false);
    // not disconnected (the daily job or the folder could not be removed): it is still connected, and shows so
    if (!rr.ok) { setMsg({ text: t("没断开，还连着。请再点一次。", "It didn't disconnect; it's still connected. Press it again."), bad: true }); await reload(); return; }
    setMsg({ text: offToast(t) });
    tellMail();
    await reload();
  }
  async function saveSetting(body: { time?: string; tool?: string }) {
    setSaved("");
    const rr = await send("/api/mail/settings", body);
    if (!rr.ok) { setSaved("failed"); return; }
    // an earlier message ("turned on, daily at 7:00") would now say the old time or tool: the line above says the new one
    setMsg(null);
    setSaved("ok");
    window.setTimeout(() => setSaved((x) => (x === "failed" ? x : "")), 2000);
    await reload();
  }

  // every half hour (7:00, 7:30…); a time set some other way stays in the list
  const halves = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
  const times = halves.includes(s.time) ? halves : [...halves, s.time].sort();
  const firstFail = !connected && !going && s.enableFailed ? { reason: s.enableFailed.reason as string | null, tool: (s.enableFailed as { tool?: string }).tool ?? tried } : null;
  const panel: "" | "sync" | "schedule" = connected || going ? "" : connecting || (firstFail ? "sync" : "");
  const sep = <span aria-hidden className="hidden text-slate-400 sm:inline">·</span>;

  return (
    <div ref={area} className="space-y-3 text-sm text-slate-700" data-mail-sync-settings={view}>
      {/* 1. the daily background check: its own switch, off until the user turns it on */}
      <div>
        <button type="button" role="switch" aria-checked={sched || pendingOn} disabled={busy !== "" || going}
          onClick={() => (sched ? setSchedule(false) : connected ? setSchedule(true) : setConnecting("schedule"))} data-mail-schedule
          className={`flex min-h-10 items-center gap-3 rounded-md py-1 pr-2 text-left text-sm font-medium text-slate-800 disabled:opacity-60 ${focusRing}`}>
          <span aria-hidden className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors motion-reduce:transition-none ${sched || pendingOn ? "bg-blue-700" : "bg-slate-400"}`}>
            <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform motion-reduce:transition-none ${sched || pendingOn ? "translate-x-5" : "translate-x-0.5"}`} />
          </span>
          {busy === "switch" ? (sched ? t("正在关…", "Turning off…") : t("正在打开…", "Turning on…")) : scheduleLabel(t)}
        </button>
        <p className="mt-0.5 text-slate-600" data-mail-schedule-state={sched ? "on" : pendingOn ? "pending" : "off"}>
          {sched ? scheduleOnText(t, s.time, toolNow, nextRunText(t, s.time, nowMs)) : pendingOn ? schedulePendingText(t, s.time) : scheduleOffText(t)}</p>
        {connected && (
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
            {sched && (
              <label className="flex items-center gap-2">
                <span className="shrink-0 text-slate-800">{t("每天几点", "Time each day")}</span>
                <select value={s.time} onChange={(e) => saveSetting({ time: e.target.value })} className={`${field} w-auto`} data-mail-time>
                  {times.map((x) => <option key={x} value={x}>{clockText(x)}</option>)}
                </select>
              </label>
            )}
            {usable.length > 1 && (
              <label className="flex items-center gap-2">
                <span className="shrink-0 text-slate-800">{t("用", "Using")}</span>
                <select value={s.tool ?? ""} onChange={(e) => saveSetting({ tool: e.target.value })} className={`${field} w-auto`} data-mail-tool>
                  {usable.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              </label>
            )}
            {saved === "ok" ? <span role="status" className="text-xs text-emerald-700">{t("已保存", "Saved")}</span>
              : saved === "failed" ? <span role="alert" className="text-rose-700">{t("没存上，请再试一次。", "Not saved. Please try again.")}</span> : null}
          </div>
        )}
      </div>

      {/* 2. the last sync */}
      <p data-mail-last-sync>
        {lastSyncLine(t, connected ? r : null, nowMs, connected || going)}
        {connected && view === "failed" && r && <span className="text-rose-700"> {t("·", "·")} {failedWhen(t, r.startedAt, nowMs)}{failText(t, r.reason, toolName(s.tools, r.tool || s.tool), s.time, false, sched)}</span>}
      </p>

      {/* 3. one sync, at once: the same button, and the same small words as "Sync email" on Applications */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {going ? (
          <>
            <button type="button" disabled aria-busy="true" className={btn.secondarySm} data-mail-sync-now>{syncingLabel(t)}</button>
            <span role="status">{view === "enabling" ? enablingText(t) : runningText(t)}</span>
            <button type="button" onClick={stop} disabled={busy === "stop"} aria-busy={busy === "stop"} className={btn.secondarySm} data-mail-stop>
              {view === "enabling" ? (busy === "stop" ? t("正在停…", "Stopping…") : t("停下", "Stop")) : busy === "stop" ? t("正在跳过…", "Skipping…") : t("跳过这次", "Skip this run")}</button>
          </>
        ) : (
          <>
            <button type="button" onClick={() => (connected ? sync() : setConnecting("sync"))} disabled={busy !== "" || !!panel} aria-busy={busy === "sync"} className={btn.secondarySm} data-mail-sync-now>
              {busy === "sync" ? t("正在开始…", "Starting…") : view === "failed" ? t("再试一次", "Try again") : syncLabel(t)}</button>
            <span className="text-xs text-slate-600">{syncHint(t, connected)}</span>
          </>
        )}
      </div>
      {panel && (
        <MailConnect t={t} s={s} mode={panel} busy={busy === "sync" || busy === "switch"} failed={firstFail}
          onStart={(tool) => void (panel === "schedule" ? setSchedule(true, tool) : sync(tool))} onCancel={() => setConnecting("")} />
      )}
      {stoppedNow && !going && <p role="status" className="max-w-3xl text-amber-900" data-mail-ai-stopped={stoppedNow}>{aiStoppedText(t, stoppedNow, connected, sched)}</p>}
      {msg && <p role={msg.bad ? "alert" : "status"} className={msg.bad ? "text-rose-700" : "text-emerald-700"} data-mail-msg>{msg.text}</p>}
      {r?.aiRuns === 2 && <p className="text-slate-600" data-mail-twice>{twiceText(t)}</p>}

      {/* 4. where the results are */}
      <p><Link href="/track#mail" className={link}>{goTrackText(t)}</Link></p>

      {/* the bottom: disconnect (what goes, what stays), after one more press */}
      {connected && (
        <div className="border-t border-slate-200 pt-3" data-mail-disconnect>
          {confirmOff ? (
            <div className="space-y-2">
              <p className="max-w-2xl">{disconnectText(t, toolName(s.tools, r?.tool || s.tool))}</p>
              <p className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <button type="button" onClick={() => setConfirmOff(false)} disabled={busy === "off"} className={btn.secondarySm}>{t("算了", "Cancel")}</button>
                <button type="button" onClick={disconnect} disabled={busy === "off"} aria-busy={busy === "off"} className={btn.danger} data-mail-off>
                  {busy === "off" ? t("正在断开…", "Disconnecting…") : disconnectLabel(t)}</button>
              </p>
            </div>
          ) : (
            <p className="flex flex-wrap items-center gap-x-2">
              <span className="text-slate-600">{t(`现在连着 ${toolNow}。`, `Connected with ${toolNow}.`)}</span>{sep}
              <button type="button" onClick={() => setConfirmOff(true)} disabled={busy !== ""} className={btn.text} data-mail-off-ask>{disconnectLabel(t)}</button>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
