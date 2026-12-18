"use client";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useLocale } from "@/components/LocaleProvider";
import { toast } from "@/components/Toast";
import { box, btn } from "@/components/ui";
import { undoCancel, undoRun, type UndoAnswer } from "@/components/guard-client";
import { cancelResultText, changeMindBusy, changeMindLabel, keptParts, undoResultText, type T } from "@/components/guard-text";
import { tFor } from "@/lib/i18n";

// "Take back" on one line (no question: twelve seconds to undo it) and "Take back all of today" (a list first, then the
// red button). docs/specs/AI底线_设计.md 2.6 and 2.7. The take-back itself happens in lib/guard (api/guard/undo).

export function UndoButton({ runId, line }: { runId: string; line: string }) {
  const t = tFor(useLocale());
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  async function go() {
    if (busy) return;
    setBusy(true); setFailed(null);
    const r = await undoRun(runId);
    setBusy(false);
    const s = undoResultText(t, r, line);
    // the answer goes in the note at the bottom: after the refresh this line may have no button any more, and with it
    // any words next to the button
    // "try again" only when the request itself failed; an answer that nothing could change is final
    if (!s.good) { if (!r.ok) setFailed(s.text); toast({ text: s.text, alert: true, ms: 15_000 }); if (r.status !== 0) router.refresh(); return; }
    toast(afterUndo(t, s.text, runId, () => router.refresh()));
    router.refresh();
  }
  return (
    <>
      <button type="button" onClick={go} disabled={busy} aria-busy={busy || undefined} aria-label={`${t("撤回", "Take back")}: ${line}`} className={`w-1/2 sm:w-auto ${btn.secondarySm}`} data-undo={runId}>
        {busy ? t("正在撤回…", "Taking back…") : t("撤回", "Take back")}
      </button>
      {failed && <span className="text-sm text-rose-700" data-undo-failed>{failed} <button type="button" onClick={go} disabled={busy} className="font-medium underline underline-offset-2">{t("再试一次", "Try again")}</button></span>}
    </>
  );
}

/** The note after a take-back, with "不撤了 / Put it back" that waits for the answer and then says what really happened. Twelve seconds and
 *  not longer: that is how long it can be put back (lib/guard/core.ts UNDO_WINDOW_MS). */
function afterUndo(t: T, text: string, runId: string, refresh: () => void) {
  return {
    text, alert: true, ms: 12_000,
    actions: [{
      text: changeMindLabel(t), busy: changeMindBusy(t),
      run: async () => {
        const s = cancelResultText(t, await undoCancel(runId));
        // a result stays long enough to read; one that says nothing came back stays longer
        toast({ text: s.text, alert: true, ms: s.good ? 10_000 : 15_000 });
        refresh();
      },
    }],
  };
}

export function UndoToday({ lines, clears = "" }: { lines: string[]; clears?: string }) {
  const t = tFor(useLocale());
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<UndoAnswer | null>(null);
  const [busy, setBusy] = useState<"look" | "go" | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const head = useRef<HTMLParagraphElement>(null);

  async function look() {
    if (busy) return;
    setBusy("look"); setFailed(null);
    const r = await undoRun("today", true);
    setBusy(null);
    setPreview(r.ok ? r.data : null);
    setOpen(true);
    // only a look: nothing was taken back either way
    if (!r.ok) setFailed(r.status === 0 ? t("没连上网页，看不到今天能撤回什么。刷新这一页再试。", "Couldn't reach the app to see what can be taken back. Reload this page and try again.")
      : t("没看成今天能撤回什么，什么都没动。再点一次。", "Couldn't see what can be taken back; nothing changed. Press again."));
    requestAnimationFrame(() => head.current?.focus());
  }
  function close() { setOpen(false); requestAnimationFrame(() => opener.current?.focus()); }
  async function go() {
    if (busy) return;
    setBusy("go"); setFailed(null);
    const r = await undoRun("today");
    setBusy(null);
    const s = undoResultText(t, r, "");
    if (!s.good) { setFailed(s.text); router.refresh(); return; }
    setOpen(false);
    toast(afterUndo(t, s.text, "today", () => router.refresh()));
    router.refresh();
  }

  const n = lines.length;
  const shown = lines.slice(0, 8), more = n - shown.length;
  return (
    <div data-undo-today className="relative">
      <button ref={opener} type="button" onClick={look} disabled={busy === "look"} aria-expanded={open} className={`w-full sm:w-auto ${btn.secondary}`}>
        {busy === "look" ? t("正在看今天的…", "Looking at today…") : t("撤回今天全部", "Take back all of today")}
      </button>
      {open && (
        <div className={`mt-2 w-full sm:absolute sm:right-0 sm:top-full sm:z-20 sm:w-[28rem] sm:shadow-lg ${box.attention}`} onKeyDown={(e) => { if (e.key === "Escape") close(); }} role="region" aria-labelledby="oj-undo-today-head">
          {n === 0 ? (
            <>
              <p ref={head} id="oj-undo-today-head" tabIndex={-1} className="focus:outline-none">{t("今天 AI 做的事都撤不回或已经撤回了。", "Nothing AI did today can still be taken back.")}</p>
              <div className="mt-3 flex justify-end"><button type="button" onClick={close} className={btn.secondarySm}>{t("知道了", "OK")}</button></div>
            </>
          ) : (
            <>
              <p ref={head} id="oj-undo-today-head" tabIndex={-1} className="text-sm font-semibold focus:outline-none">{t(`撤回今天 AI 做的 ${n} 件事`, `Take back the ${n} things AI did today`)}</p>
              <p className="mt-2 font-medium">{t("会改回去", "Will be undone")}</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {shown.map((l, i) => <li key={i} className="break-words">{l}</li>)}
                {more > 0 && <li>{t(`还有 ${more} 件`, `${more} more`)}</li>}
              </ul>
              {preview && (preview.kept > 0 || preview.running.length > 0) && (
                <>
                  <p className="mt-2 font-medium">{t("不会动", "Stays as is")}</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5">
                    {keptParts(t, preview, "list").map((s) => <li key={s}>{s}</li>)}
                    {preview.running.length > 0 && <li>{t(`正在做的 ${preview.running.length} 件：它们还没写进来。要停，点这一页上方的「停下所有 AI」`, `${preview.running.length} still running: nothing of theirs is in yet. To stop ${preview.running.length === 1 ? "it" : "them"}, press "Stop all AI" near the top of this page`)}</li>}
                  </ul>
                </>
              )}
              <p className="mt-2">{t("记录不删，每件会多一条「撤回了……」。撤回后 12 秒内可以点「不撤了」放回去。", "The record stays; each thing gets one more entry saying it was taken back. Within 12 seconds after, \"Put it back\" restores them.")}</p>
              {/* said right above the red button: what would be left empty */}
              {clears && <p id="oj-undo-today-clears" className="mt-2 rounded-md border border-rose-200 bg-white px-3 py-2 font-medium text-rose-800" data-undo-today-clears>{clears}</p>}
              <div className="mt-3 grid grid-cols-2 gap-2 sm:flex sm:justify-end">
                <button type="button" onClick={close} className={btn.secondarySm}>{t("算了", "Not now")}</button>
                <button type="button" onClick={go} disabled={busy === "go"} aria-busy={busy === "go" || undefined} aria-describedby={clears ? "oj-undo-today-clears" : undefined} className={btn.danger} data-undo-today-go>
                  {busy === "go" ? t("正在撤回…", "Taking back…") : t(`撤回这 ${n} 件事`, `Take back these ${n}`)}
                </button>
              </div>
            </>
          )}
          {failed && <p role="alert" className="mt-2 text-rose-700" data-undo-failed>{failed}</p>}
        </div>
      )}
    </div>
  );
}
