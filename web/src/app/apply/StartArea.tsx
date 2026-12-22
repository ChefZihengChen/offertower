"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { dismissInterrupted, resumeAi, stopAi } from "@/components/guard-client";
import { clock, onwardFillText } from "@/components/guard-text";
import { aiLogLink, batchCutLead, batchCutText, fillStopped, pausedFillText } from "@/components/stage-text";
import { box, btn, link } from "@/components/ui";
import { refreshGuard, useGuardState } from "@/components/useGuardState";
import type { ApplyAuth } from "@/lib/apply-auth";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText, send } from "@/lib/labels";
import { toastApplied } from "./applied-undo";
import { allSent, canBatch, canQueue, cleanQueue, fillStopOver, isSent, liningText, MAX_BATCH, nextOf, planOf, queuedText, resumeFirstText, roomKey, rowActions, rowText, startWords, stuckText, unsureText, withPause, type BatchItem, type FillStop, type ReadyJob, type RowAction } from "./batch-core";
import { askAllowed, askExt, getPacks, getQueue, setQueue, tell, tellMark, useBackCheck, useBatch, useBatchLink, useQueue, useWarmUp } from "./batch-store";
import { CutList } from "./CutList";
import { useExtensionVersion } from "./ExtensionNote";

export type JobName = { company: string; title: string; applied: boolean };
/** left: the jobs that were not handed over, each shown with its company and the way to its own page
 *  about: the note is about what the user allows (not any more, or it could not be confirmed), or about AI being stopped: it goes
 *  when the app says filling is allowed again. "paused" / "resumed" (with card): the one job's pause, or its resume, said by the row: only the
 *  latest is shown, and "paused" goes when the guard no longer holds that job paused */
/** stop, cards: a note about AI being stopped is worded when it is drawn, so that the time (and the one job's name) come from
 *  the guard's newest answer */
type Note = { tone: "bad" | "ok"; about?: "denied" | "unsure" | "stopped" | "paused" | "resumed"; card?: number; text: string; link?: { href: string; text: string }; left?: { id: number; name: string }[]; stop?: FillStop; cards?: number[] };

const BTN = btn.primary;
const SMALL = btn.secondarySm;

/** The title of the finished jobs, with the two ways to go through several of them, and under it the batch that is open.
 *  With form filling allowed and an extension that can do it, "Start auto-fill" lines up every job and keeps up to five forms open (the
 *  rest wait in a queue the page keeps, and are handed over as places free up); an older extension takes the first five only. "One at a
 *  time" goes from job page to job page and needs nothing. Submit is always the user's own click, on the company's page. */
export function StartArea({ locale, auth, noHeader, ready, names }: {
  locale: Locale; auth: ApplyAuth; noHeader: boolean; ready: ReadyJob[];
  /** company, title and whether it is recorded as applied, for every job a batch may hold (applied ones too) */
  names: Record<number, JobName>;
}) {
  const t = tFor(locale);
  const router = useRouter();
  const version = useExtensionVersion();
  const on = auth === "fill" && canBatch(version);
  useWarmUp();
  useBatchLink(on);
  const { batch, known } = useBatch();
  const [busy, setBusy] = useState(false);
  const [resuming, setResuming] = useState<number | null>(null);   // the row whose "Resume" was pressed: it says so at once ("Resuming…") until the app has answered
  const [note, setNote] = useState<Note | null>(null);
  const asking = useRef(false);   // one question at a time, without greying the buttons for a moment on every click
  // the guard's own word on which jobs' form filling is paused (the rows follow it, whoever paused or resumed: this page, the yellow bar,
  // another tab, the user's AI); null until it has answered once
  const guard = useGuardState();
  const pausedIds = new Set((guard?.stoppedItems ?? []).filter((x) => x.kind === "fill" && x.card !== null).map((x) => x.card as number));
  const pausedOf = (id: number): boolean | null => (guard ? pausedIds.has(id) : null);
  const over = fillStopOver(guard);   // all AI, or all form filling, is stopped: a single job's "Resume" would change nothing the user can see
  // a pause said earlier is not said any more once that job is not paused: one note at a time, the latest
  if (note?.about === "paused" && guard && !pausedIds.has(note.card ?? -1)) setNote(null);
  if (note?.about === "resumed" && pausedIds.has(note.card ?? -1)) setNote(null);   // paused again since
  const inBatch = new Set(batch.active ? batch.items.map((i) => i.card_id) : []);
  const plan = planOf({ auth, version, noHeader, ready: ready.filter((j) => !inBatch.has(j.id)) });
  const isApplied = (id: number) => names[id]?.applied ?? false;

  // forms are not to be filled: whatever the extension may still hold from before is cleared
  const revoke = auth !== "fill" && !!version;
  useEffect(() => { if (revoke) tell("revoke"); }, [revoke]);
  useEffect(() => { if (auth !== "fill") setQueue([]); }, [auth]);

  const deniedNote = (): Note => ({ tone: "bad", about: "denied", text: errorText(locale, "fill_not_allowed"), link: { href: "/settings#apply-auth", text: t("改授权 →", "Change it →") } });
  // AI is stopped (everything, all form filling, a job): which, and where to resume, in the stop's own words; not "could not confirm"
  // cards: the jobs that were being handed over, to name the one that is paused on its own
  const stoppedNote = (s: FillStop, cards: number[] = []): Note => ({ tone: "bad", about: "stopped", text: "", stop: s, cards, link: aiLogLink(t) });
  /** "Company · Title" (the page's `company` is the title when the job has no company). */
  const fullName = (id: number) => {
    const n = names[id];
    return n ? [n.company, n.title === n.company ? "" : n.title].filter(Boolean).join(" · ") || `#${id}` : `#${id}`;
  };
  const at = (iso: string | null | undefined) => clock(locale, iso, guard?.timeZone);
  /** The form filling stop the guard holds for this job (null: for all form filling). */
  const fillItem = (card: number | null) => (guard?.stoppedItems ?? []).find((x) => x.card === card && (x.kind === "fill" || x.kind === null));
  const noteText = (n: Note): string => {
    if (n.stop) {
      const s = n.stop, held = s.level === "job" ? (n.cards ?? []).filter((id) => fillItem(id)) : [];
      const one = held.length === 1 ? held[0] : null;
      const time = at(s.level === "all" ? guard?.stoppedAt : s.level === "kind" ? fillItem(null)?.at : one === null ? null : fillItem(one)?.at);
      return fillStopped(t, s, { time, job: one === null ? undefined : fullName(one) }).text;
    }
    if (n.about === "paused" && n.card !== undefined) return pausedFillText(t, fullName(n.card), "row", at(fillItem(n.card)?.at));
    return n.text;
  };
  const headerNote = (): Note => ({ tone: "bad", text: t("简历抬头还缺姓名或邮箱，插件没法填。", "Your resume header has no name or email yet, so forms cannot be filled."),
    link: { href: "/profile#header", text: t("去填 →", "Fill it in →") } });

  // Lining up: "Start auto-fill" hands the first five to the extension at once (batch-start), then every other job one by one (batch-add): the
  // extension keeps them and opens five forms at a time by itself, so the page may be closed afterwards. A job the extension had no room for
  // (it answers "too_many") waits in the queue (sessionStorage); it is tried again when something in the batch changes, while this page is open.
  // The queue is cleared when the permission is taken back, when AI is stopped, or when the batch is over; a job marked applied or whose own AI is
  // paused is skipped.
  const queue = useQueue();
  const handing = useRef(false);
  const lastRoom = useRef("");
  const [lining, setLining] = useState<{ total: number } | null>(null);   // jobs are still being handed over, one after another
  type Lined = { added: number[]; failed: number[]; fatal: Note | null };
  /** Hand these jobs to the open batch in order; each leaves the queue once the extension took it (or failed). Stops at "too_many": the rest stay queued. */
  async function lineUp(ids: number[]): Promise<Lined> {
    const out: Lined = { added: [], failed: [], fatal: null };
    for (const id of ids) {
      const got = await getPacks([id]);
      if (got.stopped) { out.fatal = stoppedNote(got.stopped, [id]); break; }
      if (got.refused) { out.fatal = got.refused === "fill_not_allowed" ? deniedNote() : headerNote(); break; }
      const r = got.packs.length ? await askExt("batch-add", { packs: got.packs }, 10000) : null;
      if (r?.rejected.some((x) => x.reason === "revoked")) { out.fatal = deniedNote(); break; }
      if (r?.rejected.some((x) => x.reason === "too_many")) break;
      (r?.ok && r.batch.items.some((i) => i.card_id === id) ? out.added : out.failed).push(id);
      setQueue(getQueue().filter((x) => x !== id));
    }
    return out;
  }
  /** What to say and do after lineUp: a refusal ends the queue; jobs that could not be handed over are listed; the opened ones count as opened. */
  async function lined(res: Lined) {
    if (res.fatal) { setQueue([]); setNote(res.fatal); }
    else if (res.failed.length) setNote({ tone: "bad", text: t(`下面这 ${res.failed.length} 份没交给插件，要你自己填：`, `${res.failed.length === 1 ? "This one" : `These ${res.failed.length}`} could not be handed to the extension, so please fill ${res.failed.length === 1 ? "it" : "them"} in yourself:`),
      left: res.failed.map((id) => ({ id, name: names[id]?.company ?? `#${id}` })) });
    await Promise.all(res.added.map((id) => send(`/api/cards/${id}`, { action: "apply_click" })));
    router.refresh();
  }
  const refill = useEffectEvent(async () => {
    if (!queue.length || handing.current || busy || !known) return;
    const fillAll = guard?.stopped ? "all" : (guard?.stoppedItems ?? []).some((x) => x.card === null && (x.kind === "fill" || x.kind === null)) ? "kind" : null;
    if (fillAll) { setQueue([]); return setNote(stoppedNote({ level: fillAll, by: guard?.stopped ? (guard.stoppedBy === "unreadable" ? "unreadable" : guard.stoppedBy === "ai" ? "ai" : "web") : "web" })); }
    if (!on || !canQueue(version)) return;
    if (!batch.active) { setQueue([]); return; }   // the batch was ended (or the extension forgot it): nothing is added to a batch that is not there
    const { live, drop } = cleanQueue({ queue, items: batch.items, ready, applied: isApplied, paused: (id) => pausedIds.has(id) });
    if (drop.length) setQueue(live);
    // tried again only when something in the batch changed (a form sent, marked, closed ...), not on every look
    const room = roomKey(batch.items, isApplied);
    if (!live.length || room === lastRoom.current) return;
    lastRoom.current = room;
    handing.current = true;
    try { await lined(await lineUp(live)); } finally { handing.current = false; }
  });
  // (a moment later, not inside the render's own effect: what refill says on the page is said on its own turn)
  useEffect(() => { const h = window.setTimeout(() => void refill(), 0); return () => window.clearTimeout(h); }, [queue, batch, known, busy, guard, ready]);
  // the extension recorded an application: the list and the day's counter follow
  const submitted = batch.items.filter((i) => i.state === "submitted").length;
  useEffect(() => { if (submitted) router.refresh(); }, [submitted, router]);

  const first = ready.find((j) => !inBatch.has(j.id)) ?? ready[0];
  const oneByOne = first ? `/apply/${first.id}?q=1` : "/apply";

  async function start(all: number[]) {
    setBusy(true);
    setNote(null);
    // an extension that can queue gets the first five now (the forms open at once) and then all the others, one by one; an older one only ever gets what plan gave it
    const queueRest = canQueue(version) ? all.slice(MAX_BATCH) : [];
    const ids = queueRest.length ? all.slice(0, MAX_BATCH) : all;
    lastRoom.current = "";
    setQueue([]);
    const got = await getPacks(ids), packs = got.packs;
    let refused = got.refused;
    const r = !refused && packs.length ? await askExt("batch-start", { packs }, 10000) : null;
    if (r?.rejected.some((x) => x.reason === "revoked")) refused = "fill_not_allowed";
    const opened = r?.ok ? r.batch.items.map((i) => i.card_id) : [];
    const more = opened.length > 0 && queueRest.length > 0 && !got.stopped && !refused;
    if (more) { setQueue(queueRest); handing.current = true; setLining({ total: all.length }); }
    setBusy(false);
    // each form that was opened counts as "opened the application", so tomorrow's question can ask about it
    const clicks = Promise.all(opened.map((id) => send(`/api/cards/${id}`, { action: "apply_click" })));
    if (got.stopped) setNote(stoppedNote(got.stopped, ids));
    else if (refused === "fill_not_allowed") setNote(deniedNote());
    else if (refused) setNote(headerNote());
    else if (!opened.length) setNote({ tone: "bad", text: t("没能交给插件。请再点一次，或者", "Could not hand over to the extension. Try again, or"), link: { href: oneByOne, text: t("一份一份来 →", "go one at a time →") } });
    else if (opened.length < ids.length) {
      const k = opened.length, left = ids.filter((id) => !opened.includes(id)), m = left.length;
      setNote({ tone: "bad", text: t(`打开了 ${k} 份，下面这 ${m} 份没交成，要你自己填：`, `Opened ${k}. ${m === 1 ? "This one" : `These ${m}`} could not be handed over, so please fill ${m === 1 ? "it" : "them"} in yourself:`),
        left: left.map((id) => ({ id, name: names[id]?.company ?? `#${id}` })) });
    }
    await clicks;
    if (more) {
      try { await lined(await lineUp(queueRest)); } finally { handing.current = false; setLining(null); }
    }
    router.refresh();
  }
  // the user comes back to this page: what they allow may have changed elsewhere
  useBackCheck(!!version, (x) => {
    if (x === "yes") setNote((n) => (n?.about ? null : n));
    else if (auth === "fill") { setQueue([]); setNote(deniedNote()); }   // it was allowed when this page was drawn: say why the batch is gone
  });

  async function act(a: RowAction, i: BatchItem) {
    if (a === "focus" || a === "look" || a === "reopen") {
      if (asking.current) return;
      // the extension fills what it opens, and a form it switches to: only while that is still allowed
      asking.current = true;
      const may = await askAllowed();
      asking.current = false;
      if (may === "no") { setNote(deniedNote()); return router.refresh(); }
      if (may === "unsure") return setNote({ tone: "bad", about: "unsure", text: unsureText(t) });
      if (typeof may === "object") return setNote(stoppedNote(may, [i.card_id]));
      setNote(null);
      const r = await askExt("batch-focus", { card_id: i.card_id });
      if (!r?.ok) setNote({ tone: "bad", text: t("没能切过去，请再点一次。", "Could not switch to it. Please try again.") });
    } else if (a === "pause") {
      // only this job's form filling (anyone may pause: no token); the extension freezes this one form within a second, and the
      // row then reads "stopped" like any row whose AI was stopped
      setBusy(true);
      setNote(null);
      const r = await stopAi({ kind: "fill", card: i.card_id });
      await refreshGuard();   // (the row follows the guard: it must have heard before the note is said)
      setBusy(false);
      setNote(r.ok ? { tone: "ok", about: "paused", card: i.card_id, text: "", link: aiLogLink(t) }
        : { tone: "bad", text: t("没暂停成，请再点一次。", "Could not pause it. Please try again.") });
    } else if (a === "resume") {
      // lets this job's form filling go on (the same resume as the yellow bar's); the form that was open does not go on by itself
      setBusy(true);
      setResuming(i.card_id);
      setNote(null);
      const r = await resumeAi({ kind: "fill", card: i.card_id });
      await refreshGuard();
      setBusy(false);
      setResuming(null);
      setNote(r.ok ? { tone: "ok", about: "resumed", card: i.card_id, text: onwardFillText(t, names[i.card_id]?.company ?? `#${i.card_id}`), link: { href: `/apply/${i.card_id}`, text: t("看材料 →", "See materials →") } }
        : { tone: "bad", text: t("没继续成，请再点一次。", "Not resumed. Please try again.") });
    } else if (a === "mark" || a === "undo") {
      setNote(null);
      setBusy(true);
      const r = await send(`/api/cards/${i.card_id}`, { action: a === "mark" ? "applied" : "unapplied" });
      setBusy(false);
      if (!r.ok) setNote({ tone: "bad", text: errorText(locale, r.code) });
      else {
        tellMark(i.card_id, a === "mark");   // saved: now the extension's batch says the same
        if (a === "mark") toastApplied(t, locale, { name: names[i.card_id]?.company || names[i.card_id]?.title || `#${i.card_id}`, cardId: i.card_id, after: () => router.refresh() });   // 5 seconds, Undo puts it all back
      }
      router.refresh();
    }
  }
  async function end() {
    setQueue([]);   // ending the batch ends the line of jobs waiting for it too
    const r = await askExt("batch-end");
    if (!r || r.batch.active) return setNote({ tone: "bad", text: t("没能结束这一批，请再点一次。", "The batch could not be ended. Please try again.") });
    setNote({ tone: "ok", text: t("已结束。打开的标签页不会关。", "Ended. Open tabs stay open.") });
    router.refresh();
  }

  const said = note && (
    <div role={note.tone === "bad" ? "alert" : "status"} data-batch-note className={`mt-2 text-sm ${note.tone === "bad" ? "text-amber-800" : "text-slate-600"}`}>
      {noteText(note)}{note.link && <>{" "}<Link href={note.link.href} className="underline">{note.link.text}</Link></>}
      {note.left && (
        <ul className="mt-1 space-y-1">
          {note.left.map((x) => <li key={x.id} className="break-words"><b className="font-medium">{x.name}</b>{" "}<Link href={`/apply/${x.id}`} className="underline">{t("自己填 →", "Fill it in yourself →")}</Link></li>)}
        </ul>
      )}
    </div>
  );
  // a job taken off the list meanwhile is out of the card too (the extension does not know it was removed)
  // (a form whose job the guard holds paused reads "stopped" at once, whatever the extension last said)
  const items = batch.items.filter((i) => names[i.card_id]).map((i) => withPause(i, pausedIds.has(i.card_id)));
  const open = on && batch.active && items.length > 0;
  // "Stop all AI" while forms were open: the extension drops its packs and the batch card vanishes with them. The guard keeps what was cut
  // off (interrupted, kind "fill", the job's card: it survives a reload, and a resume) until the form is handed over again or the user closes
  // the line. It is said where the card was, and the same lines are in the header's list. Not for a job that is in an open batch again.
  const inOpen = new Set(open ? items.map((i) => i.card_id) : []);
  const cutForms = (guard?.interrupted ?? []).filter((c) => c.kind === "fill" && c.card !== null && !inOpen.has(c.card));
  const [closing, setClosing] = useState(false);
  async function closeCut() {
    setClosing(true);
    await Promise.all(cutForms.map((c) => dismissInterrupted({ kind: "fill", card: c.card })));
    await refreshGuard();
    setClosing(false);
    // the box and its button are gone: the focus goes to the heading above it, not back to the top of the page
    const heading = document.getElementById("ready-title") ?? document.querySelector("h1");
    heading?.setAttribute("tabindex", "-1");
    heading?.focus();
  }
  let card: React.ReactNode = null;
  if (open) {
    const k = items.length;
    const sent = items.filter((i) => isSent(i, isApplied(i.card_id))).length;
    const done = allSent(items, isApplied) && !queue.length && !lining;   // (jobs still being lined up or queued are the next ones: not done)
    // the whole batch: what the extension holds plus what is still to be handed over (while handing over, the number the click started with: it does not jump)
    const whole = lining ? Math.max(lining.total, k) : k + queue.length;
    const next = nextOf(items, isApplied);
    const nameOf = (id: number) => names[id]?.company ?? `#${id}`;
    const words: Record<RowAction, string> = { focus: t("切过去", "Switch to it"), look: t("切过去看看", "Take a look"), reopen: t("重新打开", "Reopen"),
      self: t("自己填 →", "Fill it in yourself →"), job: t("看材料 →", "See materials →"), mark: t("我已投", "I applied"), undo: t("撤销", "Undo"), pause: t("暂停", "Pause"), resume: t("继续", "Resume") };
    card = (
      <section data-batch aria-label={t("这一批", "This batch")} className="mt-3 rounded-lg border border-blue-200 bg-blue-50/50">
        <h2 className="px-4 pt-3 text-sm font-semibold" aria-live="polite">{t(`这一批：已提交 ${sent} / ${whole}`, `This batch: ${sent} of ${whole} submitted`)}</h2>
        {lining ? <p data-batch-lining role="status" className="px-4 text-xs text-slate-600">{liningText(t, Math.min(k, lining.total), lining.total)}</p>
          : queue.length > 0 && <p data-batch-queued className="px-4 text-xs text-slate-600">{queuedText(t, queue.length)}</p>}
        <ul className="mt-2 divide-y divide-blue-100 border-y border-blue-100 bg-white">
          {items.map((i) => {
            const applied = isApplied(i.card_id);
            const ok = isSent(i, applied);
            const bad = !ok && (i.state === "no_form" || i.state === "timeout" || i.state === "closed" || i.state === "stopped" || (i.state === "filled" && !i.filled));
            return (
              <li key={i.card_id} data-batch-row={i.card_id} data-state={i.state} className="px-4 py-2.5 sm:flex sm:items-center sm:gap-4">
                <div className="min-w-0 sm:flex-1">
                  <p className="text-sm font-medium break-words">{nameOf(i.card_id)}</p>
                  {names[i.card_id] && <p className="text-sm break-words text-slate-600 sm:truncate">{names[i.card_id].title}</p>}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 sm:mt-0 sm:max-w-[60%] sm:justify-end">
                  <span data-batch-text className={`text-sm ${ok ? "text-emerald-700" : bad ? "text-amber-800" : "text-slate-700"}`}>{bad && <span aria-hidden>! </span>}{rowText(t, i, applied, pausedOf(i.card_id))}</span>
                  {over && pausedIds.has(i.card_id) && !applied && i.state === "stopped" && <span data-resume-first className="text-sm text-amber-800">{resumeFirstText(t, over)}</span>}
                  {rowActions(i, applied, pausedIds.has(i.card_id), !!over).map((a) => a === "self" || a === "job"
                    ? <Link key={a} href={`/apply/${i.card_id}`} data-act={a} aria-label={`${words[a]}${t("：", ": ")}${nameOf(i.card_id)}`} className={`inline-flex min-h-10 items-center text-sm sm:min-h-8 ${link}`}>{words[a]}</Link>
                    : <button key={a} type="button" data-act={a} disabled={busy} aria-busy={(a === "resume" && resuming === i.card_id) || undefined} onClick={() => act(a, i)} aria-label={`${words[a]}${t("：", ": ")}${nameOf(i.card_id)}`}
                        className={a === "mark" || a === "undo" ? `min-h-10 text-sm sm:min-h-8 ${btn.text}` : SMALL}>{a === "resume" && resuming === i.card_id ? t("正在继续…", "Resuming…") : words[a]}</button>)}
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
              {plan.mode === "batch" && <button type="button" data-batch-more disabled={busy} onClick={() => start(plan.ids)} className={BTN}>{busy ? t("正在交给插件…", "Handing over…") : t(`接着自动申请（共 ${plan.total} 份）→`, `Continue auto-fill (${plan.total} job${plan.total === 1 ? "" : "s"}) →`)}</button>}
            </>
          ) : next ? (
            <button type="button" data-batch-continue onClick={() => act("focus", next)} className={BTN}>{t(`下一份：${nameOf(next.card_id)} →`, `Next: ${nameOf(next.card_id)} →`)}</button>
          ) : queue.length || lining ? (
            <p className="w-full text-sm text-slate-700" role="status">{t("下一份马上自动打开。", "The next one opens by itself in a moment.")}</p>
          ) : (
            <p className="w-full text-sm text-slate-700" role="status">{stuckText(t, items, isApplied, pausedOf)}</p>
          )}
          {/* nothing left to continue with: ending the batch is the main button */}
          <button type="button" data-batch-end onClick={end} className={done || next ? `min-h-10 text-sm sm:min-h-8 ${btn.text}` : BTN}>{done ? t("收起", "Close") : t("结束这一批", "End this batch")}</button>
          {next && <p className="w-full text-xs text-slate-600">{t("黄色的题请核对，Submit 由你自己点。", "Check the questions in yellow. You click Submit yourself.")}</p>}
        </div>
        {said && <div className="px-4 pb-3">{said}</div>}
      </section>
    );
  }

  const waits = ready.filter((j) => !inBatch.has(j.id)).length;
  return (
    <>
      {waits > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h2 id="ready-title" className="text-base font-semibold">{t(`写好了，可以投（${waits}）`, `Ready to send (${waits})`)}</h2>
          {/* with one job its own buttons are enough; what is in the way of filling forms is said when "自动申请" is pressed */}
          {waits > 1 && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:ml-auto">
              {!open && plan.mode === "batch" && plan.total > 1 && (
                <button type="button" data-start-batch disabled={busy || !known} aria-busy={busy} onClick={() => start(plan.ids)} className={btn.secondarySm}>{busy ? t("正在交给插件…", "Handing over…")
                  : startWords(t, plan.total, plan.ids.length, canQueue(version)).button}</button>
              )}
              <Link href={oneByOne} data-one-by-one className={`inline-flex min-h-10 items-center text-sm sm:min-h-8 ${link}`}>{t("一份一份来", "One at a time")}</Link>
            </div>
          )}
          {waits > 1 && !open && plan.mode === "batch" && plan.total > 1 && startWords(t, plan.total, plan.ids.length, canQueue(version)).note
            && <p data-start-note className="w-full text-xs text-slate-600">{startWords(t, plan.total, plan.ids.length, canQueue(version)).note}</p>}
          {auth === "fill"
            ? <p className="w-full text-sm text-slate-600">{t("【自动申请】由插件填表、附上定制简历，Submit 你自己点。", "\"Auto-fill application\" fills the form and attaches your tailored resume. You click Submit.")}</p>
            : <p data-materials-only className="w-full text-sm text-slate-600">{t("没有自动申请：打开链接，照着材料页的简历和答案自己填，Submit 你自己点。想让插件代填，去「设置」里改投递授权。", "No auto-fill: open the link and fill the form in yourself from the resume and answers. You click Submit. To let the extension fill forms, change what you allow in Settings.")}</p>}
        </div>
      )}
      {cutForms.length > 0 && (
        <section data-batch-cut aria-label={t("被打断的申请表", "Forms that were cut off")} role="status" className={`mt-3 ${box.attention}`}>
          <p>{batchCutLead(t, cutForms.length)}</p>
          <CutList locale={locale} rows={cutForms.map((c) => ({ card: c.card as number, at: c.at, company: c.company, title: c.title }))} timeZone={guard?.timeZone} />
          <p className="mt-2">{batchCutText(t, cutForms.length, !!guard?.stopped)}</p>
          <button type="button" data-cut-got-it disabled={closing} onClick={() => void closeCut()} className={`mt-2 min-h-10 text-sm sm:min-h-8 ${btn.text}`}>{t("知道了", "Got it")}</button>
        </section>
      )}
      {open ? card : said}
    </>
  );
}

/** One job of the list below. While it is in the open batch, the card above shows it instead. */
export function ListRow({ id, children }: { id: number; children: React.ReactNode }) {
  const { batch } = useBatch();
  if (batch.active && batch.items.some((i) => i.card_id === id)) return null;
  return <li id={`job-${id}`} data-list-row={id} className="scroll-mt-20">{children}</li>;
}
