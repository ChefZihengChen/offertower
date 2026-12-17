"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { ApplyAuth } from "@/lib/apply-auth";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText, send } from "@/lib/labels";
import { allSent, canBatch, isSent, nextOf, planOf, rowActions, rowText, stuckText, unsureText, type BatchItem, type ReadyJob, type RowAction } from "./batch-core";
import { askAllowed, askExt, getPacks, tell, tellMark, useBackCheck, useBatch, useBatchLink } from "./batch-store";
import { useExtensionVersion } from "./ExtensionNote";
import { StartQueue } from "./StartQueue";

export type JobName = { company: string; title: string; applied: boolean };
/** left: the jobs that were not handed over, each shown with its company and the way to its own page
 *  about: the note is about what the user allows (not any more, or it could not be confirmed) */
type Note = { tone: "bad" | "ok"; about?: "denied" | "unsure";text: string; link?: { href: string; text: string }; left?: { id: number; name: string }[] };

const BTN = "rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-60";
const SMALL = "rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs hover:bg-slate-50 disabled:opacity-50";

/** The top of the to-apply list: "Start applying", or the batch that is open.
 *  With form filling allowed and an extension that can do it, it opens up to five forms at once; otherwise it goes to the
 *  first job's page, as before. Submit is always the user's own click, on the company's page. */
export function StartArea({ locale, auth, noHeader, ready, names }: {
  locale: Locale; auth: ApplyAuth; noHeader: boolean; ready: ReadyJob[];
  /** company, title and whether it is recorded as applied, for every job a batch may hold (applied ones too) */
  names: Record<number, JobName>;
}) {
  const t = tFor(locale);
  const router = useRouter();
  const version = useExtensionVersion();
  const on = auth === "fill" && canBatch(version);
  useBatchLink(on);
  const { batch, known } = useBatch();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const asking = useRef(false);   // one question at a time, without greying the buttons for a moment on every click
  const inBatch = new Set(batch.active ? batch.items.map((i) => i.card_id) : []);
  const plan = planOf({ auth, version, noHeader, ready: ready.filter((j) => !inBatch.has(j.id)) });
  const isApplied = (id: number) => names[id]?.applied ?? false;

  // forms are not to be filled: whatever the extension may still hold from before is cleared
  const revoke = auth !== "fill" && !!version;
  useEffect(() => { if (revoke) tell("revoke"); }, [revoke]);
  // the extension recorded an application: the list and the day's counter follow
  const submitted = batch.items.filter((i) => i.state === "submitted").length;
  useEffect(() => { if (submitted) router.refresh(); }, [submitted, router]);

  const oneByOne = ready.length > 0 ? `/apply/${ready[0].id}?q=1` : "/apply";

  async function start(ids: number[]) {
    setBusy(true);
    setNote(null);
    const got = await getPacks(ids), packs = got.packs;
    let refused = got.refused;
    const r = !refused && packs.length ? await askExt("batch-start", { packs }, 10000) : null;
    if (r?.rejected.some((x) => x.reason === "revoked")) refused = "fill_not_allowed";
    const opened = r?.ok ? r.batch.items.map((i) => i.card_id) : [];
    setBusy(false);
    // each form that was opened counts as "opened the application", so tomorrow's question can ask about it
    const clicks = Promise.all(opened.map((id) => send(`/api/cards/${id}`, { action: "apply_click" })));
    if (refused === "fill_not_allowed") setNote(deniedNote());
    else if (refused) setNote(headerNote());
    else if (!opened.length) setNote({ tone: "bad", text: t("没能交给插件。请再点一次，或者", "Could not hand over to the extension. Try again, or"), link: { href: oneByOne, text: t("一份一份来 →", "go one at a time →") } });
    else if (opened.length < ids.length) {
      const k = opened.length, left = ids.filter((id) => !opened.includes(id)), m = left.length;
      setNote({ tone: "bad", text: t(`打开了 ${k} 份，下面这 ${m} 份没交成，要你自己填：`, `Opened ${k}. ${m === 1 ? "This one" : `These ${m}`} could not be handed over, so please fill ${m === 1 ? "it" : "them"} in yourself:`),
        left: left.map((id) => ({ id, name: names[id]?.company ?? `#${id}` })) });
    }
    await clicks;
    router.refresh();
  }
  const deniedNote = (): Note => ({ tone: "bad", about: "denied", text: errorText(locale, "fill_not_allowed"), link: { href: "/profile#apply-auth", text: t("改授权 →", "Change it →") } });
  // the user comes back to this page: what they allow may have changed elsewhere
  useBackCheck(!!version, (x) => {
    if (x === "yes") setNote((n) => (n?.about ? null : n));
    else if (auth === "fill") setNote(deniedNote());   // it was allowed when this page was drawn: say why the batch is gone
  });
  const headerNote = (): Note => ({ tone: "bad", text: t("简历抬头还缺姓名或邮箱，插件没法填。", "Your resume header has no name or email yet, so forms cannot be filled."),
    link: { href: "/profile#header", text: t("去填 →", "Fill it in →") } });

  async function act(a: RowAction, i: BatchItem) {
    if (a === "focus" || a === "look" || a === "reopen") {
      if (asking.current) return;
      // the extension fills what it opens, and a form it switches to: only while that is still allowed
      asking.current = true;
      const may = await askAllowed();
      asking.current = false;
      if (may === "no") { setNote(deniedNote()); return router.refresh(); }
      if (may === "unsure") return setNote({ tone: "bad", about: "unsure", text: unsureText(t) });
      setNote(null);
      const r = await askExt("batch-focus", { card_id: i.card_id });
      if (!r?.ok) setNote({ tone: "bad", text: t("没能切过去，请再点一次。", "Could not switch to it. Please try again.") });
    } else if (a === "mark" || a === "undo") {
      setNote(null);
      setBusy(true);
      const r = await send(`/api/cards/${i.card_id}`, { action: a === "mark" ? "applied" : "unapplied" });
      setBusy(false);
      if (!r.ok) setNote({ tone: "bad", text: errorText(locale, r.code) });
      else tellMark(i.card_id, a === "mark");   // saved: now the extension's batch says the same
      router.refresh();
    }
  }
  async function end() {
    const r = await askExt("batch-end");
    if (!r || r.batch.active) return setNote({ tone: "bad", text: t("没能结束这一批，请再点一次。", "The batch could not be ended. Please try again.") });
    setNote({ tone: "ok", text: t("已结束。打开的标签页不会关。", "Ended. Open tabs stay open.") });
    router.refresh();
  }

  const said = note && (
    <div role={note.tone === "bad" ? "alert" : "status"} data-batch-note className={`mt-2 text-sm ${note.tone === "bad" ? "text-amber-800" : "text-slate-600"}`}>
      {note.text}{note.link && <>{" "}<Link href={note.link.href} className="underline">{note.link.text}</Link></>}
      {note.left && (
        <ul className="mt-1 space-y-1">
          {note.left.map((x) => <li key={x.id} className="break-words"><b className="font-medium">{x.name}</b>{" "}<Link href={`/apply/${x.id}`} className="underline">{t("自己填 →", "Fill it in yourself →")}</Link></li>)}
        </ul>
      )}
    </div>
  );
  const label = (n: number, total: number) => total > n ? t(`开始投前 ${n} 份（共 ${total} 份）→`, `Start with ${n} of ${total} →`) : t(`开始投（${n} 份）→`, `Start applying (${n}) →`);

  // a job taken off the list meanwhile is out of the card too (the extension does not know it was removed)
  const items = batch.items.filter((i) => names[i.card_id]);
  if (on && batch.active && items.length > 0) {
    const k = items.length;
    const sent = items.filter((i) => isSent(i, isApplied(i.card_id))).length;
    const done = allSent(items, isApplied);
    const next = nextOf(items, isApplied);
    const nameOf = (id: number) => names[id]?.company ?? `#${id}`;
    const words: Record<RowAction, string> = { focus: t("切过去", "Switch to it"), look: t("切过去看看", "Take a look"), reopen: t("重新打开", "Reopen"),
      self: t("自己填 →", "Fill it in yourself →"), mark: t("标为已投", "Mark as applied"), undo: t("撤销", "Undo") };
    return (
      <section data-batch aria-label={t("这一批", "This batch")} className="mt-3 rounded-lg border border-blue-200 bg-blue-50/50">
        <h2 className="px-4 pt-3 text-sm font-semibold" aria-live="polite">{t(`这一批：已提交 ${sent} / ${k}`, `This batch: ${sent} of ${k} submitted`)}</h2>
        <ul className="mt-2 divide-y divide-blue-100 border-y border-blue-100 bg-white">
          {items.map((i) => {
            const applied = isApplied(i.card_id);
            const ok = isSent(i, applied);
            const bad = !ok && (i.state === "no_form" || i.state === "timeout" || i.state === "closed" || (i.state === "filled" && !i.filled));
            return (
              <li key={i.card_id} data-batch-row={i.card_id} data-state={i.state} className="px-4 py-2.5 sm:flex sm:items-center sm:gap-4">
                <div className="min-w-0 sm:flex-1">
                  <p className="text-sm font-medium break-words">{nameOf(i.card_id)}</p>
                  {names[i.card_id] && <p className="text-sm break-words text-slate-600 sm:truncate">{names[i.card_id].title}</p>}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 sm:mt-0 sm:max-w-[60%] sm:justify-end">
                  <span data-batch-text className={`text-sm ${ok ? "text-emerald-700" : bad ? "text-amber-800" : "text-slate-700"}`}>{bad && <span aria-hidden>! </span>}{rowText(t, i, applied)}</span>
                  {rowActions(i, applied).map((a) => a === "self"
                    ? <Link key={a} href={`/apply/${i.card_id}`} className="text-xs text-blue-700 underline">{words[a]}</Link>
                    : <button key={a} type="button" data-act={a} disabled={busy} onClick={() => act(a, i)} aria-label={`${words[a]}${t("：", ": ")}${nameOf(i.card_id)}`}
                        className={a === "mark" || a === "undo" ? "text-xs text-slate-600 underline disabled:opacity-50" : SMALL}>{words[a]}</button>)}
                </div>
              </li>
            );
          })}
        </ul>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
          {done ? (
            <>
              <p className="w-full text-sm text-emerald-900" role="status">
                {t(`这批 ${k} 份都投了。`, k === 1 ? "The one in this batch is sent." : `All ${k} in this batch are sent.`)}{" "}
                <Link href="/track" className="underline">{t("之后的进展在「投递跟进」里 →", "Follow them in Applications →")}</Link>
              </p>
              {plan.mode === "batch" && <button type="button" data-batch-more disabled={busy} onClick={() => start(plan.ids)} className={BTN}>{busy ? t("正在交给插件…", "Handing over…") : t(`再开 ${plan.ids.length} 份 →`, `Open ${plan.ids.length} more →`)}</button>}
            </>
          ) : next ? (
            <button type="button" data-batch-continue onClick={() => act("focus", next)} className={BTN}>{t(`继续：${nameOf(next.card_id)} →`, `Continue: ${nameOf(next.card_id)} →`)}</button>
          ) : (
            <p className="w-full text-sm text-slate-700" role="status">{stuckText(t, items, isApplied)}</p>
          )}
          {/* nothing left to continue with: ending the batch is the main button */}
          <button type="button" data-batch-end onClick={end} className={done || next ? "text-sm text-slate-600 underline" : BTN}>{done ? t("收起", "Close") : t("结束这一批", "End this batch")}</button>
          {next && <p className="w-full text-xs text-slate-600">{t("黄色的题请核对，Submit 由你自己点。", "Check the questions in yellow. You click Submit yourself.")}</p>}
        </div>
        {said && <div className="px-4 pb-3">{said}</div>}
      </section>
    );
  }

  if (plan.mode === "none") return said || null;
  if (plan.mode === "header") return (
    <p role="status" data-no-header className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
      {headerNote().text} <Link href="/profile#header" className="font-medium underline">{t("去填 →", "Fill it in →")}</Link>
    </p>
  );
  if (plan.mode === "batch") return (
    <div className="mt-3">
      <button type="button" data-start-batch disabled={busy || !known} onClick={() => start(plan.ids)} className={BTN}>{busy ? t("正在交给插件…", "Handing over…") : label(plan.ids.length, plan.total)}</button>
      <p className="mt-1.5 text-xs text-slate-600">
        {t("插件会一起打开这几份申请表，你切到哪份就填哪份。Submit 由你自己点。", "The extension opens these forms together and fills each one when you switch to it; you click Submit.")}{" "}
        <Link href={oneByOne} data-one-by-one className="underline">{t("想一份一份来？", "Prefer one at a time?")}</Link>
        <span className="mx-1 text-slate-300">·</span>
        <Link href="/profile#apply-auth" className="underline">{t("改授权", "Change what you allow")}</Link>
      </p>
      {plan.self > 0 && <p className="mt-1 text-xs text-slate-600">{t(`另有 ${plan.self} 份要你自己填，在下面的列表里。`, `${plan.self} more ${plan.self === 1 ? "needs" : "need"} you to fill ${plan.self === 1 ? "it" : "them"} in; see the list below.`)}</p>}
      {said}
    </div>
  );
  return (
    <div>
      <StartQueue id={ready[0].id} label={t(`开始投（${ready.length} 份已写好）→`, `Start applying (${ready.length} ready) →`)} />
      <p className="mt-1.5 text-xs text-slate-600">
        {/* the note below already says it when the user has just pressed the button: once is enough */}
        {auth === "materials" ? note?.about !== "denied" && (
          <span data-materials-only className="block">{t("你的授权是「只生成材料」，表由你自己填。", "You allow materials only, so you fill in the forms yourself.")}{" "}
            <Link href="/profile#apply-auth" className="underline">{t("改授权 →", "Change it →")}</Link>{" "}</span>
        ) : plan.old && (
          <span data-old-extension className="block">{t("插件有新版：在 chrome://extensions 里点 Open JobHunt 的刷新按钮，再刷新这一页，就能一次打开几份。", "Your extension is out of date: press its reload button in chrome://extensions, then refresh this page, to open several forms at once.")}{" "}</span>
        )}
        {t("投完一份点「已提交，下一个」。", "After each one, press \"Submitted, next\".")}
      </p>
      {said}
    </div>
  );
}

/** One job of the list below. While it is in the open batch, the card above shows it instead. */
export function ListRow({ id, children }: { id: number; children: React.ReactNode }) {
  const { batch } = useBatch();
  if (batch.active && batch.items.some((i) => i.card_id === id)) return null;
  return <li data-list-row={id}>{children}</li>;
}
