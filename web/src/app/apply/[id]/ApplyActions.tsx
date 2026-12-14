"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import { useExtensionPresent } from "../ExtensionNote";

const act = (id: number, action: string) =>
  fetch(`/api/cards/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });

/** With the browser extension (it marks the page with data-jh-ext) and a form we could read: hand the pack to the
 *  extension as soon as the page opens, so the form is filled when the user lands on it. */
function useExtension(id: number, on: boolean) {
  const router = useRouter();
  const present = useExtensionPresent() && on;
  const [state, setState] = useState<"ready" | "failed" | null>(null);
  useEffect(() => {
    if (!present) return;
    const onMsg = (e: MessageEvent) => {
      if (e.source === window && e.data?.source === "jh-ext" && e.data.type === "handoff-ok") setState(e.data.ok ? "ready" : "failed");
    };
    window.addEventListener("message", onMsg);
    fetch(`/api/cards/${id}/handoff`).then((r) => (r.ok ? r.json() : null)).then((payload) => {
      if (payload) window.postMessage({ source: "jh-page", type: "handoff", payload }, location.origin);
      else setState("failed");
    }).catch(() => setState("failed"));
    const onFocus = () => router.refresh();   // the extension may have recorded the application meanwhile
    window.addEventListener("focus", onFocus);
    return () => { window.removeEventListener("message", onMsg); window.removeEventListener("focus", onFocus); };
  }, [id, present, router]);
  return !present ? "none" : state ?? "sending";
}

/** hasForm: the pack is ready, has a form we read, and the resume header is complete (the page decides).
 *  gone: the job closed before anything could be prepared; the card can only be taken off the list.
 *  canRetry: no run is in progress and the job is still there. */
export function ApplyActions({ id, url, closed, gone = false, applied: a0, locale, hasForm, canRetry = true, run: seen = [], queued = false, inRun = false, aiReady = true }: {
  id: number; url: string | null; closed: boolean; gone?: boolean; applied: boolean; locale: Locale; hasForm: boolean; canRetry?: boolean;
  run?: number[]; queued?: boolean; inRun?: boolean; aiReady?: boolean }) {
  const t = tFor(locale);
  const router = useRouter();
  const [mine, setApplied] = useState<boolean | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const applied = mine ?? a0;
  const ext = useExtension(id, hasForm && !closed && !!url);
  const failed = t("没有成功，请再试一次。", "That did not work. Please try again.");
  /** One action on the card; what went wrong is said in a sentence, never shown as the error itself. */
  async function run(action: string, said: (error: string | undefined) => string | null) {
    setBusy(true);
    setNote("");
    try {
      const r = await act(id, action);
      const j = await r.json().catch(() => null);
      if (!r.ok) setNote(said(j?.error) ?? failed);
      return r.ok;
    } catch {
      setNote(t("网络不通，请检查网络后再试一次。", "No connection. Check your network and try again."));
      return false;
    } finally {
      setBusy(false);
      router.refresh();
    }
  }
  if (gone)
    return (
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-md bg-slate-200 px-4 py-2 text-sm text-slate-500">{t("岗位已下架", "Job closed")}</span>
        <button disabled={busy} onClick={async () => { if (await run("skip", () => null)) router.push("/apply"); }}
          className="text-sm text-slate-600 underline disabled:opacity-40">{t("从「要投的」里移走", "Remove from my list")}</button>
        {note && <p className="w-full text-xs text-rose-700" role="status">{note}</p>}
      </div>
    );
  return (
    <div className="flex flex-wrap items-center gap-3">
      {url && !closed ? (
        <span className="flex flex-col">
          <a href={url} target="_blank" rel="noreferrer" onClick={() => act(id, "apply_click")}
            className="rounded-md bg-blue-700 px-4 py-2 text-center text-sm text-white hover:bg-blue-800">
            {ext === "none" ? t("去申请 ↗", "Apply ↗") : t("投递 ↗", "Apply ↗")}
          </a>
          {ext !== "none" && (
            <span className={`mt-1 text-xs ${ext === "failed" ? "text-amber-700" : "text-slate-500"}`}>
              {ext === "ready" ? t("插件已备好：打开后表格自动填好", "The extension will fill the form") : ext === "sending" ? t("正在交给插件…", "Handing over to the extension…")
                : t("没能交给插件，请按右边的答案逐项复制", "Could not hand over: copy the answers instead")}
            </span>
          )}
        </span>
      ) : (
        <span className="rounded-md bg-slate-200 px-4 py-2 text-sm text-slate-500">{closed ? t("岗位已下架", "Job closed") : t("没有申请链接", "No link")}</span>
      )}
      {queued && !applied && !closed && (
        <>
          <span className="flex flex-col">
            <button disabled={busy} data-submitted-next data-ai-ready={aiReady ? "1" : "0"} onClick={async () => { if (await run("applied", () => null)) router.push(`/apply/next?from=${id}&run=${seen.join(",")}`); }}
              className={`rounded-md px-4 py-2 text-sm disabled:opacity-40 ${aiReady ? "bg-emerald-700 text-white hover:bg-emerald-800" : "border border-slate-300 bg-white text-slate-800 hover:bg-slate-50"}`}>{busy ? "…" : t("已提交，下一个 →", "Submitted, next →")}</button>
            {!aiReady && <span className="mt-1 text-xs text-slate-500">{t("也可以先用现在这版投", "You can also apply with this version for now")}</span>}
          </span>
          <button disabled={busy} data-skip onClick={() => router.push(`/apply/next?from=${id}&run=${seen.join(",")}`)}
            className="text-sm text-slate-600 underline disabled:opacity-40">{t("先跳过", "Skip for now")}</button>
        </>
      )}
      {/* in a queue run, "Submitted, next" is the way to say it was applied: no second control for the same thing */}
      {(applied || !inRun) && <label className="flex items-center gap-1.5 text-sm">
        <input type="checkbox" checked={applied} disabled={busy} onChange={async (e) => {
          const on = e.target.checked;
          setApplied(on);
          if (!(await run(on ? "applied" : "unapplied", () => null))) setApplied(null);   // not saved: show what the server has
        }} />
        {t("我已申请", "Applied")}
      </label>}
      {canRetry && (
        <button disabled={busy} onClick={() => run("retry", (e) => e === "busy" ? t("材料正在生成中，等这一次做完再点。", "The materials are being prepared right now. Wait for this run to finish.")
          : e === "not_wanted" ? t("这个岗位已经不在「要投的」里了。", "This job is no longer in your list.") : null)}
          className="text-xs text-slate-500 underline disabled:opacity-40">{t("重新生成", "Regenerate")}</button>
      )}
      {note && <p className="w-full text-xs text-rose-700" role="status">{note}</p>}
    </div>
  );
}
