"use client";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { focusRing } from "./ui";

/** title: what the small number means; shown on hover and read out to a screen reader.
 *  also: other address beginnings that belong to this item (a job's own page, /jobs/…, is part of Search). */
export type NavItem = { href: string; label: string; n?: number; title?: string; also?: string[] };

// The site's navigation (设计规范 2.3): in the header's row from 1024px; below that a second row whose links wrap instead
// of scrolling sideways. From 768 to 1023px it was one row too, until "停下所有 AI" took its room in the header
// (docs/specs/AI底线_设计.md 1.2, 9-1). The page you are on is marked for the eye (bold, a blue bar) and for a screen
// reader (aria-current).
function useHere() {
  const path = usePathname() ?? "";
  return (item: NavItem) => [item.href, ...(item.also ?? [])].some((h) => path === h || path.startsWith(`${h}/`));
}
/** The link was pressed and its page is still on the way (a slow answer, or the dev server compiling the page the first time): a
 *  thin moving bar under it, so the press is seen at once and nobody presses again. Always drawn, shown only after 120 ms, so a
 *  quick page does not flicker and nothing moves. */
function Pending({ narrow = false }: { narrow?: boolean }) {
  const { pending } = useLinkStatus();
  return (
    <span aria-hidden data-nav-pending={pending ? "" : undefined}
      className={`pointer-events-none absolute inset-x-1.5 h-0.5 overflow-hidden rounded-full transition-opacity motion-reduce:transition-none ${narrow ? "bottom-1" : "-bottom-0.5"} ${pending ? "opacity-100 delay-[120ms]" : "opacity-0 delay-0"}`}>
      <span className="block h-full w-1/2 animate-[oj-nav-pending_0.9s_ease-in-out_infinite] rounded-full bg-blue-600 motion-reduce:w-full motion-reduce:animate-none" />
    </span>
  );
}
function Count({ item }: { item: NavItem }) {
  if (!item.n) return null;
  return (
    <>
      <span data-nav-count title={item.title} aria-hidden className="ml-1 rounded-full bg-amber-700 px-1.5 text-xs font-medium text-white">{item.n}</span>
      {item.title && <span className="sr-only">{` ${item.title}`}</span>}
    </>
  );
}

export function NavLinks({ items, label }: { items: NavItem[]; label: string }) {
  const here = useHere();
  return (
    <nav aria-label={label} className="hidden items-center gap-0.5 text-sm lg:flex xl:gap-1">
      {items.map((n) => {
        const on = here(n);
        return (
          <Link key={n.href} href={n.href} aria-current={on ? "page" : undefined}
            className={`relative inline-flex items-center whitespace-nowrap rounded-t-md border-b-2 px-1.5 py-1.5 transition-colors duration-150 motion-reduce:transition-none xl:px-2 ${focusRing} ${on ? "border-blue-700 font-semibold text-slate-900" : "border-transparent text-slate-600 hover:border-slate-300 hover:bg-slate-100/70 hover:text-slate-900"}`}>
            {n.label}<Count item={n} /><Pending />
          </Link>
        );
      })}
    </nav>
  );
}

export function NavLinksNarrow({ items, label }: { items: NavItem[]; label: string }) {
  const here = useHere();
  return (
    <nav aria-label={label} className="flex flex-wrap gap-x-1 border-t border-slate-100 px-2 py-1 text-sm lg:hidden">
      {items.map((n) => {
        const on = here(n);
        return (
          <Link key={n.href} href={n.href} aria-current={on ? "page" : undefined}
            className={`relative inline-flex min-h-10 items-center rounded-md px-2.5 ${focusRing} ${on ? "bg-slate-100 font-semibold text-slate-900 underline decoration-blue-700 decoration-2 underline-offset-4" : "text-slate-700 hover:bg-slate-50"}`}>
            {n.label}<Count item={n} /><Pending narrow />
          </Link>
        );
      })}
    </nav>
  );
}
