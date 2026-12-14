"use client";
import { useCallback, useRef, useState } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import { overGoal } from "@/lib/queue";
import type { Quota } from "@/lib/types";

// At the user's own goal (applied plus in line) a "want" is not refused: the user is asked, once, and may say "don't ask
// again today" (kept in this browser for this computer's day). `guard(quota)` answers { force } to send with the want
// ("force: true" lets the server add it past the day's count), or null when the user said no.

const dayKey = () => { const d = new Date(); return `oj-add-ok-${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
const silenced = () => { try { return localStorage.getItem(dayKey()) === "1"; } catch { return false; } };

export function useAddGuard(locale: Locale) {
  const t = tFor(locale);
  const [ask, setAsk] = useState<{ n: number } | null>(null);
  const [off, setOff] = useState(false);
  const pending = useRef<((ok: boolean) => void) | null>(null);
  const offRef = useRef(false);

  const guard = useCallback((q: Quota | null | undefined) => new Promise<{ force: boolean } | null>((resolve) => {
    if (!q || !overGoal(q)) return resolve({ force: false });
    if (silenced()) return resolve({ force: true });
    offRef.current = false;
    setOff(false);
    setAsk({ n: q.limit });
    pending.current = (ok) => {
      if (ok && offRef.current) { try { localStorage.setItem(dayKey(), "1"); } catch { /* asked again next time */ } }
      setAsk(null);
      resolve(ok ? { force: true } : null);
    };
  }), []);

  const dialog = ask && (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" role="dialog" aria-modal="true" data-add-confirm>
      <div className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl">
        <p className="text-sm text-slate-800">
          {t(`今天已投加排队到了 ${ask.n} 份（你的每日目标，可在「我的档案」里改）。还要再加这一个吗？一次排很多会用掉较多订阅额度。`,
             `You have ${ask.n} applied or in line today (your daily goal, set in My profile). Add this one too? Many at once uses more of your AI plan.`)}
        </p>
        <label className="mt-3 flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" checked={off} onChange={(e) => { setOff(e.target.checked); offRef.current = e.target.checked; }} />
          {t("今天不再提醒", "Don't ask again today")}
        </label>
        <div className="mt-4 flex justify-end gap-2">
          <button onClick={() => pending.current?.(false)} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm">{t("算了", "Not now")}</button>
          <button onClick={() => pending.current?.(true)} className="rounded-md bg-blue-700 px-3 py-1.5 text-sm text-white">{t("再加一个", "Add it")}</button>
        </div>
      </div>
    </div>
  );
  return { guard, dialog };
}
