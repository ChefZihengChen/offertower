"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { btn } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";
import { refreshNote, refreshText, swappedText } from "@/lib/refresh-core.mjs";

type S = { running: boolean; auto?: boolean; lastSuccessAt: number | null; status: string | null; code?: string | null; swapped?: number; now: number };

// One small line: when the job library was last updated. It asks again every 30 seconds and never moves the page.
// While an update runs, or when the last one did not work, the line is a little louder.
// When an update that was running has ended, the list is NOT drawn again by itself (the library is ordered by score, and
// rows would jump while the user reads): a green line says so, with a button that orders the list again from page 1
// (resort: the library's address with no snapshot). The words of the update itself belong to the big-company line.
export function RefreshNote({ locale, initial, resort }: { locale: Locale; initial: S; resort: string }) {
  const [s, setS] = useState(initial);
  const [done, setDone] = useState(false);
  const router = useRouter();
  const was = useRef(initial.running);
  useEffect(() => {
    const h = window.setInterval(async () => {
      if (document.hidden) return;
      try {
        const r = await fetch("/api/refresh/status", { cache: "no-store" });
        if (!r.ok) return;
        const next = (await r.json()) as S;
        if (was.current && !next.running && next.status !== "failed" && next.status !== "offline" && next.status !== "no_python") setDone(true);
        was.current = next.running;
        setS(next);
      } catch { /* the next tick asks again */ }
    }, 30_000);
    return () => window.clearInterval(h);
  }, []);
  const note = refreshNote(s, s.now);
  const swapped = s.swapped ?? 0;
  const t = tFor(locale);
  const text = refreshText(note, t);
  if (done) {
    return (
      <p data-refresh-done className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900" role="status">
        <span>{t("岗位库更新好了。列表先不动，免得你看到一半顺序变了。", "The job library is updated. The list stays as it is so nothing moves while you read.")}</span>
        <button type="button" onClick={() => { setDone(false); router.push(resort); }} className={btn.secondarySm}>{t("按新的岗位库重排", "Re-sort with the new jobs")}</button>
      </p>
    );
  }
  if (swapped > 0) {
    return <p data-refresh-swapped className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900" role="status">{swappedText(swapped, t)}</p>;
  }
  if (!text) return null;
  const loud = !!note && (note.running || !!note.problem);
  return loud
    ? <p data-refresh-note className="mb-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900" role="status">{text}</p>
    : <p data-refresh-note className="mb-3 text-xs text-slate-500">{text}</p>;
}
