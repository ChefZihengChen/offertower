"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useLive } from "@/components/useStages";

/** Keeps a page up to date that is drawn by the server from where the jobs stand: when the signature the page's one
 *  question brings back (components/useStages.ts) differs from the one it was drawn from, it is drawn again. */
export function LiveRefresh({ sig }: { sig: string }) {
  const router = useRouter();
  const { sig: now, at } = useLive();
  useEffect(() => {
    if (now !== null && now !== sig) router.refresh();
  }, [now, at, sig, router]);   // at: asked again after every answer, until the page has caught up
  return null;
}
