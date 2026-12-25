"use client";
import { useState } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import { useTyped } from "./still-right-store";

// One answer, copied with one click (PRD F14). Long answers can be edited before copying. line: what 【这句还对】 calls this answer
// (still-right-store.ts), which is about the answer as it was and not about other words in the box.
export function CopyField({ label, value: v0, note, locale, cardId, field, multiline, line }: {
  label: string; value: string; note?: string; locale: Locale; cardId: number; field: string; multiline?: boolean; line?: string;
}) {
  const t = tFor(locale);
  const [value, setValue] = useState(v0);
  useTyped(line && `/api/cards/${cardId}/confirm`, line && value !== v0 ? line : "");
  const [done, setDone] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = value;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setDone(true);
    window.setTimeout(() => setDone(false), 1500);
    fetch("/api/events", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "copy", cardId, data: { field } }) });
  }
  return (
    <div className="py-2.5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-slate-500">{label}</p>
          {multiline ? (
            <textarea value={value} onChange={(e) => setValue(e.target.value)} rows={5} className="mt-1 w-full rounded-md border border-slate-200 p-2 text-sm" />
          ) : (
            <p className={`mt-0.5 break-words text-sm ${value ? "text-slate-900" : "text-slate-500"}`}>{value || t("（空，请自己填）", "(empty: fill in yourself)")}</p>
          )}
        </div>
        {/* a long answer: the button's top level with the box's top (mt-5 = the label and its gap); a short one: the button
            centred on the block of the label and the value, also when the label takes two lines */}
        <button onClick={copy} disabled={!value}
          className={`shrink-0 rounded-md px-3 py-1.5 text-sm ${multiline ? "mt-5" : "self-center"} ${done ? "bg-emerald-600 text-white" : "border border-slate-300 hover:bg-slate-50"} disabled:opacity-30`}>
          {done ? t("已复制", "Copied") : t("复制", "Copy")}
        </button>
      </div>
      {note && <p className="mt-1 text-xs text-slate-500">{note}</p>}
    </div>
  );
}
