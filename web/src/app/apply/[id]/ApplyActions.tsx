"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import type { ApplyAuth } from "@/lib/apply-auth";
import { errorText } from "@/lib/labels";
import { byHand, canBatch, unsureText } from "../batch-core";
import { askAllowed, askExt, handOver, tell, tellMark, useBackCheck, useBatch, useBatchLink, type Allowed, type HandedOver } from "../batch-store";
import { useExtensionPresent, useExtensionVersion } from "../ExtensionNote";

const act = (id: number, action: string) =>
  fetch(`/api/cards/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });

/** With the browser extension (it marks the page with data-jh-ext) and a form we could read: hand the pack to the
 *  extension as soon as the page opens, so the form is filled when the user lands on it.
 *  The user may change what they allow in another tab while this page stays open. So the page is drawn again whenever
 *  the user comes back to it (the server then says what is allowed now), and again() hands over once more on the click. */
function useExtension(id: number, auth: ApplyAuth, on: boolean, known: boolean) {
  const router = useRouter();
  const here = useExtensionPresent();
  const present = here && on && auth === "fill";
  const start = present && known;   // known: what the extension says about an open batch has been heard
  const [state, setState] = useState<HandedOver | null>(null);
  const [was, setWas] = useState(false);   // filling was allowed on this page at some time
  if (present && !was) setWas(true);
  // what was true of the old pack says nothing about the next one: allowed again, the page starts from "handing over"
  if (auth !== "fill" && state) setState(null);
  const latest = useRef(0);   // an answer about an earlier pack must not speak for a later one
  useEffect(() => {
    if (!start) return;
    const n = ++latest.current;
    handOver(id).then((x) => { if (n === latest.current) setState(x); });
  }, [id, start]);
  // forms are not to be filled: whatever the extension may still hold from before is cleared (as in ../StartArea.tsx)
  const revoke = here && auth !== "fill";
  useEffect(() => { if (revoke) tell("revoke"); }, [revoke]);
  /** Hand over again. No answer soon enough counts as "unsure": a tab may only be opened shortly after the click. An
   *  answer that comes later still changes what the page says. */
  const again = async () => {
    const n = ++latest.current;
    const asked = handOver(id).then((x) => { if (n === latest.current) setState(x); return x; });
    const x = await Promise.race([asked, new Promise<"unsure">((f) => window.setTimeout(() => f("unsure"), 3000))]);
    if (x === "unsure") setState(x);
    if (x === "not_allowed") router.refresh();
    return x;
  };
  // it was allowed on this page and is not any more: say so, instead of silently showing another page
  const ext = auth !== "fill" && was ?"not_allowed" as const : !present ? "none" as const : state ?? "sending" as const;
  return { ext, again };
}

/** hasForm: the pack is ready, has a form we read, and the resume header is complete (the page decides).
 *  gone: the job closed before anything could be prepared; the card can only be taken off the list.
 *  canRetry: no run is in progress and the job is still there. */
export function ApplyActions({ id, url, closed, gone = false, applied: a0, locale, hasForm, canRetry = true, run: seen = [], queued = false, inRun = false, aiReady = true, auth, answers = false, account = false, posting = null }: {
  /** the posting's own page (url is the form's) */
  posting?: string | null;
  /** what the user allows (lib/apply-auth.ts); answers: the page lists answers to copy; account: the site wants an account first */
  auth: ApplyAuth; answers?: boolean; account?: boolean;
  id: number; url: string | null; closed: boolean; gone?: boolean; applied: boolean; locale: Locale; hasForm: boolean; canRetry?: boolean;
  run?: number[]; queued?: boolean; inRun?: boolean; aiReady?: boolean }) {
  const t = tFor(locale);
  const router = useRouter();
  const [mine, setApplied] = useState<boolean | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const applied = mine ?? a0;
  // the form may already be open in the batch "Start applying" opened (../StartArea.tsx): then that tab is the way on
  const version = useExtensionVersion();
  const link = auth === "fill" && canBatch(version);
  useBatchLink(link);
  const { batch, known } = useBatch();
  const row = link && batch.active && !applied ? batch.items.find((i) => i.card_id === id && i.state !== "submitted") : undefined;
  // a form the extension could not fill, or whose tab is gone: done by hand from this page, never sent back to that tab
  const handNow = row && byHand(row) ? row.state : null;
  // asked: the last answer about what the user allows, asked on a click below or when they come back to this page
  const [asked, setAsked] = useState<Allowed | null>(null);
  useBackCheck(!!version, (x) => setAsked(x === "no" && auth !== "fill" ? asked : x));   // "no" is news only where it was allowed before
  // taking the permission back ends the batch, but this form is still one to do by hand, with the same links
  const [wasHand, setWasHand] = useState(handNow);
  if (handNow && handNow !== wasHand) setWasHand(handNow);
  const hand = handNow ?? (asked === "no" && !applied ? wasHand : null);
  const inBatch = !!row && !hand;
  // wait for the extension's word on the batch first, so a form that is open already is not handed over again
  const { ext, again } = useExtension(id, auth, hasForm && !closed && !!url && !row && !hand, !link || known);
  /** For a click that makes the extension, or the browser, show a form: true when filling is still allowed. */
  async function stillAllowed() {
    if (opening) return false;
    setOpening(true);
    const x = await askAllowed();
    setOpening(false);
    setAsked(x);
    if (x === "no") router.refresh();
    return x === "yes";
  }
  /** The click on a form while this page says "not allowed". The user may have allowed it again elsewhere: then the pack is
   *  handed over before the form opens, and the page is as before. If not, or without an answer, the form opens all the
   *  same, to be filled in by hand: the user knows why, and the packs the extension held are gone. */
  async function openDenied(href: string, counts: boolean) {
    if (opening) return;
    setOpening(true);
    const x = await again();
    setOpening(false);
    if (x === "ready" || x === "failed") { setAsked("yes"); router.refresh(); }   // failed: allowed, but not handed over
    if (counts) act(id, "apply_click");
    window.open(href, "_blank", "noopener,noreferrer");
  }
  /** A link of the "by hand" part. The extension may still hold this form's pack, so the permission is asked first. */
  async function openByHand(e: React.MouseEvent, href: string, counts: boolean) {
    if (e.type === "auxclick" && e.button !== 1) return;
    e.preventDefault();
    if (asked === "no") return openDenied(href, counts);
    if (!(await stillAllowed())) return;
    window.open(href, "_blank", "noopener,noreferrer");
    if (counts) act(id, "apply_click");
  }
  const [opening, setOpening] = useState(false);
  /** Apply, with the extension: make sure it may still fill the form, and has the answers, before the form opens. */
  async function openForm(e: React.MouseEvent) {
    if (e.type === "auxclick" && e.button !== 1) return;   // the middle button opens a tab too; the right one does not
    const not = ext === "not_allowed" || asked === "no" || (auth !== "fill" && !!version && hasForm);
    if (ext === "none" && !not) return void act(id, "apply_click");   // no extension, or nothing it could fill: an ordinary link
    e.preventDefault();
    if (not) return openDenied(url!, true);
    if (opening) return;
    setOpening(true);
    const x = await again();
    setOpening(false);
    if (x === "not_allowed") return;   // the page now says why; a second click opens the form to be filled in by hand
    // The extension may hold a pack from before, and the only message that clears it ("revoke") also ends an open batch
    // and stops every other form. So the form is not opened; the next click asks again.
    if (x === "unsure") return;
    act(id, "apply_click");
    window.open(url!, "_blank", "noopener,noreferrer");
  }
  // a page where no form was found is no place to send anyone: the posting itself is
  const post = posting ?? url, formUrl = hand === "no_form" && posting ? null : url;
  const failed = t("没有成功，请再试一次。", "That did not work. Please try again.");
  /** One action on the card; what went wrong is said in a sentence, never shown as the error itself. */
  async function run(action: string, said: (error: string | undefined) => string | null) {
    setBusy(true);
    setNote("");
    try {
      const r = await act(id, action);
      const j = await r.json().catch(() => null);
      if (!r.ok) setNote(said(j?.error) ?? failed);
      else if (action === "applied" || action === "unapplied") tellMark(id, action === "applied");   // saved: tell the extension's batch
      return r.ok;
    } catch {
      setNote(t("网络不通，请检查网络后再试一次。", "No connection. Check your network and try again."));
      return false;
    } finally {
      setBusy(false);
      router.refresh();
    }
  }
  const remove = (
    <button disabled={busy} onClick={async () => { if (await run("skip", () => null)) router.push("/apply"); }}
      className="text-sm text-slate-600 underline disabled:opacity-40">{t("从「要投的」里移走", "Remove from my list")}</button>
  );
  const denied = <span role="alert" data-not-allowed className="mt-1 text-xs text-amber-800">{errorText(locale, "fill_not_allowed")} <Link href="/profile#apply-auth" className="underline">{t("改授权 →", "Change it →")}</Link></span>;
  const unsure = <span role="alert" data-unsure className="mt-1 text-xs text-amber-800">{unsureText(t)}</span>;
  const toldWhy = ext === "not_allowed" || asked === "no";
  const warn = asked === "no" ? denied : asked === "unsure" ? unsure : null;
  if (gone)
    return (
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-md bg-slate-200 px-4 py-2 text-sm text-slate-500">{t("岗位已下架", "Job closed")}</span>
        {remove}
        {note && <p className="w-full text-xs text-rose-700" role="status">{note}</p>}
      </div>
    );
  return (
    <div className={`flex flex-wrap items-center gap-3 ${hand ? "sm:max-w-md" : ""}`}>
      {inBatch ? (
        <p data-in-batch className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
          {t("这份已经在另一个标签页打开了。", "This form is already open in another tab.")}
          <button type="button" onClick={async () => { if (!(await stillAllowed())) return; const r = await askExt("batch-focus", { card_id: id }); setNote(r?.ok ? "" : t("没能切过去，请再点一次。", "Could not switch to it. Please try again.")); }}
            className="rounded-md bg-blue-700 px-3 py-1.5 text-white hover:bg-blue-800">{t("切过去 →", "Switch to it →")}</button>
          {warn}
        </p>
      ) : hand && post && !closed ? (
        <div data-by-hand={hand} className="flex w-full flex-col gap-1.5">
          <p className="text-sm text-amber-800">{hand === "no_form" ? t("插件没找到申请表，岗位可能关了。打开原帖看看，还能投就按这一页的答案自己填。", "The extension found no form; the job may have closed. Open the posting: if you can still apply, use the answers on this page.")
            : hand === "timeout" ? t("插件没填完这份。请按这一页的答案自己填。", "The extension did not finish this form. Fill it in yourself with the answers on this page.")
            : t("这份的标签页关了，还没提交。可以按这一页的答案自己填。", "This form's tab was closed and not submitted. You can fill it in yourself with the answers on this page.")}</p>
          <p className="flex flex-wrap items-center gap-3 text-sm">
            {formUrl && <a data-form-link href={formUrl} target="_blank" rel="noreferrer" onClick={(e) => openByHand(e, formUrl, true)} onAuxClick={(e) => openByHand(e, formUrl, true)} className="rounded-md bg-blue-700 px-4 py-2 text-white hover:bg-blue-800">{t("去申请 ↗", "Apply ↗")}</a>}
            {posting && <a data-posting href={post} target="_blank" rel="noreferrer" onClick={(e) => openByHand(e, post, !formUrl)} onAuxClick={(e) => openByHand(e, post, !formUrl)}
              className={formUrl ? "text-blue-700 underline" : "rounded-md bg-blue-700 px-4 py-2 text-white hover:bg-blue-800"}>{t("看原帖 ↗", "View the posting ↗")}</a>}
          </p>
          {warn}
        </div>
      ) : url && !closed ? (
        <span className="flex max-w-64 flex-col">
          <a data-apply href={url} target="_blank" rel="noreferrer" onClick={openForm} onAuxClick={openForm} aria-busy={opening}
            className={`rounded-md bg-blue-700 px-4 py-2 text-center text-sm text-white hover:bg-blue-800 ${opening ? "opacity-60" : ""}`}>
            {ext === "none" || toldWhy ? t("去申请 ↗", "Apply ↗") : t("投递 ↗", "Apply ↗")}
          </a>
          {auth === "materials" && answers && !applied && (
            <span data-copy-note className="mt-1 text-xs text-slate-500">
              {/* why, unless the note below says it already */}
              {!toldWhy && <>{t("你的授权是「只生成材料」，表由你自己填。", "You allow materials only, so you fill in the form yourself.")}{" "}</>}
              <span className="lg:hidden">{t("按下面的答案逐项复制。", "Copy the answers below into the form.")}</span>
              <span className="max-lg:hidden">{t("按右边的答案逐项复制。", "Copy the answers on the right into the form.")}</span>
              {!toldWhy && <>{" "}<Link href="/profile#apply-auth" className="underline">{t("改授权 →", "Change it →")}</Link></>}
            </span>
          )}
          {toldWhy ? denied : ext === "unsure" ? unsure : ext === "none" || account ? null : (
            // (a site that wants an account first: the page's own sentence says what to do, nothing is promised here)
            <span className={`mt-1 text-xs ${ext === "failed" ? "text-amber-700" : "text-slate-500"}`}>
              {ext === "ready" ? t("插件已备好：打开后表格自动填好", "The extension will fill the form") : ext === "sending" ? t("正在交给插件…", "Handing over to the extension…")
                : t("没能交给插件，请按这一页的答案逐项复制", "Could not hand over: copy the answers on this page instead")}
            </span>
          )}
        </span>
      ) : (
        <span className="rounded-md bg-slate-200 px-4 py-2 text-sm text-slate-500">{closed ? t("岗位已下架", "Job closed") : t("没有申请链接", "No link")}</span>
      )}
      {queued && !applied && !closed && !inBatch && (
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
      {(applied || !inRun || inBatch) && <label className="flex items-center gap-1.5 text-sm">
        <input type="checkbox" checked={applied} disabled={busy} onChange={async (e) => {
          const on = e.target.checked;
          setApplied(on);
          if (!(await run(on ? "applied" : "unapplied", () => null))) setApplied(null);   // not saved: show what the server has
        }} />
        {t("我已申请", "Applied")}
      </label>}
      {hand && remove}
      {canRetry && (
        <button disabled={busy} onClick={() => run("retry", (e) => e === "busy" ? t("材料正在生成中，等这一次做完再点。", "The materials are being prepared right now. Wait for this run to finish.")
          : e === "not_wanted" ? t("这个岗位已经不在「要投的」里了。", "This job is no longer in your list.") : null)}
          className="text-xs text-slate-500 underline disabled:opacity-40">{t("重新生成", "Regenerate")}</button>
      )}
      {note && <p className="w-full text-xs text-rose-700" role="status">{note}</p>}
    </div>
  );
}
