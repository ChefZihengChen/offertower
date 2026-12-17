"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Locale } from "@/lib/i18n";
import { errorText, send } from "@/lib/labels";

/** One choice saved as soon as it is picked (POST /api/profile), with a word that it was or the reason it was not. A
 *  save that failed puts the earlier choice back. body: what is sent; said: the word after a save; after: what else a
 *  save starts. */
export function useSaveOne<V extends string>(locale: Locale, saved: V | null, o: { body: (v: V) => object; said: (v: V) => string; after?: (v: V) => void }) {
  const router = useRouter();
  const [v, setV] = useState<V | null>(saved);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function pick(next: V) {
    if (busy || next === v) return;
    const before = v;
    setV(next);
    setBusy(true);
    setMsg(null);
    const r = await send("/api/profile", o.body(next));
    setBusy(false);
    if (!r.ok) { setV(before); return setMsg({ ok: false, text: errorText(locale, r.code) }); }
    o.after?.(next);
    setMsg({ ok: true, text: o.said(next) });
    router.refresh();
  }
  // the line is always there (empty until a save), so "Saved" appearing does not push anything down
  const note = <p role={msg?.ok === false ? "alert" : "status"} className={`mt-2 min-h-5 text-sm ${msg?.ok === false ? "text-rose-700" : "text-emerald-700"}`}>{msg?.text ?? ""}</p>;
  return { v, busy, pick, note, saidSomething: !!msg };
}
