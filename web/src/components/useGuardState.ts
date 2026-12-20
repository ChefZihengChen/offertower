"use client";
import { createContext, useCallback, useContext, useSyncExternalStore } from "react";
import type { GuardState } from "./guard-text";

// One question to /api/guard/state for the whole page, about every three seconds while anything on the page listens
// (the stop button, the red bar, the API tag, the profile switch). `refreshGuard()` asks at once after a click.

let state: GuardState | null = null;
let failed = false;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let inFlight: Promise<void> | null = null;

function emit() { for (const l of listeners) l(); }

/** Ask now. A question already on its way may have been answered before the change the caller just made (the three-second
 *  one, sent a moment before a click): then one more is asked after it, so what the caller waits for is never older than its call. */
export function refreshGuard(): Promise<void> {
  if (inFlight) return inFlight.then(ask);
  return ask();
}
function ask(): Promise<void> {
  inFlight ??= (async () => {
    try {
      const r = await fetch("/api/guard/state", { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      state = (await r.json()) as GuardState;
      failed = false;
    } catch { failed = true; }
    inFlight = null;
    emit();
  })();
  return inFlight;
}

function subscribe(l: () => void) {
  listeners.add(l);
  if (!timer) {
    void refreshGuard();
    timer = setInterval(() => { if (document.visibilityState !== "hidden") void refreshGuard(); }, 3000);
  }
  return () => {
    listeners.delete(l);
    if (!listeners.size && timer) { clearInterval(timer); timer = null; }
  };
}

/** What the server read when it drew the page (app/layout.tsx, GuardSeed): the state until the first answer of the page's own
 *  question is there. Without it the first frame has no red bar although all AI is stopped, and it comes about 200 ms later. */
export const GuardSeedContext = createContext<GuardState | null>(null);

/** The guard's state: what the page was drawn with before the first answer, then the newest answer (null when there is neither). */
export function useGuardState(): GuardState | null {
  const seed = useContext(GuardSeedContext);
  const server = useCallback(() => seed, [seed]);
  const client = useCallback(() => state ?? seed, [seed]);
  return useSyncExternalStore(subscribe, client, server);
}
/** True when the last question got no answer (the app not reachable). */
export const guardUnreachable = () => failed;
