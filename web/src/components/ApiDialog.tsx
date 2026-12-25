"use client";
import { useEffect, useRef, useState } from "react";
import { tFor } from "@/lib/i18n";
import { useLocale } from "./LocaleProvider";
import { btn, field, focusRing, link } from "./ui";
import { setApiBilling } from "./guard-client";
import { apiCeilingText, CAP_OPTIONS, canTurnOnApi } from "./guard-text";
import { refreshGuard } from "./useGuardState";

// The one-screen window before API billing is allowed (docs/specs/AI底线_设计.md 3.3): it costs extra, keep the key
// secret, set a spending limit first; two boxes and a daily number, then "Allow API billing". There is no place for a key.
// The long version is /help/api, opened in a new tab so that what is ticked here stays.

export function ApiDialog({ docVersion, cap0, updated, onClose, onDone }: {
  docVersion: string; cap0: number; updated: boolean; onClose: () => void; onDone: (cap: number) => void;
}) {
  const t = tFor(useLocale());
  const [cap, setCap] = useState(CAP_OPTIONS.includes(cap0 as (typeof CAP_OPTIONS)[number]) ? cap0 : 10);
  const [ackBudget, setAckBudget] = useState(false);
  const [ackBilling, setAckBilling] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const ready = canTurnOnApi(ackBudget, ackBilling, cap);

  useEffect(() => { title.current?.focus(); }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
      if (e.key !== "Tab" || !panel.current) return;
      const all = [...panel.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input, select")];
      const first = all[0], last = all[all.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === title.current)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onClose]);

  async function allow() {
    setBusy(true); setErr(null);
    const r = await setApiBilling({ on: true, ackBudget, ackBilling, dailyCap: cap, docVersion });
    await refreshGuard();
    setBusy(false);
    if (r.ok) { onDone(cap); return; }
    setErr((r.data as { error?: string } | null)?.error === "bad_doc_version"
      ? t("说明刚更新了，关掉这个窗口再打开一次，看一眼新的再点。", "The guide was just updated. Close this window, open it again and read the new one first.")
      : t("没存上，开关还是关的。再点一次。", "Not saved; it's still off. Press again."));
  }

  const li = "flex gap-2";
  return (
    <div className="fixed inset-0 z-50 grid items-end bg-slate-900/50 p-0 sm:place-items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} data-api-dialog>
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby="oj-api-title"
        className="max-h-[100dvh] w-full overflow-y-auto rounded-t-xl bg-white p-5 shadow-xl sm:max-w-md sm:rounded-xl">
        <div className="flex items-start gap-2">
          <h2 ref={title} id="oj-api-title" tabIndex={-1} className="text-base font-semibold text-slate-900 focus:outline-none">{t("打开前，先看这三条", "Before you turn this on")}</h2>
          <button type="button" onClick={onClose} aria-label={t("关上，不打开", "Close without turning on")}
            className={`-mt-2 ml-auto inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-lg text-slate-600 hover:bg-slate-100 sm:-mt-1 sm:h-8 sm:w-8 ${focusRing}`}>×</button>
        </div>
        {updated && <p className="mt-1 text-sm text-blue-800">{t(`说明在 ${docVersion} 更新了。`, `The guide changed on ${docVersion}.`)}</p>}
        <ol className="mt-3 space-y-2 text-sm leading-6 text-slate-800">
          <li className={li}><span className="font-semibold">1.</span><span><b className="font-semibold">{t("另外收费。", "It costs extra.")}</b>{t("按用量从你的 API 账户扣钱，和订阅分开算。写一份材料估计约 $0.10，重写多、岗位描述长会更贵。", " Your API account is charged by use, separately from your plan. One application is estimated at about $0.10; more rewrites or a long posting cost more.")}</span></li>
          <li className={li}><span className="font-semibold">2.</span><span><b className="font-semibold">{t("Key 要保密。", "Keep your key secret.")}</b>{t("谁拿到都能花你的钱。别发给任何人，别贴进跟 AI 的对话。Open JobHunt 从不向你要 Key。", " Anyone with it can spend your money. Don't send it to anyone or paste it into an AI chat. Open JobHunt never asks for it.")}</span></li>
          <li className={li}><span className="font-semibold">3.</span><span><b className="font-semibold">{t("先设上限。", "Set a limit first.")}</b>{t("先在 Anthropic 或 OpenAI 的网站设好花钱上限，关掉自动充值，再登录。", " First set a spending limit on the Anthropic or OpenAI site and turn off auto-reload, then sign in.")}{" "}
            <a href="/help/api" target="_blank" rel="noopener" className={link}>{t("怎么设、怎么登录：完整说明 ↗", "How: full guide ↗")}</a></span></li>
        </ol>
        <label className="mt-4 block text-sm font-medium text-slate-800" htmlFor="oj-api-cap">{t("每天最多用 API 写几份", "How many a day at most on the API")}</label>
        <select id="oj-api-cap" value={cap} onChange={(e) => setCap(Number(e.target.value))} className={`mt-1 max-w-32 ${field}`}>
          {CAP_OPTIONS.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <p className="mt-2 text-sm text-slate-600" data-api-ceiling>{apiCeilingText(t)}</p>
        <label className="mt-3 flex min-h-10 items-center gap-2 text-sm text-slate-800">
          <input type="checkbox" checked={ackBudget} onChange={(e) => setAckBudget(e.target.checked)} className="h-4 w-4" data-ack-budget />
          {t("我已在平台上设好花钱上限", "I have set a spending limit on the platform")}
        </label>
        <label className="flex min-h-10 items-center gap-2 text-sm text-slate-800">
          <input type="checkbox" checked={ackBilling} onChange={(e) => setAckBilling(e.target.checked)} className="h-4 w-4" data-ack-billing />
          {t("我知道这会另外收费", "I know this costs extra")}
        </label>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:flex sm:justify-end">
          <button type="button" onClick={onClose} className={btn.secondary}>{t("算了", "Not now")}</button>
          <button type="button" onClick={allow} disabled={!ready || busy} aria-busy={busy || undefined} aria-describedby={!ready ? "oj-api-why" : undefined} className={btn.primary} data-api-allow>
            {busy ? t("正在打开…", "Turning on…") : t("允许用 API", "Allow API billing")}
          </button>
        </div>
        {!ready && <p id="oj-api-why" className="mt-2 text-right text-sm text-slate-600">{t("勾上面两项才能打开", "Tick both boxes to turn this on")}</p>}
        {err && <p role="alert" className="mt-2 text-sm text-rose-700">{err}</p>}
      </div>
    </div>
  );
}
