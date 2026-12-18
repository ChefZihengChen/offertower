"use client";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { btn } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";
import { send } from "@/lib/labels";
import { dialogTitle, failText, offAlreadyText, retryToast, scheduleOf, toolName, type MailState } from "./mail-text";

// The daily background email check did not run (only while it is switched on) (docs/specs/每天自动看邮件_设计.md section 4): on the first page the user opens that day,
// once, one reason and what to do, with "Try again". Not while the first-use notice is still open (skip): it waits for the next
// page. The reason also stays on the line at the top of Applications.

/** The page was opened: POST /api/mail/open once per load of the site (it takes in what the runs left, notes that the user is
 *  here, and catches up a missed run). Every caller shares the one answer; maxAgeMs: ask again when the last one is older. */
let opened: { at: number; p: Promise<MailState | null> } | null = null;
export function openMail(maxAgeMs = Infinity): { p: Promise<MailState | null>; reused: boolean } {
  if (opened && Date.now() - opened.at <= maxAgeMs) return { p: opened.p, reused: true };
  const p = fetch("/api/mail/open", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
    .then((r) => (r.ok ? (r.json() as Promise<MailState>) : null)).catch(() => null);
  opened = { at: Date.now(), p };
  return { p, reused: false };
}
/** Something here started or stopped a run: the Applications area reads the state again. */
export const MAIL_CHANGED = "oj-mail-changed";

/** Back to where the focus was; when the pop-up came up as the page opened (nothing had focus), to the page's title. */
function focusBack(from: Element | null) {
  const el = from as HTMLElement | null;
  if (el && el !== document.body && el.isConnected && typeof el.focus === "function") { el.focus(); return; }
  const to = document.querySelector<HTMLElement>("main h1") ?? document.querySelector<HTMLElement>("main");
  if (!to) return;
  if (!to.hasAttribute("tabindex")) to.setAttribute("tabindex", "-1");
  to.focus({ preventScroll: true });
}

export function MailFailDialog({ locale, skip }: { locale: Locale; skip: boolean }) {
  const t = tFor(locale);
  const [s, setS] = useState<MailState | null>(null);
  const [shownAt, setShownAt] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const title = useId();
  const first = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const back = useRef<Element | null>(null);
  const path = usePathname() ?? "";
  // The first-use notice was open on this page: the pop-up waits for the next page the user opens (held = the page it waits on).
  const held = useRef<string | null>(skip ? path : null);
  const shown = useRef(false);   // once per load of the site

  useEffect(() => {
    // the page was opened: always told (it notes the user is here), even while the pop-up waits
    const opening = openMail().p;
    if (skip) { held.current = path; return; }
    let fresh = false;
    if (held.current !== null) {
      if (held.current === path) return;   // the notice was just closed on this same page: not now
      held.current = null;
      fresh = true;
    }
    if (shown.current) return;
    let live = true;
    const got: Promise<MailState | null> = fresh
      ? fetch("/api/mail").then((r) => (r.ok ? (r.json() as Promise<MailState>) : null)).catch(() => null)
      : opening;
    got.then((st) => {
      // only about the daily background check: a sync pressed by hand says its result next to its button
      if (!live || shown.current || !st?.showFailDialog || !st.lastRun || !scheduleOf(st)) return;
      shown.current = true;
      back.current = document.activeElement;
      setShownAt(Date.now());
      setS(st);
      // shown: not again today, nor for this run, whatever happens next
      void send("/api/mail/dialog", {});
    });
    return () => { live = false; };
  }, [skip, path]);
  const open = !!s;
  useEffect(() => {
    if (!open) return;
    first.current?.focus();
    // Esc is "OK"; Tab stays inside the pop-up; the page behind does not scroll while it is open
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setS(null); focusBack(back.current); return; }
      if (e.key !== "Tab" || !panel.current) return;
      const list = [...panel.current.querySelectorAll<HTMLElement>("button:not([disabled])")];
      if (!list.length) return;
      const i = list.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (i <= 0 ? list.length - 1 : i - 1) : (i === -1 || i === list.length - 1 ? 0 : i + 1);
      e.preventDefault();
      list[next].focus();
    };
    document.addEventListener("keydown", key);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", key); document.body.style.overflow = overflow; };
  }, [open]);
  useEffect(() => {
    if (!toast) return;
    const h = window.setTimeout(() => setToast(null), 8000);
    return () => window.clearTimeout(h);
  }, [toast]);

  function close() {
    setS(null);
    focusBack(back.current);
  }
  async function retry() {
    setBusy(true);
    // one sync, the same as "Sync email"
    const r = await send("/api/mail/sync", {});
    setBusy(false);
    close();
    setToast(r.ok ? retryToast(t) : r.data?.reason === "off" ? offAlreadyText(t) : t("没开始，网络不通或出了点问题。去「投递跟进」点一次「同步邮件」。",
      "It didn't start: no connection or something went wrong. Press Sync email on Applications."));
    window.dispatchEvent(new Event(MAIL_CHANGED));
  }

  const r = s?.lastRun;
  return (
    <>
      {s && r && (
        <div className="fixed inset-0 z-50 grid items-end bg-slate-900/50 p-4 sm:items-center sm:justify-items-center print:hidden" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
          <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={title} data-mail-fail-dialog className="relative w-full max-w-md justify-self-center rounded-xl bg-white p-5 shadow-xl">
            <button type="button" onClick={close} aria-label={t("关闭", "Close")}
              className="absolute right-2 top-2 inline-flex h-10 w-10 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600">×</button>
            <h2 id={title} className="pr-8 text-base font-semibold text-slate-900">{dialogTitle(t, r.startedAt, shownAt)}</h2>
            <p className="mt-2 text-sm leading-6 text-slate-700">{failText(t, r.reason, toolName(s.tools, r.tool || s.tool), s.time)}</p>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button ref={first} type="button" onClick={close} className={btn.secondary}>{t("知道了", "OK")}</button>
              <button type="button" onClick={retry} disabled={busy} aria-busy={busy} className={btn.primary}>{busy ? t("正在开始…", "Starting…") : t("再试一次", "Try again")}</button>
            </div>
          </div>
        </div>
      )}
      {toast && (
        <div role="status" className="fixed inset-x-0 bottom-4 z-30 flex justify-center px-4 print:hidden">
          <div className="rounded-md bg-slate-900 px-4 py-2 text-sm text-white shadow-lg">{toast}</div>
        </div>
      )}
    </>
  );
}
