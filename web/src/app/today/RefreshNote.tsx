"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import { refreshNote, refreshText } from "@/lib/refresh-core.mjs";

type S = { running: boolean; auto?: boolean; lastSuccessAt: number | null; status: string | null; now: number };

// One small line: when the job library was last updated. It asks again every 30 seconds and never moves the page.
// While an update runs, or when the last one did not work, the line is a little louder. When an update that was running
// has ended, the page's data is read again, so new jobs show without a reload.
export function RefreshNote({ locale, initial }: { locale: Locale; initial: S }) {
  const [s, setS] = useState(initial);
  const router = useRouter();
  const was = useRef(initial.running);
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
    }, 30_000);
    return () => window.clearInterval(h);
  }, [router]);
  const note = refreshNote(s, s.now);
  const text = refreshText(note, tFor(locale));
  if (!text) return null;
  const loud = !!note && (note.running || !!note.problem);
  return loud
    ? <p data-refresh-note className="mb-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900" role="status">{text}</p>
    : <p data-refresh-note className="mb-3 text-xs text-slate-400">{text}</p>;
}
