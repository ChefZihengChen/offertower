"use client";
import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import { focusRing } from "./ui";

// One note at the bottom of the window (what was just done, with "Undo"), and one line that only a screen reader hears
// (where a job stands now). Both are drawn once, in the root layout, so a note outlives a move to another page.

export type ToastAction = { text: string } & ({ href: string } | { run: () => void });
type Note = { text: string; bad?: boolean; actions?: ToastAction[] };

let note: Note | null = null;
let heard = "";
let waiting: string[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((f) => f());
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

/** Show a note at the bottom; the next one takes its place. Null takes it away. */
export function toast(x: Note | null) { note = x; changed(); }

/** Say it to a screen reader. Several at almost the same moment are said as one. */
export function announce(text: string) {
  waiting.push(text);
  clearTimeout(timer);
  timer = setTimeout(() => { heard = waiting.join("; "); waiting = []; changed(); }, 150);
}

export function Toaster({ locale }: { locale: Locale }) {
  const t = tFor(locale);
  const x = useSyncExternalStore(subscribe, () => note, () => null);
  const said = useSyncExternalStore(subscribe, () => heard, () => "");
  const [held, setHeld] = useState(false);   // the pointer or the keyboard is on it: it waits
  useEffect(() => {
    if (!x || held) return;
    const h = window.setTimeout(() => { if (note === x) toast(null); }, x.actions?.length ? 12000 : 7000);
    return () => window.clearTimeout(h);
  }, [x, held]);
  const close = () => { toast(null); setHeld(false); };
  const act = `inline-flex min-h-10 items-center whitespace-nowrap rounded-sm text-white underline underline-offset-2 hover:text-slate-300 sm:min-h-0 ${focusRing}`;
  return (
    <>
      <p aria-live="polite" data-said className="sr-only">{said}</p>
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-30 flex justify-center px-4 print:hidden">
        {x && (
          <div data-toast onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)} onFocus={() => setHeld(true)}
            onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setHeld(false); }}
            className="pointer-events-auto flex max-w-xl flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-slate-900 px-4 py-2.5 text-sm text-white shadow-lg">
            <span className="min-w-0 flex-1 basis-40 break-words">{x.bad && <span aria-hidden>! </span>}{x.text}</span>
            {x.actions?.map((a) => "href" in a
              ? <Link key={a.text} href={a.href} onClick={close} className={act}>{a.text}</Link>
              : <button key={a.text} type="button" onClick={() => { close(); a.run(); }} className={act}>{a.text}</button>)}
            <button type="button" onClick={close} aria-label={t("关掉这条提示", "Close this note")}
              className={`-mr-2 inline-flex h-10 w-10 items-center justify-center rounded-md text-lg leading-none text-slate-300 hover:text-white sm:h-7 sm:w-7 ${focusRing}`}>×</button>
          </div>
        )}
      </div>
    </>
  );
}
