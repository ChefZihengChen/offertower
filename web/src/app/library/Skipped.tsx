"use client";
import { useState } from "react";
import { companyWord, realCompany } from "@/components/company";
import { toast } from "@/components/Toast";
import { btn, empty, tag } from "@/components/ui";
import { press } from "@/components/useStages";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText, SKIP_REASONS } from "@/lib/labels";
import type { LibraryQuery } from "@/lib/library-core";
import { useLibraryNav, Waiting } from "./LibraryNav";
import { Pager } from "./Pager";

export type SkippedRow = { key: string; company: string; title: string; reasons: string[] };

// "看不合适的" (设计 2.10): every job the user said "not a fit" to, the latest first, with the reasons they picked. "放回岗位库"
// puts one back where it was in the library (and its reasons stop counting); the note at the bottom can take that back.
export function Skipped({ locale, rows: rows0, query, pages, back }: { locale: Locale; rows: SkippedRow[]; query: LibraryQuery; pages: number; back: string }) {
  const t = tFor(locale);
  const { go } = useLibraryNav();
  const [rows, setRows] = useState(rows0);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<{ key: string; text: string } | null>(null);
  const name = (r: SkippedRow) => realCompany(r.company) || r.title;

  async function putBack(r: SkippedRow) {
    if (busy) return;
    setBusy(r.key);
    setErr(null);
    const res = await press({ jobKey: r.key }, "unskip", { view: "library_skipped" });
    setBusy(null);
    if (!res.ok) { setErr({ key: r.key, text: `${t("没能放回去。", "It was not put back.")} ${errorText(locale, res.code)}` }); return; }
    const at = rows.indexOf(r);
    setRows((x) => x.filter((y) => y !== r));
    toast({
      text: t(`「${name(r)}」放回岗位库了。`, `${name(r)} is back in the library.`),
      actions: [{ text: t("撤销", "Undo"), run: async () => {
        const again = await press({ jobKey: r.key }, "skip", { reasons: r.reasons, view: "library_skipped" });
        if (again.ok) setRows((x) => (x.includes(r) ? x : [...x.slice(0, at), r, ...x.slice(at)]));
        else toast({ bad: true, text: `${t("没能撤销。", "The undo did not go through.")} ${errorText(locale, again.code)}` });
      } }],
    });
  }

  return (
    <section className="mt-4" aria-labelledby="skipped-title">
      <a href={back} onClick={(e) => { e.preventDefault(); go(back); }} className={`inline-flex min-h-10 items-center text-sm sm:min-h-0 ${btn.text}`}>{t("← 回到岗位库", "← Back to the job library")}</a>
      <p className="mt-2 max-w-3xl text-sm text-slate-600">{t("点过「不合适」的都在这里。放回去后它回到岗位库原来的位置；你选的理由会继续影响以后的排序，放回时一起清掉。",
        "Everything you marked not a fit. Putting one back returns it to its place in the library; the reasons you picked keep shaping the order until you put it back.")}</p>
      {rows.length === 0 ? (
        <div className={`mt-4 ${empty.frame}`} data-skipped-empty>
          <p className={empty.title}>{t("没有标成不合适的岗位", "Nothing is marked not a fit")}</p>
        </div>
      ) : (
        <Waiting>
          <ul className="mt-4 divide-y divide-slate-200 rounded-lg border border-slate-200" data-skipped-list>
            {rows.map((r) => (
              <li key={r.key} data-skipped-row={r.key} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:gap-4">
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-slate-900"><span className="font-medium">{companyWord(t, realCompany(r.company))}</span> · {r.title}</p>
                  <p className="mt-1 flex flex-wrap gap-1.5">
                    {r.reasons.length ? r.reasons.map((k) => <span key={k} className={tag.neutral}>{SKIP_REASONS[k]?.[locale] ?? k}</span>)
                      : <span className="text-xs text-slate-500">{t("没选理由", "No reason given")}</span>}
                  </p>
                  {err?.key === r.key && <p role="alert" className="mt-1 text-sm text-rose-700">{err.text}</p>}
                </div>
                {/* sm:-mt-1.5: the 32px button centred on the 20px line of the company and title, not on the two lines */}
                <button type="button" onClick={() => void putBack(r)} disabled={!!busy} aria-busy={busy === r.key}
                  aria-label={t(`放回岗位库：${name(r)}`, `Put it back: ${name(r)}`)} className={`${btn.secondarySm} self-start sm:-mt-1.5`}>{t("放回岗位库", "Put it back")}</button>
              </li>
            ))}
          </ul>
          <Pager locale={locale} query={query} pages={pages} />
        </Waiting>
      )}
    </section>
  );
}
