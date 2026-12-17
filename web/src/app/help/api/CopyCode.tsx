"use client";
import { useState } from "react";
import { btn } from "@/components/ui";

// A command from the notice, with a button that copies it.
// `copy` false: the command is only shown (while API billing can't be used yet, nobody should run it now).
export function CopyCode({ code, copyLabel, copiedLabel, copy: canCopy = true }: { code: string; copyLabel: string; copiedLabel: string; copy?: boolean }) {
  const [done, setDone] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(code); } catch { /* the text is there to select by hand */ }
    setDone(true);
    setTimeout(() => setDone(false), 2000);
  }
  return (
    <div className="mt-3 flex max-w-2xl flex-col gap-2 rounded-md border border-slate-200 bg-slate-50 p-3 sm:flex-row sm:items-start">
      <pre className="min-w-0 flex-1 overflow-x-auto whitespace-pre-wrap break-all font-mono text-sm text-slate-900"><code>{code}</code></pre>
      {canCopy && <>
        <button type="button" onClick={copy} className={btn.secondarySm} data-copy-code>{done ? copiedLabel : copyLabel}</button>
        <span className="sr-only" role="status">{done ? copiedLabel : ""}</span>
      </>}
    </div>
  );
}
