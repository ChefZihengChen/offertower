"use client";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import { silenceKey, wantAction } from "@/lib/queue";
import type { Quota } from "@/lib/types";
import { btn } from "./ui";

// At the user's own goal (applied plus not sent yet) one more job is not refused: the user is asked, once, and may say
// "don't ask again today" (kept in this browser for this user and this local day). `guard(quota)` answers { force } to send
// with the request ("force: true" lets the server add it past the day's count), or null when the user said no.

const silenced = (q: Quota) => { try { return localStorage.getItem(silenceKey(q)) === "1"; } catch { return false; } };

export function useAddGuard(locale: Locale) {
  const t = tFor(locale);
  const [ask, setAsk] = useState<Quota | null>(null);
  const [off, setOff] = useState(false);
  const pending = useRef<((ok: boolean) => void) | null>(null);
  const offRef = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  const title = useId();

  const guard = useCallback((q: Quota | null | undefined) => new Promise<{ force: boolean } | null>((resolve) => {
    if (!q) return resolve({ force: false });
    const act = wantAction(q, silenced(q));
    if (act !== "ask") return resolve({ force: act === "go_forced" });
    offRef.current = false;
    setOff(false);
    setAsk(q);
    pending.current = (ok) => {
      if (ok && offRef.current) { try { localStorage.setItem(silenceKey(q), "1"); } catch { /* asked again next time */ } }
      setAsk(null);
      resolve(ok ? { force: true } : null);
    };
  }), []);

  // the keyboard goes into the question, stays in it, and returns to the button that asked
  const open = !!ask;
  useEffect(() => {
    if (!open) return;
    const from = document.activeElement as HTMLElement | null;
    const items = () => [...(box.current?.querySelectorAll<HTMLElement>("input, button") ?? [])];
    items().at(-1)?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); pending.current?.(false); }
      if (e.key !== "Tab") return;
      const all = items(), i = all.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
    };
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("keydown", key, true); from?.focus?.(); };
  }, [open]);

  const n = ask ? ask.applied + ask.queued : 0;
  const dialog = ask && (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby={title} data-add-confirm>
      <div ref={box} className="w-full max-w-sm rounded-xl bg-white p-5 text-left shadow-xl">
        <p id={title} className="text-sm text-slate-800">
          {t(`今天已投和还没投的一共 ${n} 份，${n > ask.limit ? "超过" : "到"}了你定的每日目标（${ask.limit} 份）。还要定制这一个吗？`,
             `Applied and not sent yet add up to ${n}, ${n > ask.limit ? "past" : "at"} your daily goal of ${ask.limit}. Tailor this one too?`)}
        </p>
        <label className="mt-3 flex min-h-10 items-center gap-2 text-sm text-slate-600 sm:min-h-0">
          <input type="checkbox" checked={off} onChange={(e) => { setOff(e.target.checked); offRef.current = e.target.checked; }} />
          {t("今天不再提醒", "Don't ask again today")}
        </label>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={() => pending.current?.(false)} className={btn.secondary}>{t("算了", "Not now")}</button>
          <button type="button" onClick={() => pending.current?.(true)} className={btn.primary}>{t("继续定制", "Tailor it")}</button>
        </div>
      </div>
    </div>
  );
  return { guard, dialog };
}
