"use client";
import { useLayoutEffect } from "react";

// The parts of "我的档案" that moved to "设置" (DEC-017) keep their old addresses working: /profile#apply-auth and the
// others land on the same part of /settings. The part after "#" never reaches the server, so this is done here, as the
// page opens. #goal (the daily goal, gone) only opens the profile with nothing unfolded.
export const MOVED = ["apply-auth", "apply-style", "form-answers", "ai", "billing", "email-alerts", "data", "big-companies", "language", "notice"] as const;

export function MovedHash() {
  useLayoutEffect(() => {
    const go = () => {
      const h = location.hash.slice(1);
      if ((MOVED as readonly string[]).includes(h)) location.replace(`/settings#${h}`);
      else if (h === "goal") history.replaceState(null, "", location.pathname + location.search);
    };
    go();
    window.addEventListener("hashchange", go);
    return () => window.removeEventListener("hashchange", go);
  }, []);
  return null;
}
