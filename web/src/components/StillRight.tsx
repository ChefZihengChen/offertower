"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import { at, lineOf, pressed, useStillRight } from "./still-right-store";
import { box, btn } from "./ui";

/** Sends one of the two, and has the page drawn again. What was typed in a box stays there: only what is on file is drawn anew. */
function useSend(url: string, mark: string) {
  const router = useRouter();
  const [sending, setSending] = useState(false);
  const [drawing, draw] = useTransition();
  const busy = sending || drawing;
  async function send(what: "confirm" | "undo") {
    if (busy) return;
    setSending(true);
    pressed(url, mark, null);
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [what]: mark }) }).catch(() => null);
    setSending(false);
    pressed(url, mark, r?.ok ? (what === "confirm" ? "kept" : null) : r?.status === 409 ? "changed" : "failed");
    if (r?.ok || r?.status === 409) draw(() => router.refresh());
  }
  return { busy, send };
}

/** 【这句还对】 beside a line that rests on a fact the user changed: kept until that fact changes again. No AI is asked.
 *  url: api/cards/[id]/confirm or api/resume/confirm. confirm: the line's mark. about: the line, for a screen reader. copied: its box is one
 *  to copy from, with nothing to save. With other words in the box it cannot be pressed: it would speak of the old ones. */
export function StillRight({ locale, url, confirm, about, copied }: { locale: Locale; url: string; confirm: string; about: string; copied?: boolean }) {
  const t = tFor(locale), { busy, send } = useSend(url, confirm);
  const { typed, refused } = useStillRight(), line = at(url, lineOf(confirm)), other = typed.has(line), says = refused.get(line), word = t("这句还对", "Still right");
  return (
    <span className="mt-1 block">
      <button type="button" data-still-right={confirm} disabled={busy || other} aria-busy={busy} aria-label={`${word}${t("：", ": ")}${about}`} onClick={() => void send("confirm")} className={btn.secondarySm}>{busy ? t("正在记…", "Saving…") : word}</button>
      {other && !busy && <span data-unsaved className="ml-2 text-sm text-slate-700">{copied ? t("框里的字你改过了，直接复制就行；这个按钮说的是原来那句", "You changed the words in the box: just copy them. This button is about the line as it was")
        : t("先点【保存并检查】", "Press “Save and check” first")}</span>}
      {says && !busy && !other && <span role="alert" className="ml-2 text-sm text-rose-700">{says === "changed" ? t("这句或你的事实刚又变过，请再看一眼。", "This line or your facts just changed. Please look again.") : t("没能记下来，请再点一次。", "It was not saved. Please press again.")}</span>}
    </span>
  );
}

/** Where 【这句还对】 was, once it is kept: says so, with 【撤销】, until the page is loaded again. by: the mark. boxGoes: the answer stands in a box
 *  that goes when this is taken back, so words typed there have to be copied first. */
export function JustKept({ locale, url, by, about, boxGoes }: { locale: Locale; url: string; by: string; about: string; boxGoes?: boolean }) {
  const t = tFor(locale), { busy, send } = useSend(url, by);
  const { typed, kept, refused } = useStillRight(), line = at(url, lineOf(by)), other = !!boxGoes && typed.has(line), word = t("撤销", "Undo");
  if (!kept.has(at(url, by))) return null;
  return (
    <span data-just-kept className="mt-1 block text-sm text-emerald-800">
      <span role="status">{t("已记下：这句还对", "Noted: still right")}</span>
      <button type="button" disabled={busy || other} aria-busy={busy} aria-label={`${word}${t("：", ": ")}${about}`} onClick={() => void send("undo")} className={`ml-2 ${btn.secondarySm}`}>{busy ? t("正在撤销…", "Undoing…") : word}</button>
      {other && !busy && <span className="ml-2 text-slate-700">{t("框里的字你改过：先复制走，改回原样才能撤销", "You changed the words in the box: copy them first, then put them back as they were to undo")}</span>}
      {refused.has(line) && !busy && <span role="alert" className="ml-2 text-rose-700">{t("没能撤销，请再点一次。", "It was not undone. Please press again.")}</span>}
    </span>
  );
}

/** The same for all the lines of a resume called right since the page was loaded, where the list of what to check stands. */
export function KeptList({ locale, url, list, className }: { locale: Locale; url: string; list: { by: string; text: string }[]; className?: string }) {
  const t = tFor(locale), { kept } = useStillRight(), here = list.filter((x) => kept.has(at(url, x.by)));
  if (!here.length) return null;
  return (
    <ul className={`mb-3 space-y-2 ${box.neutral} ${className ?? ""}`}>{here.map((x) => (
      <li key={x.by} className="break-words">{t(`「${x.text}」`, `“${x.text}”`)}<JustKept locale={locale} url={url} by={x.by} about={x.text} /></li>
    ))}</ul>
  );
}
