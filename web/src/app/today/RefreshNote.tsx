"use client";
import { useEffect, useState } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import { refreshNote, refreshText } from "@/lib/refresh-core.mjs";

type S = { running: boolean; lastSuccessAt: number | null; status: string | null; now: number };

// One small grey line: when the job library was last updated. It asks again every 30 seconds and never moves the page.
export function RefreshNote({ locale, initial }: { locale: Locale; initial: S }) {
  const [s, setS] = useState(initial);
  useEffect(() => {
    const h = window.setInterval(async () => {
      if (document.hidden) return;
      try {
        const r = await fetch("/api/refresh/status", { cache: "no-store" });
        if (r.ok) setS((await r.json()) as S);
      } catch { /* the next tick asks again */ }
    }, 30_000);
    return () => window.clearInterval(h);
  }, []);
  const text = refreshText(refreshNote(s, s.now), tFor(locale));
  if (!text) return null;
  return <p className="mb-3 text-xs text-slate-400">{text}</p>;
}
