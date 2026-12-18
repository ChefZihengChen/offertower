"use client";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { btn, focusRing } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";
import { openCookie, openIn } from "./open-sections";

// The folding sections of "我的档案" and "设置", each with a title that opens and closes it. They are plain <details>: the
// keyboard, screen readers and the browser's own "find in page" work as they do everywhere, and a closed section keeps
// what was typed in it. Each page names its own cookie (open-sections.ts), so the two pages remember their own sections.
//
// After the first drawing the page never sets `open` again (useState below): a section that was open because something was
// missing must not snap shut the moment it is saved. Everything that opens or closes one does it on the element itself.
// Only the user's own clicks on titles and "expand all / collapse all" are remembered.

const SECTION = "details[data-section]";
const all = () => [...document.querySelectorAll<HTMLDetailsElement>(SECTION)];
const Cookie = createContext("");

function remember(cookie: string, id: string, open: boolean) {
  const rest = openIn(cookie, document.cookie).filter((x) => x !== id);
  document.cookie = openCookie(cookie, open ? [...rest, id] : rest);
}

/** Open the section an address like /profile#facts means, bring it into view and put the keyboard on its title. An address may
 *  also mean one question inside a section (/profile#f1-work): then it is the question that is shown, with the keyboard on its
 *  first answer. An empty mark inside a section (an old name) stands for the section itself. */
function show(id: string) {
  const at = id ? document.getElementById(id) : null;
  // an address that means a whole group (/settings#group-applying): every section of the group opens, and the group's title is
  // brought into view
  if (at?.hasAttribute("data-section-group")) {
    for (const x of at.querySelectorAll<HTMLDetailsElement>(SECTION)) x.open = true;
    at.scrollIntoView({ block: "start" });
    return;
  }
  const d = at?.closest<HTMLDetailsElement>(SECTION);
  if (!at || !d) return;
  d.open = true;
  if (at !== d && at.childElementCount) {
    at.scrollIntoView({ block: "start" });
    at.querySelector<HTMLElement>("button, input, select, textarea, a[href]")?.focus({ preventScroll: true });
    return;
  }
  d.scrollIntoView({ block: "start" });
  d.querySelector("summary")?.focus({ preventScroll: true });
}

/** cookie: where this page keeps its open sections (open-sections.ts). Children: Section, or SectionGroup holding them. */
export function Sections({ cookie, children }: { cookie: string; children: ReactNode }) {
  useEffect(() => {
    const here = () => show(location.hash.slice(1));
    here();
    // A link on this page to one of its sections. Pressed a second time the address does not change and the browser says
    // nothing about it, so the click itself is what counts.
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!a?.hash || a.target === "_blank" || a.origin !== location.origin || a.pathname !== location.pathname) return;
      window.setTimeout(() => show(a.hash.slice(1)), 0);
    };
    // Printing the profile prints the resume only (the rest is print:hidden), and a closed section would print as a blank page.
    let opened: HTMLDetailsElement | null = null;
    const before = () => {
      const d = document.getElementById("resume");
      if (d instanceof HTMLDetailsElement && d.matches(SECTION) && !d.open) { d.open = true; opened = d; }
    };
    const after = () => { if (opened) opened.open = false; opened = null; };
    document.addEventListener("click", onClick);
    window.addEventListener("hashchange", here);
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      document.removeEventListener("click", onClick);
      window.removeEventListener("hashchange", here);
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);
  return <Cookie.Provider value={cookie}><div className="print:divide-y-0 print:border-0">{children}</div></Cookie.Provider>;
}

/** A plain list of sections, one line each (the profile page). */
export function SectionList({ children }: { children: ReactNode }) {
  return <div className="divide-y divide-slate-200 border-y border-slate-200 print:divide-y-0 print:border-0">{children}</div>;
}

/** A small grey heading over a few sections (the settings page). It only groups them: it cannot be clicked. */
export function SectionGroup({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <section id={id} data-section-group={id ? "" : undefined} className="mt-6 scroll-mt-4 first:mt-0 md:scroll-mt-20" aria-label={title}>
      <h2 className="mb-1.5 text-[13px] font-semibold text-slate-600">{title}</h2>
      <SectionList>{children}</SectionList>
    </section>
  );
}

/** summary: what is in the section, in a few words, at the right of its title. missing: what still has to be filled in (shown
 *  instead, and the section starts open). prints: the one section that is printed. heading: the level of its title (h3 under a
 *  SectionGroup's heading). */
export function Section({ id, title, summary, missing = "", open, prints = false, heading = "h2", children }: {
  id: string; title: string; summary: ReactNode; missing?: string; open: boolean; prints?: boolean; heading?: "h2" | "h3"; children: ReactNode;
}) {
  const cookie = useContext(Cookie);
  const [first] = useState(open || !!missing);
  const el = useRef<HTMLDetailsElement>(null);
  const settled = useRef(false);
  useLayoutEffect(() => {
    const d = el.current;
    if (!d || settled.current) return;
    settled.current = true;
    if (d.open !== first) {
      // the browser itself opens a section when the address means a question inside it (/profile#f1-work): not the user's click
      const at = document.getElementById(location.hash.slice(1));
      if (d.open && at && at !== d && d.contains(at)) return;
      // opened or closed by hand before the page's script was ready: that stands, and is remembered
      return remember(cookie, id, d.open);
    }
    // the browser's Back shows the page as it was first drawn: the sections follow what was clicked since
    d.open = !!missing || openIn(cookie, document.cookie).includes(id);
  }, [cookie, id, first, missing]);
  const H = heading;
  // suppressHydrationWarning: `open` may have changed before the script was ready (above); it covers this element only
  return (
    <details ref={el} id={id} data-section open={first} suppressHydrationWarning className={`group/section scroll-mt-4 md:scroll-mt-20 ${prints ? "" : "print:hidden"}`}>
      <summary onClick={() => remember(cookie, id, !el.current?.open)}
        className={`flex min-h-12 cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-0.5 rounded-sm px-1 py-2.5 hover:bg-slate-50 sm:flex-nowrap [&::-webkit-details-marker]:hidden print:hidden ${focusRing}`}>
        <svg aria-hidden viewBox="0 0 12 12" className="h-3 w-3 shrink-0 text-slate-500 transition-transform group-open/section:rotate-90 motion-reduce:transition-none">
          <path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <H className="shrink-0 font-semibold">{title}</H>
        <span data-summary className={`w-full min-w-0 pl-5 text-sm sm:ml-auto sm:w-auto sm:truncate sm:pl-4 ${missing ? "font-medium text-amber-800" : "text-slate-600"}`}>
          {missing ? <><span aria-hidden>! </span>{missing}</> : summary}
        </span>
      </summary>
      <div className="px-1 pb-7 pt-2 sm:pl-6 print:p-0">{children}</div>
    </details>
  );
}

export function OpenAll({ locale, cookie }: { locale: Locale; cookie: string }) {
  const t = tFor(locale);
  const set = (open: boolean) => {
    const list = all();
    for (const d of list) d.open = open;
    document.cookie = openCookie(cookie, open ? list.map((d) => d.id) : []);
  };
  return (
    <span className="flex items-center gap-x-4 text-sm">
      <button type="button" onClick={() => set(true)} className={`min-h-10 sm:min-h-0 ${btn.text}`}>{t("全部展开", "Expand all")}</button>
      <button type="button" onClick={() => set(false)} className={`min-h-10 sm:min-h-0 ${btn.text}`}>{t("全部收起", "Collapse all")}</button>
    </span>
  );
}
