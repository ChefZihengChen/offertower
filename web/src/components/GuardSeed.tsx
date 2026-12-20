"use client";
import type { ReactNode } from "react";
import type { GuardState } from "./guard-text";
import { GuardSeedContext } from "./useGuardState";

/** Hands the guard's state, as the server read it while drawing the page, to everything that listens (useGuardState). */
export function GuardSeed({ state, children }: { state: GuardState | null; children: ReactNode }) {
  return <GuardSeedContext.Provider value={state}>{children}</GuardSeedContext.Provider>;
}
