"use client";
import Link from "next/link";
import { useState } from "react";
import { useAddGuard } from "@/components/AddGuard";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText, send } from "@/lib/labels";
import type { Quota } from "@/lib/types";

// "想投" on a search result or a job page (PRD F17). At the user's goal for the day it asks first (components/AddGuard.tsx).
export function WantButton({ jobKey, locale, state, quota: quota0, inline = false }: { jobKey: string; locale: Locale; state: string | null; quota: Quota; inline?: boolean }) {
  const t = tFor(locale);
  const [card, setCard] = useState<number | null>(null);
  const [quota, setQuota] = useState(quota0);
  const { guard, dialog } = useAddGuard(locale);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [closed, setClosed] = useState(false);
  async function want() {
    setErr("");
    const g = await guard(quota);
    if (!g) return;
    setBusy(true);
    const r = await send<{ cardId?: number }>("/api/cards", { job_key: jobKey, ...(g.force ? { force: true } : {}) });
    setBusy(false);
    const fresh = (r.data as { quota?: Quota } | null)?.quota;
    if (fresh) setQuota(fresh);
    if (r.ok && r.data.cardId) setCard(r.data.cardId);
    // The job closed between the page loading and the click: nothing to retry, so the button goes away for good.
    else if (!r.ok && r.code === "job_closed") setClosed(true);
    // Anything else: the job was not added. Say so next to the button, which stays there for another try.
    else setErr(t("没有加入要投的清单。", "This job was not added to your list.") + " " + errorText(locale, r.ok ? "failed" : r.code));
  }
  if (card) return <Link href={`/apply/${card}`} className="text-sm text-blue-700 underline">{t("已加入，去看材料", "Added: see materials")}</Link>;
  if (closed) {
    return (
      <span role="status" title={errorText(locale, "job_closed")} className={inline ? "block max-w-[12rem] text-right text-sm text-slate-500" : "block max-w-sm text-sm text-slate-600"}>
        {inline ? t("这个岗位已下架", "This job has closed") : errorText(locale, "job_closed")}
      </span>
    );
  }
  if (state === "want") return <span className="text-sm text-slate-500">{t("已在要投的", "In your list")}</span>;
  return (
    <span className={inline ? "block max-w-[14rem] text-right" : "block max-w-sm"}>
      {dialog}
      <button disabled={busy} onClick={want} className="rounded-md bg-blue-700 px-3 py-1.5 text-sm text-white disabled:opacity-40">
        {busy ? t("正在加入…", "Adding…") : err ? t("再试一次", "Try again") : t("想投", "Want")}
      </button>
      {err && <span role="alert" className="mt-1 block text-xs text-rose-700">{err}</span>}
    </span>
  );
}
