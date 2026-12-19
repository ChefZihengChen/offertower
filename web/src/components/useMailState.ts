"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { send, type Reply } from "@/lib/labels";
import { MAIL_CHANGED, openMail } from "./MailFailDialog";
import type { MailState } from "./mail-text";

// The email sync state, shared by the line on Applications (MailAuto) and the settings block (app/settings/MailSync): read once
// when the page opens, asked again every few seconds only while a sync is going, and again whenever either place changes it
// (MAIL_CHANGED). The two places never talk to each other directly.

const POLL_MS = 3000;

/** initial: the state the server drew the page with (null: none, read it now). onChange: called with the state before and after. */
export function useMailState(initial: MailState | null, onChange?: (before: MailState | null, after: MailState) => void) {
  const [s, setS] = useState<MailState | null>(initial);
  const [nowMs, setNow] = useState(() => Date.now());
  const was = useRef<MailState | null>(initial);
  const changed = useRef(onChange);
  useEffect(() => { changed.current = onChange; });

  const take = useCallback((n: MailState | null) => {
    if (!n) return;
    const before = was.current;
    was.current = n;
    setS(n);
    setNow(Date.now());
    changed.current?.(before, n);
  }, []);
  // Several reads can be on their way at once (a pick below tells this place, and the list's new count asks again too): only the
  // newest one is taken, so an answer read before the pick can never land last and bring back "1 封要你选一下". Never from the
  // browser's cache.
  const asked = useRef(0);
  const reload = useCallback(async () => {
    const n = ++asked.current;
    try {
      const r = await fetch("/api/mail", { cache: "no-store" });
      if (!r.ok) return;
      const st = (await r.json()) as MailState;
      if (n === asked.current) take(st);
    } catch { /* offline for a moment: the next tick asks again */ }
  }, [take]);

  // the page was opened: once per load of the site (shared with the pop-up); a page reached later reads the state afresh. The
  // answer of the opening is taken only when no read was asked for since.
  useEffect(() => {
    let live = true;
    const o = openMail(10 * 60 * 1000);
    o.p.then((st) => { if (live) { if (o.reused || !st) void reload(); else if (asked.current === 0) take(st); } });
    const again = () => { void reload(); };
    window.addEventListener(MAIL_CHANGED, again);
    return () => { live = false; window.removeEventListener(MAIL_CHANGED, again); };
  }, [reload, take]);

  // while a sync is going: ask every few seconds; it stops by itself when the sync ends or the page is left
  const going = !!s && (s.enabling || s.running);
  useEffect(() => {
    if (!going) return;
    const h = window.setInterval(() => { if (!document.hidden) void reload(); }, POLL_MS);
    return () => window.clearInterval(h);
  }, [going, reload]);

  return { s, nowMs, reload, take, was };
}

/** Tell the other place (and the pop-up) that the state changed. */
export const tellMail = () => window.dispatchEvent(new Event(MAIL_CHANGED));

/**
 * "Sync email" (Applications and the settings): one sync from the last one to now. Not connected yet: the tool picked is sent, and this is the
 * first sync (no daily check is set up). connected: only to send no tool once connected (the answer ignores it then).
 */
export function syncMail(connected: boolean, tool?: string | null): Promise<Reply<{ started: boolean }>> {
  return send<{ started: boolean }>("/api/mail/sync", !connected && tool ? { tool } : {});
}
/** The daily switch alone. Turning it on before email is connected does the first sync, then sets up the daily check;
 *  turning it off keeps the connection and manual sync. */
export function scheduleMail(on: boolean, tool?: string | null): Promise<Reply<Record<string, unknown>>> {
  return send("/api/mail/schedule", tool ? { on, tool } : { on });
}
/** Why a press was refused: the answer's reason, its code, or the reply's own code ("network"). */
export const codeOf = (r: Extract<Reply<unknown>, { ok: false }>): string =>
  typeof r.data?.reason === "string" ? r.data.reason : typeof r.data?.code === "string" ? r.data.code : r.code;
/** The 409's scope: which stop turned a sync away. */
export const scopeOf = (r: Extract<Reply<unknown>, { ok: false }>): "all" | "mail" | null =>
  r.data?.scope === "mail" || r.data?.scope === "all" ? r.data.scope : null;
