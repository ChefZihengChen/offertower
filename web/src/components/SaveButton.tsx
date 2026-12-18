"use client";
import { tFor, type Locale } from "@/lib/i18n";
import { btn } from "./ui";

/** "收藏": keep a job for later; it uses none of the user's AI plan. A switch: its name stays "收藏" for a screen reader and
 *  aria-pressed says whether it is on. Pure display: the caller saves and passes the new `saved`. about: the company and job,
 *  so that one of many such buttons in a list can be told from the others. Show it only where canSave() says so.
 *  busy: a press is being sent. It cannot be pressed again until the answer is there; not `disabled`, which would take the
 *  keyboard away from it. */
export function SaveButton({ locale, saved, busy = false, size = "sm", about = "", className = "", onToggle }: {
  locale: Locale; saved: boolean; busy?: boolean; size?: "sm" | "md"; about?: string; className?: string; onToggle: () => void;
}) {
  const t = tFor(locale);
  const name = t("收藏", "Save");
  return (
    <button type="button" data-save aria-pressed={saved} aria-label={about ? t(`${name}：${about}`, `${name}: ${about}`) : name} aria-busy={busy} aria-disabled={busy}
      onClick={() => { if (!busy) onToggle(); }} className={`${size === "md" ? btn.secondary : btn.secondarySm} whitespace-nowrap aria-disabled:cursor-not-allowed aria-disabled:opacity-50 ${className}`}>
      <span aria-hidden className={saved ? "text-amber-700" : "text-slate-500"}>{saved ? "★" : "☆"}</span>
      {saved ? t("已收藏", "Saved") : name}
    </button>
  );
}
