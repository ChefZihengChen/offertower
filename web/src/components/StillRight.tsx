"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import { btn } from "./ui";

/** 【这句还对】 beside a line that rests on a fact the user changed: kept until that fact changes again. No AI is asked.
 *  url: api/cards/[id]/confirm or api/resume/confirm. confirm: the line's mark. about: the line, for a screen reader. */
export function StillRight({ locale, url, confirm, about }: { locale: Locale; url: string; confirm: string; about: string }) {
  const t = tFor(locale);
  const router = useRouter();
  const [sending, setSending] = useState(false);
  const [drawing, draw] = useTransition();
  const [says, setSays] = useState("");
  const busy = sending || drawing, word = t("这句还对", "Still right");
  async function press() {
    if (busy) return;
    setSending(true);
    setSays("");
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm }) }).catch(() => null);
    setSending(false);
    if (!r?.ok) setSays(r?.status === 409 ? t("这句或你的事实刚又变过，请再看一眼。", "This line or your facts just changed. Please look again.") : t("没能记下来，请再点一次。", "It was not saved. Please press again."));
    if (r?.ok || r?.status === 409) draw(() => router.refresh());
  }
  return (
    <span className="mt-1 block">
      <button type="button" data-still-right={confirm} disabled={busy} aria-busy={busy} aria-label={`${word}${t("：", ": ")}${about}`} onClick={() => void press()} className={btn.secondarySm}>{busy ? t("正在记…", "Saving…") : word}</button>
      {says && <span role="alert" className="ml-2 text-sm text-rose-700">{says}</span>}
    </span>
  );
}
