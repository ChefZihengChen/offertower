"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { shortDate } from "@/app/track/track-text";
import { onExtraChanged } from "@/components/BigCompanyAsk";
import { tFor, type Locale } from "@/lib/i18n";
import { extraLine, refreshNote, refreshText, swappedText, type ExtraView } from "@/lib/refresh-core.mjs";

type S = { running: boolean; auto?: boolean; lastSuccessAt: number | null; status: string | null; code?: string | null; swapped?: number; now: number; extra?: ExtraView };

const TONE = {
  blue: "mb-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900",
  green: "mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900",
  gray: "mb-3 text-xs text-slate-400",
};

// One small line: when the job library was last updated. It asks again every 30 seconds (every 5 while the big-company jobs
// the user just asked for are on their way) and never moves the page. While an update runs, or when the last one did not
// work, the line is a little louder. What the optional big-company jobs add is in the same line, one thing at a time
// (lib/refresh-core.mjs extraLine). When an update that was running has ended, the page's data is read again, so new jobs
// show without a reload.
export function RefreshNote({ locale, initial }: { locale: Locale; initial: S }) {
  const [s, setS] = useState(initial);
  const router = useRouter();
  const was = useRef(initial.running);
  const fast = s.extra?.choice === "on" && !s.extra.ever_ok && s.extra.phase != null;
  // the switch was just changed on this page: say it at once, not at the next tick
  useEffect(() => onExtraChanged((extra) => setS((o) => ({ ...o, extra }))), []);
  useEffect(() => {
    const h = window.setInterval(async () => {
      if (document.hidden) return;
      try {
        const r = await fetch("/api/refresh/status", { cache: "no-store" });
        if (!r.ok) return;
        const next = (await r.json()) as S;
        if (was.current && !next.running) router.refresh();
        was.current = next.running;
        setS(next);
      } catch { /* the next tick asks again */ }
    }, fast ? 5_000 : 30_000);
    return () => window.clearInterval(h);
  }, [router, fast]);
  const note = refreshNote(s, s.now);
  const swapped = s.swapped ?? 0;
  const t = tFor(locale);
  if (swapped > 0) return <p data-refresh-swapped className={TONE.green} role="status">{swappedText(swapped, t)}</p>;
  const today = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(s.now));
  const big = extraLine({ note, swapped, extra: s.extra ?? null, now: s.now }, t, (d) => shortDate(d, today));
  if (big && !big.append) {
    return (
      <p data-refresh-note data-extra-line={big.id} className={TONE[big.tone]} role="status">
        {big.text}{big.search && <>{" "}<Link href="/search" className="font-medium underline">{t("去搜岗位 →", "Search →")}</Link></>}
      </p>
    );
  }
  const text = [refreshText(note, t), big?.text].filter(Boolean).join(" · ");
  if (!text) return null;
  const loud = !!note && (note.running || !!note.problem);
  return <p data-refresh-note data-extra-line={big?.id} className={loud ? TONE.blue : TONE.gray} role={loud || big ? "status" : undefined}>{text}</p>;
}
