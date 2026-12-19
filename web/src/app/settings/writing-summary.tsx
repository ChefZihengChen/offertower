"use client";
import { useEffect, useSyncExternalStore } from "react";
import { tFor, type Locale } from "@/lib/i18n";

// The one line beside the titles "简历写法" and "简答题写法" in Settings (docs/specs/写法要求_设计.md 2.1). It follows what the list
// below it last read (WritingList.tsx publishes after every change and every reading again), so a change made on the page or by the
// user's AI in a chat shows here without a reload.
export type WritingArea = "resume" | "answers";
export type WritingNow = { count: number; changed: boolean; aiToday: boolean };
const current: Partial<Record<WritingArea, WritingNow>> = {};
const listeners = new Set<() => void>();
export function publishWriting(area: WritingArea, v: WritingNow) {
  const was = current[area];
  if (was && was.count === v.count && was.changed === v.changed && was.aiToday === v.aiToday) return;
  current[area] = v;
  for (const f of listeners) f();
}
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

/** "默认 7 条", "改过 · 8 条", "空的 · 只按不能改的几条写", each with " · 你的 AI 今天改过" after it when the user's AI changed the list today. */
export function writingSummaryText(t: (zh: string, en: string) => string, v: WritingNow): string {
  const head = v.count === 0 ? t("空的 · 只按不能改的几条写", "Empty · only the fixed rules")
    : v.changed ? t(`改过 · ${v.count} 条`, `Changed · ${v.count}`) : t(`默认 ${v.count} 条`, `Default · ${v.count}`);
  return head + (v.aiToday ? t(" · 你的 AI 今天改过", " · your AI changed it today") : "");
}

export function WritingSummary({ locale, area, initial }: { locale: Locale; area: WritingArea; initial: WritingNow }) {
  const t = tFor(locale);
  const v = useSyncExternalStore(subscribe, () => current[area] ?? initial, () => initial);
  // leaving the page forgets it: the next visit starts from what the server says
  useEffect(() => () => { delete current[area]; }, [area]);
  return <span data-writing-summary={area}>{writingSummaryText(t, v)}</span>;
}
