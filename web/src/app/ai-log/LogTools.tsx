"use client";
import { useState } from "react";
import { useLocale } from "@/components/LocaleProvider";
import { exportLog } from "@/components/guard-client";
import { exportNote } from "@/components/log-text";
import { toast } from "@/components/Toast";
import { btn } from "@/components/ui";
import { tFor } from "@/lib/i18n";

/** "Export": what is in the file is said before it is made; the browser saves it on this computer (api/guard/export). */
export function ExportLog() {
  const t = tFor(useLocale());
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function save(format: "csv" | "json") {
    if (busy) return;
    setBusy(true); setFailed(false);
    const file = await exportLog(format);
    setBusy(false);
    if (!file) { setFailed(true); return; }
    const url = URL.createObjectURL(file.blob), a = document.createElement("a");
    a.href = url; a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    toast({ text: t("已导出，导出这件事也记了一条。", "Exported. The export is an entry of its own.") });
  }

  return (
    <details className="relative" data-export>
      <summary className={`${btn.secondary} w-full cursor-pointer list-none sm:w-auto [&::-webkit-details-marker]:hidden`}>{t("导出", "Export")}</summary>
      <div className="mt-2 rounded-md border border-slate-200 bg-white p-3 text-sm text-slate-700 sm:absolute sm:right-0 sm:z-20 sm:w-80 sm:shadow-lg">
        <p className="leading-6">{exportNote(t)}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" data-export-as="csv" disabled={busy} onClick={() => void save("csv")} className={btn.secondarySm}>{t("存成 CSV（表格）", "Save as CSV (spreadsheet)")}</button>
          <button type="button" data-export-as="json" disabled={busy} onClick={() => void save("json")} className={btn.secondarySm}>{t("存成 JSON", "Save as JSON")}</button>
        </div>
        {failed && <p role="alert" className="mt-2 text-rose-700">{t("没导出成，再点一次。", "The export did not work; press again.")}</p>}
      </div>
    </details>
  );
}

/** A run's id with a button that copies it, for looking it up again or for a report. */
export function CopyRun({ id }: { id: string }) {
  const t = tFor(useLocale());
  const [said, setSaid] = useState<"" | "yes" | "no">("");
  async function copy() {
    try { await navigator.clipboard.writeText(id); setSaid("yes"); } catch { setSaid("no"); }
    setTimeout(() => setSaid(""), 3000);
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <code className="break-all text-xs">{id}</code>
      <button type="button" data-copy-run onClick={() => void copy()} aria-label={t(`复制运行编号 ${id}`, `Copy run id ${id}`)} className={`min-h-10 text-sm sm:min-h-0 ${btn.text}`}>{t("复制", "Copy")}</button>
      <span role="status" className="text-slate-600">{said === "yes" ? t("已复制", "Copied") : said === "no" ? t("没复制成，请选中后自己复制", "Not copied; select it and copy") : ""}</span>
    </span>
  );
}
