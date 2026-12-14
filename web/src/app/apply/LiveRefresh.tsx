"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Keeps a to-apply page up to date: every 4 seconds it asks for the queue's signature (api/apply/status) and refreshes
 *  the page when it differs from the one the page was drawn from. Nothing to click. */
export function LiveRefresh({ sig }: { sig: string }) {
  const router = useRouter();
  useEffect(() => {
    const h = window.setInterval(async () => {
      if (document.hidden) return;
      try {
        const r = await fetch("/api/apply/status");
        if (!r.ok) return;
        const j = await r.json();
        if (typeof j.sig === "string" && j.sig !== sig) router.refresh();
      } catch {
        // offline for a moment: the next tick asks again
      }
    }, 4000);
    return () => window.clearInterval(h);
  }, [sig, router]);
  return null;
}
