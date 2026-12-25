"use client";
import { useState } from "react";
import { useLocale } from "@/components/LocaleProvider";
import { exportLog } from "@/components/guard-client";
import { exportedText, exportNamesNote, exportNote } from "@/components/log-text";
import { toast } from "@/components/Toast";
import { btn, field } from "@/components/ui";
import { tFor } from "@/lib/i18n";

type Span = "1" | "7" | "30" | "3650" | "pick";
/** A day of this computer's calendar, `back` days before today. */
const day = (back = 0) => { const d = new Date(); d.setDate(d.getDate() - back); return d.toLocaleDateString("en-CA"); };

/** "Export": a period of the log (`days`: what the page shows now), or with `run` that one run. What is in the file is said before it
 *  is made; the browser saves it on this computer (api/guard/export). */
export function ExportLog({ days = 7, run }: { days?: number; run?: string }) {
  const t = tFor(useLocale());
  const first = String(days) as Span;
  const [span, setSpan] = useState<Span>(first);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [names, setNames] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");

  const reversed = span === "pick" && !!from && !!to && from > to;
  // "pick dates" with a date missing never becomes "everything"
  const ready = !!run || span !== "pick" || (!!from && !!to && !reversed);

  async function save(format: "csv" | "json") {
    if (busy || !ready) return;
    setBusy(true); setSaid("");
    const period = run ? { run } : span === "pick" ? { from, to } : span === "3650" ? {} : { from: day(Number(span) - 1), to: day() };
    const file = await exportLog({ format, names, ...period });
    setBusy(false);
    if (file === "empty") { setSaid(t("这段时间没有 AI 记录，所以没有生成文件。换个时间再试。", "There is no AI activity in this period, so no file was made. Try another period.")); return; }
    if (!file) { setSaid(t("没导出成，再点一次。", "The export did not work; press again.")); return; }
    const url = URL.createObjectURL(file.blob), a = document.createElement("a");
    a.href = url; a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    toast({ text: exportedText(t, file.entries, names) });
  }

  const date = (label: string, value: string, set: (v: string) => void, name: string) => (
    <label className="block text-slate-600">{label}<input type="date" name={name} value={value} onChange={(e) => { set(e.target.value); setSaid(""); }} className={`mt-1 block w-full ${field}`} /></label>
  );
  return (
    <details className="relative" data-export={run ? "run" : "period"}
      // nothing ticked or chosen last time is kept: the names box starts unticked at every opening
      onToggle={(e) => { if (e.currentTarget.open) { setNames(false); setSpan(first); setFrom(""); setTo(""); setSaid(""); } }}
      onKeyDown={(e) => { if (e.key === "Escape" && e.currentTarget.open) { e.currentTarget.open = false; e.currentTarget.querySelector("summary")?.focus(); e.stopPropagation(); } }}>
      <summary className={`${run ? `${btn.secondarySm} inline-flex` : `${btn.secondary} w-full sm:w-auto`} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>{run ? t("导出这一次", "Export this run") : t("导出", "Export")}</summary>
      <div className={`mt-2 rounded-md border border-slate-200 bg-white p-3 text-sm text-slate-700 ${run ? "max-w-sm" : "sm:absolute sm:right-0 sm:z-20 sm:w-80 sm:shadow-lg"}`}>
        {!run && <>
          <label className="block text-slate-600">{t("时间", "Time")}
            <select name="span" value={span} onChange={(e) => { setSpan(e.target.value as Span); setSaid(""); }} className={`mt-1 block w-full ${field}`}>
              <option value="1">{t("今天", "Today")}</option>
              <option value="7">{t("最近 7 天", "Last 7 days")}</option>
              <option value="30">{t("最近 30 天", "Last 30 days")}</option>
              <option value="3650">{t("全部", "All time")}</option>
              <option value="pick">{t("自己选日期", "Pick dates")}</option>
            </select>
          </label>
          {span === "pick" && <div className="mt-2 grid gap-2">{date(t("从（含当天）", "From (included)"), from, setFrom, "from")}{date(t("到（含当天）", "To (included)"), to, setTo, "to")}</div>}
          {reversed && <p role="alert" className="mt-2 text-rose-700">{t("开始日期不能晚于结束日期。", "The start date can't be after the end date.")}</p>}
        </>}
        <label className="mt-2 flex min-h-10 items-center gap-2 sm:min-h-0">
          <input type="checkbox" name="names" checked={names} onChange={(e) => setNames(e.target.checked)} />
          {t("带上公司名和岗位名", "Include company names and job titles")}
        </label>
        <p className="leading-6 text-slate-600" data-export-names-note>{exportNamesNote(t, names)}</p>
        <p className="mt-2 leading-6">{exportNote(t, !run)}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" data-export-as="csv" disabled={busy || !ready} onClick={() => void save("csv")} className={btn.secondarySm}>{t("存成 CSV（表格）", "Save as CSV (spreadsheet)")}</button>
          <button type="button" data-export-as="json" disabled={busy || !ready} onClick={() => void save("json")} className={btn.secondarySm}>{t("存成 JSON", "Save as JSON")}</button>
        </div>
        {said && <p role="alert" className="mt-2 text-rose-700">{said}</p>}
      </div>
    </details>
  );
}

/** A failed run's error, step and version in one press, for a report (no company, no job). */
export function CopyError({ text }: { text: string }) {
  const t = tFor(useLocale());
  const [said, setSaid] = useState<"" | "yes" | "no">("");
  async function copy() {
    try { await navigator.clipboard.writeText(text); setSaid("yes"); } catch { setSaid("no"); }
    setTimeout(() => setSaid(""), 3000);
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <button type="button" data-copy-error onClick={() => void copy()} className={btn.secondarySm}>{t("复制报错信息", "Copy error details")}</button>
      <span role="status" className="text-slate-600">{said === "yes" ? t("已复制", "Copied") : said === "no" ? t("没复制成，请选中后自己复制", "Not copied; select it and copy") : ""}</span>
    </span>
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
    // a block (not inline-flex): an inline box would sit on the small code's baseline, 2.5px under its label in the next column;
    // on a phone the 40px "复制" keeps its size to tap but not its room (-my-2.5), so the row is as tall as the others
    <span className="flex flex-wrap items-center gap-x-2">
      <code className="break-all text-xs">{id}</code>
      <button type="button" data-copy-run onClick={() => void copy()} aria-label={t(`复制运行编号 ${id}`, `Copy run id ${id}`)} className={`-my-2.5 min-h-10 text-sm sm:my-0 sm:min-h-0 ${btn.text}`}>{t("复制", "Copy")}</button>
      <span role="status" className="text-slate-600">{said === "yes" ? t("已复制", "Copied") : said === "no" ? t("没复制成，请选中后自己复制", "Not copied; select it and copy") : ""}</span>
    </span>
  );
}
