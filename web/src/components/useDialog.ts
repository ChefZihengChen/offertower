"use client";
import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** What every dialog of the app does. Focus goes into it (to [data-autofocus]) and stays there (Tab wraps, a click on the dimmed
 *  page does not take it out), the page behind does not scroll, and focus returns to where it was afterwards. Listened to on the
 *  whole document, so a Tab or an Esc pressed while focus is somewhere else still lands here. onEscape does nothing: it stays open. */
export function useDialog(box: RefObject<HTMLElement | null>, onEscape: () => void) {
  const escRef = useRef(onEscape);
  useEffect(() => { escRef.current = onEscape; });
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusIn = () => box.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    focusIn();
    function onKey(e: KeyboardEvent) {
      const el = box.current;
      if (!el) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        escRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const at = document.activeElement;
      if (!items.length) return e.preventDefault();
      const first = items[0], last = items[items.length - 1];
      if (!el.contains(at)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
      else if (e.shiftKey && at === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
    }
    function onFocus(e: FocusEvent) {
      if (box.current && e.target instanceof Node && !box.current.contains(e.target)) focusIn();
    }
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("focusin", onFocus);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("focusin", onFocus);
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, [box]);
}
