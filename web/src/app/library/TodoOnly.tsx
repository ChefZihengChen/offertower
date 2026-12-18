"use client";
import { focusRing } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";
import { libraryQs, type LibraryQuery } from "@/lib/library-core";
import { useLibraryNav } from "./LibraryNav";

/** "Only jobs I haven't handled": one of the library's filters (address `todo=1`). Leaves out the jobs the user saved, tailored,
 *  applied to or marked "not for me". A change goes back to the first page with a new list (libraryQs). */
export function TodoOnly({ locale, query }: { locale: Locale; query: LibraryQuery }) {
  const t = tFor(locale);
  const { go } = useLibraryNav();
  return (
    <label className="flex min-h-10 items-center gap-2 text-sm text-slate-600 sm:min-h-8" data-todo-only>
      <input type="checkbox" checked={query.filters.todo} className={`size-4 rounded border-slate-300 ${focusRing}`}
        onChange={(e) => {
          const qs = libraryQs(query, { filters: { todo: e.target.checked } });
          go(qs ? `/library?${qs}` : "/library");
        }} />
      {t("只看还没处理的", "Only jobs I haven't handled")}
    </label>
  );
}
