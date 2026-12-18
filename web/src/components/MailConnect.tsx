"use client";
import { useState } from "react";
import { box, btn, field } from "@/components/ui";
import type { T } from "@/lib/i18n";
import {
  connectText, connectTitle, costText, failText, privacyText, startScheduleLabel, startSyncLabel, toolName, usableTools, usingText, type MailState,
} from "./mail-text";

// "Connect your email first": shown before the first sync, by "Sync email" on Applications, by "Sync email" or the daily switch in
// the settings. What happens, that it only reads, what it costs, which tool; then one press starts it. Nothing starts before.

/** mode: "sync" (a first sync only) or "schedule" (the first sync, then the daily check). failed: the last try failed with this
 *  tool (its reason is shown until another tool is picked). onStart gets the chosen tool. */
export function MailConnect({ t, s, mode, busy, failed, onStart, onCancel }: {
  t: T; s: MailState; mode: "sync" | "schedule"; busy: boolean;
  failed: { reason: string | null; tool: string | null } | null;
  onStart: (tool: string) => void; onCancel: () => void;
}) {
  const usable = usableTools(s.tools);
  const [tool, setTool] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const chosen = tool ?? s.tool ?? s.recommended ?? usable[0]?.id ?? null;
  // a failure is about the tool it was tried with; once another is picked it no longer applies
  const shownFail = failed && (!tool || tool === failed.tool) ? failed : null;
  return (
    <div className={`mt-2 ${box.info}`} data-mail-connect={mode}>
      <h3 className="text-sm font-semibold text-slate-900">{connectTitle(t)}</h3>
      <p className="mt-1 max-w-2xl">{connectText(t, toolName(s.tools, chosen))}</p>
      <p className="mt-1 max-w-2xl text-slate-600">{privacyText(t)}</p>
      <p className="mt-1 max-w-2xl text-slate-600" data-mail-cost>{costText(t)}</p>
      {shownFail && (
        <div role="alert" className="mt-3 rounded-md border border-rose-200 bg-white p-3 text-rose-800" data-mail-enable-failed>
          <p className="font-medium">{t("这次没连上，什么都没留下。", "It didn't connect, and nothing was left behind.")}</p>
          <p className="mt-0.5">{failText(t, shownFail.reason, shownFail.tool ? toolName(s.tools, shownFail.tool) : t("AI 工具", "AI tool"), s.time, true)}</p>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <button type="button" onClick={() => chosen && onStart(chosen)} disabled={busy || !chosen} aria-busy={busy} className={btn.primary} data-mail-start>
          {busy ? t("正在开始…", "Starting…") : shownFail ? t("再试一次", "Try again") : mode === "schedule" ? startScheduleLabel(t) : startSyncLabel(t)}</button>
        {picking && usable.length > 1 ? (
          <label className="flex items-center gap-2 text-slate-700">
            <span className="shrink-0">{t("用", "Using")}</span>
            <select value={chosen ?? ""} onChange={(e) => { setTool(e.target.value); setPicking(false); }} className={`${field} w-auto`} autoFocus>
              {usable.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
        ) : (
          <span className="flex flex-wrap items-center gap-x-2 text-slate-700">
            <span>{usingText(t, toolName(s.tools, chosen))}</span>
            {usable.length > 1 && <button type="button" onClick={() => setPicking(true)} className={btn.text}>{t("换一个", "Change")}</button>}
          </span>
        )}
        <button type="button" onClick={onCancel} disabled={busy} className={btn.text} data-mail-cancel>{t("算了", "Cancel")}</button>
      </div>
    </div>
  );
}
