"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

// The bottom note (设计规范 4.10): one at a time, 12 seconds with an action ("Undo", "Resume all"), 8 without, or `ms`.
// Put on <body>: a note from inside the header (the red bar) would otherwise be held by the header's blur.
// An action may take time (it asks the server): while it runs, its button says `busyLabel`, can't be pressed again and
// the note does not go away; the action then shows the answer as a new note (showToast). A note that does not replace
// itself closes when its action is done. `alert` notes are read out at once by a screen reader (results, failures).
export type ToastMsg = {
  text: string; key: number; ms?: number; alert?: boolean;
  action?: { label: string; busyLabel?: string; run: () => void | Promise<void> };
};

let n = 0;
/** A new key for each note, so that the same words twice still restart the timer. */
export const toastKey = () => ++n;

export function Toast({ msg, onDone }: { msg: ToastMsg | null; onDone: () => void }) {
  const [busy, setBusy] = useState<number | null>(null);
  const latest = useRef<number | null>(null);
  useEffect(() => { latest.current = msg?.key ?? null; }, [msg]);
  const running = !!msg && busy === msg.key;
  useEffect(() => {
    if (!msg || running) return;
    const id = setTimeout(onDone, msg.ms ?? (msg.action ? 12_000 : 8_000));
    return () => clearTimeout(id);
  }, [msg, onDone, running]);
  if (!msg) return null;

  async function press(m: ToastMsg) {
    if (!m.action || busy === m.key) return;
    setBusy(m.key);
    try { await m.action.run(); }
    finally {
      setBusy(null);
      if (latest.current === m.key) onDone();      // the action showed nothing new: close this note
    }
  }
  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 bottom-12 z-40 flex justify-center px-4 md:bottom-4" role={msg.alert ? "alert" : "status"} data-guard-toast>
      <div className="pointer-events-auto flex max-w-xl flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-slate-900 px-4 py-2 text-sm text-white shadow-lg">
        <span className="min-w-0 break-words">{msg.text}</span>
        {msg.action && (
          <button type="button" onClick={() => press(msg)} disabled={running} aria-busy={running || undefined}
            className="inline-flex min-h-10 items-center rounded-sm font-medium underline underline-offset-2 disabled:no-underline disabled:opacity-70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:min-h-0">
            {running ? msg.action.busyLabel ?? msg.action.label : msg.action.label}
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}

// A note that must outlive the button that asked for it (a line of the AI activity list re-renders after a
// take-back and its button goes): showToast() from anywhere, one <ToastHost /> on the page shows it.
let current: ToastMsg | null = null;
const subs = new Set<() => void>();
export function showToast(m: Omit<ToastMsg, "key">) { current = { ...m, key: toastKey() }; for (const s of subs) s(); }
const hide = () => { current = null; for (const s of subs) s(); };
const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

export function ToastHost() {
  const msg = useSyncExternalStore(sub, () => current, () => null);
  return <Toast msg={msg} onDone={hide} />;
}
