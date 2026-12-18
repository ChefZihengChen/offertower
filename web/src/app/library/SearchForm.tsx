"use client";
import { useEffect, useRef, type FormHTMLAttributes } from "react";

// The job library's search form (Filters.tsx sends it as a move within the page; without script it is a plain GET form). When the user comes back with the browser's back or
// forward button, the browser may show the old page as it was left (its page cache) or put the typed values back into the
// fields (form restoration), so the fields would show what was typed before leaving while the address and the list are the
// ones of the old search. Here the fields go back to what the address says (the defaults the server wrote) every time the
// page is shown again from history. Typing, the suggestions and "edited but not searched" are untouched: nothing runs
// while the user stays on the page.
export const PAGE_SHOWN_AGAIN = "oj-search-shown-again";

const fromHistory = () => {
  const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  return nav?.type === "back_forward";
};

export function SearchForm(props: FormHTMLAttributes<HTMLFormElement>) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const back = (e: PageTransitionEvent) => {
      if (!e.persisted && !fromHistory()) return;
      form.current?.reset();
      window.dispatchEvent(new Event(PAGE_SHOWN_AGAIN));
    };
    window.addEventListener("pageshow", back);
    // a page loaded again from history (not from the page cache) also fires pageshow, but the browser puts its saved
    // values back after the first paint on some engines: reset once more when the page has finished loading
    if (fromHistory()) { form.current?.reset(); window.dispatchEvent(new Event(PAGE_SHOWN_AGAIN)); }
    return () => window.removeEventListener("pageshow", back);
  }, []);
  return <form ref={form} autoComplete="off" {...props} />;
}
