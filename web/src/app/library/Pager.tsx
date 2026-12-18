"use client";
import { focusRing } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";
import { libraryQs, type LibraryQuery } from "@/lib/library-core";
import { useLibraryNav } from "./LibraryNav";

/** Which page numbers to show: the first, the last, this one and one either side; null is "…". Pages are 0-based. */
export function pageList(page: number, pages: number): (number | null)[] {
  const keep = new Set([0, pages - 1, page - 1, page, page + 1].filter((p) => p >= 0 && p < pages));
  const out: (number | null)[] = [];
  [...keep].sort((a, b) => a - b).forEach((p, i, all) => { if (i && p - all[i - 1] > 1) out.push(null); out.push(p); });
  return out;
}

// The pages of the job library (设计 2.11): ‹ previous, the numbers, next ›. The page shown is dark and aria-current. A move to
// another page keeps the same order (the address carries the snapshot) and puts the keyboard on the list head.
export function Pager({ locale, query, pages }: { locale: Locale; query: LibraryQuery; pages: number }) {
  const t = tFor(locale);
  const { go } = useLibraryNav();
  if (pages <= 1) return null;
  const page = query.page;
  const href = (p: number) => `/library?${libraryQs(query, { page: p })}`;
  const cell = `inline-flex min-h-10 min-w-10 items-center justify-center rounded-md border px-3 text-sm sm:min-h-9 sm:min-w-9 ${focusRing}`;
  const to = (p: number) => ({ href: href(p), onClick: (e: React.MouseEvent) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go(href(p), { head: true }); } });
  const off = `${cell} border-slate-200 text-slate-400`;
  return (
    <nav aria-label={t("翻页", "Pages")} className="mt-6 flex flex-wrap items-center justify-center gap-1.5" data-pager>
      {page > 0 ? <a {...to(page - 1)} className={`${cell} border-slate-300 text-slate-800 hover:bg-slate-50`}>{t("‹ 上一页", "‹ Previous")}</a>
        : <span aria-disabled="true" className={off}>{t("‹ 上一页", "‹ Previous")}</span>}
      {pageList(page, pages).map((p, i) => p === null
        ? <span key={`gap${i}`} aria-hidden className="px-1 text-slate-500">…</span>
        : p === page
          ? <span key={p} aria-current="page" aria-label={t(`第 ${p + 1} 页`, `Page ${p + 1}`)} className={`${cell} border-slate-800 bg-slate-800 font-semibold text-white`}>{p + 1}</span>
          : <a key={p} {...to(p)} aria-label={t(`第 ${p + 1} 页`, `Page ${p + 1}`)} className={`${cell} border-slate-300 text-slate-800 hover:bg-slate-50`}>{p + 1}</a>)}
      {page < pages - 1 ? <a {...to(page + 1)} className={`${cell} border-slate-300 text-slate-800 hover:bg-slate-50`}>{t("下一页 ›", "Next ›")}</a>
        : <span aria-disabled="true" className={off}>{t("下一页 ›", "Next ›")}</span>}
    </nav>
  );
}
