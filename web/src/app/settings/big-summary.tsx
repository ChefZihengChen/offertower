"use client";
import { useEffect, useSyncExternalStore } from "react";
import { tFor, type Locale } from "@/lib/i18n";

// The one line beside the title of "大公司岗位" in Settings. It follows what the section below it says (BigCompanies.tsx publishes
// it after every answer of the program), so turning the jobs on or off changes this line at once, without a reload.
export type BigNow = { on: boolean; n: number };
let current: BigNow | null = null;
const listeners = new Set<() => void>();
export function publishBig(v: BigNow) {
  if (current && current.on === v.on && current.n === v.n) return;
  current = v;
  for (const f of listeners) f();
}
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

/** The words of the line: "现在没开", "开着", or "开着 · 1,234 个" once jobs are in. */
export function bigSummaryText(t: (zh: string, en: string) => string, v: BigNow): string {
  if (!v.on) return t("现在没开", "Off");
  return v.n > 0 ? t(`开着 · ${v.n.toLocaleString("en-US")} 个岗位`, `On · ${v.n.toLocaleString("en-US")} job${v.n === 1 ? "" : "s"}`) : t("开着", "On");
}

export function BigSummary({ locale, initial }: { locale: Locale; initial: BigNow }) {
  const t = tFor(locale);
  const v = useSyncExternalStore(subscribe, () => current ?? initial, () => initial);
  // leaving the page forgets it: the next visit starts from what the server says
  useEffect(() => () => { current = null; }, []);
  return <span data-big-summary>{bigSummaryText(t, v)}</span>;
}
