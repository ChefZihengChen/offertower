"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import { tFor } from "@/lib/i18n";
import { ApiDialog } from "./ApiDialog";
import { useLocale } from "./LocaleProvider";
import { toast } from "./Toast";
import { box, field, focusRing, link } from "./ui";
import { setApiBilling, setApiCap } from "./guard-client";
import { apiCeilingText, apiSummary, CAP_OPTIONS, lastRunText } from "./guard-text";
import { refreshGuard, useGuardState } from "./useGuardState";

// "AI 怎么付费" in the profile (docs/specs/AI底线_设计.md 3.2): one switch, off by default; turning it on goes through
// ApiDialog. Never a field for a key. `live` is false while nothing in this app starts an AI by itself (background
// writing, the email check and the extension are not on the guard yet): then there is nothing that could be paid by
// API, so the switch is not shown, only what is true now. A switch already on (from before) can still be turned off.

export function ApiBilling({ live }: { live: boolean }) {
  const t = tFor(useLocale());
  // the section's own summary line (app/profile/page.tsx) is drawn on the server: after a change here it is drawn again
  const router = useRouter();
  const s = useGuardState();
  const a = s?.api;
  const [dialog, setDialog] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const sw = useRef<HTMLButtonElement>(null);
  const on = !!a?.allowed;
  const close = useCallback(() => { setDialog(false); requestAnimationFrame(() => sw.current?.focus()); }, []);

  async function turnOff() {
    setBusy(true); setErr(null);
    const r = await setApiBilling({ on: false });
    await refreshGuard();
    router.refresh();
    setBusy(false);
    if (!r.ok) { setErr(t("没关成，开关还开着。再点一次。", "Not turned off; it's still on. Press again.")); return; }
    toast({ text: t("已改回只用订阅。正在用 API 写的已经停下。", "Back to your plan only. Anything running on the API has stopped.") });
  }
  async function changeCap(cap: number) {
    if (!a) return;
    setErr(null);
    // only the day's number changes: no new yes, no token (POST /api/guard/api/cap)
    const r = await setApiCap(cap);
    await refreshGuard();
    router.refresh();
    setErr(r.ok ? null : t("没存上，再选一次。", "Not saved; choose again."));
    if (r.ok) toast({ text: t(`已保存：每天最多 ${cap} 份。`, `Saved: at most ${cap} a day.`) });
  }

  const showSwitch = live || on || !!a?.consentOld;
  return (
    <div data-api-billing>
      <p className="mb-1 flex flex-wrap items-baseline gap-x-3 text-sm text-slate-600">
        <span>{on ? t("你允许了用 API 付费。", "You allowed API billing.") : t("现在只用你的 AI 工具订阅（Claude Code、Codex），不会另外花钱。订阅够用就不用动这里。", "Only your AI tool's plan (Claude Code, Codex) is used now, at no extra cost. If it's enough, leave this alone.")}</span>
        <span className="text-xs text-slate-500" data-api-summary>{apiSummary(t, a)}</span>
      </p>
      {!showSwitch && (
        <p className="mb-2 max-w-2xl text-sm text-slate-600" data-api-not-yet>
          {t("这个网页现在还不会自己启动 AI，所以没有哪一步会用 API 付费，这里先不放开关。你在对话里用的 AI 走订阅还是 API，由那个工具自己的登录决定。",
             "This app does not start an AI by itself yet, so nothing here can be paid by API and there is no switch for now. Whether the AI in your chat uses your plan or the API depends on how that tool is signed in.")}
        </p>
      )}
      {a?.consentOld && (
        <p className={`mb-3 ${box.attention}`} data-api-consent-old>
          {t(`API 付费的说明在 ${a.docVersion} 更新了，看一遍再勾一次，就能接着用 API。在那之前只用订阅。`, `The API billing guide changed on ${a.docVersion}. Read it and tick again to keep using the API. Until then only your plan is used.`)}{" "}
          <button type="button" onClick={() => setDialog(true)} className={`font-medium ${link}`}>{t("看更新", "See what changed")}</button>
        </p>
      )}
      {showSwitch && (
        <button ref={sw} type="button" role="switch" aria-checked={on} disabled={busy || !a} onClick={() => (on ? turnOff() : setDialog(true))} data-api-switch
          className={`flex min-h-10 items-center gap-3 rounded-md py-1 pr-2 text-left text-sm font-medium text-slate-800 disabled:opacity-60 ${focusRing}`}>
          <span aria-hidden className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors motion-reduce:transition-none ${on ? "bg-blue-700" : "bg-slate-400"}`}>
            <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform motion-reduce:transition-none ${on ? "translate-x-5" : "translate-x-0.5"}`} />
          </span>
          {t("允许用 API（另外收费）", "Allow API billing (costs extra)")}
        </button>
      )}
      {on && a && (
        <div className="mt-2 space-y-2 text-sm text-slate-700">
          <p className="flex flex-wrap items-center gap-2">
            <label htmlFor="oj-api-cap-now">{t("每天最多用 API 写", "At most, on the API, per day:")}</label>
            <select id="oj-api-cap-now" value={a.cap} onChange={(e) => changeCap(Number(e.target.value))} className={`max-w-24 ${field}`}>
              {[...new Set([...CAP_OPTIONS, a.cap])].sort((x, y) => x - y).map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            <span>{t(`份 · 今天用了 ${a.usedToday} 份`, `· ${a.usedToday} used today`)}</span>
          </p>
          <p className="text-slate-600" data-api-ceiling>{apiCeilingText(t)}</p>
          {a.consentedAt && <p className="text-slate-600">{t(`${a.consentedAt.slice(0, 10)} 同意的说明（版本 ${a.consentVersion}）`, `Guide agreed on ${a.consentedAt.slice(0, 10)} (version ${a.consentVersion})`)}</p>}
          {lastRunText(t, a.lastBilling) && <p className="text-slate-600">{lastRunText(t, a.lastBilling)}</p>}
          <p className="text-slate-600">{t("关掉后马上改回只用订阅，正在用 API 写的会停下。", "Turning this off goes back to your plan at once; anything running on the API stops.")}</p>
        </div>
      )}
      {err && <p role="alert" className="mt-2 text-sm text-rose-700">{err}</p>}
      <p className="mt-2 text-sm"><Link href="/help/api" className={link}>{t("用 API 付费要注意什么 →", "What to know before paying by API →")}</Link></p>
      {dialog && a && (
        <ApiDialog docVersion={a.docVersion} cap0={a.cap} updated={a.consentOld} onClose={close}
          onDone={(cap) => { close(); router.refresh(); toast({ text: t(`已允许用 API，每天最多 ${cap} 份。`, `API billing allowed, ${cap} a day at most.`) }); }} />
      )}
    </div>
  );
}
