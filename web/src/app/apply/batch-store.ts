"use client";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useSyncExternalStore } from "react";
import { fillStopOf, parseQueue, readState, NO_BATCH, type Batch, type BatchReply, type FillStop } from "./batch-core";

// The page's side of a batch: one copy of the state the extension last told us, shared by everything on the page that
// shows it (the card, the list's rows, a job's own buttons). The state lives in the extension; nothing is saved here.

type Snap = {
  batch: Batch;
  /** the extension has answered at least once, or did not answer in time: only then may a new batch be started */
  known: boolean;
};
const START: Snap = { batch: NO_BATCH, known: false };
let snap = START;
const listeners = new Set<() => void>();
const set = (next: Snap) => { snap = next; listeners.forEach((f) => f()); };

type MessageType = "batch-start" | "batch-add" | "batch-get" | "batch-focus" | "batch-end" | "batch-mark" | "revoke";
/** A message to the extension, through its script on this page (extension/site.js). Without the extension nobody reads it. */
export function tell(type: MessageType, payload?: unknown) {
  window.postMessage({ source: "jh-page", type, ...(payload === undefined ? {} : { payload }) }, location.origin);
}

/** Tell the extension that the user marked a job applied (or took it back), so its batch shows the same. Call it only
 *  after the server saved the change: a mark that did not save must not reach the extension. */
export function tellMark(cardId: number, applied: boolean) {
  tell("batch-mark", { card_id: cardId, applied });
}

/** The packs of these jobs, for the extension. Each carries issued_at: the moment they were asked for, taken before the
 *  first request leaves and the same for all, so the extension can refuse packs asked for before the user took the
 *  permission back. refused: the server's reason when nothing may be handed over at all; a job that only failed by
 *  itself is missing from packs. */
export async function getPacks(ids: number[]): Promise<{ packs: Record<string, unknown>[]; refused: "" | "fill_not_allowed" | "header_missing"; stopped?: FillStop }> {
  const issued_at = Date.now();
  const packs: Record<string, unknown>[] = [];
  for (const id of ids) {
    try {
      const r = await fetch(`/api/cards/${id}/handoff`);
      const j = await r.json().catch(() => null);
      if (r.ok && j) packs.push({ ...j, issued_at });
      else if (j?.error === "fill_not_allowed" || j?.error === "header_missing") {
        if (j.error === "fill_not_allowed") tell("revoke");
        return { packs, refused: j.error };
      } else if (j?.error === "ai_stopped") {
        // all AI, or all form filling, is stopped: no job of the batch would get through (one stopped job alone is just left out)
        return { packs: [], refused: "", stopped: (await whichStop(j)) ?? undefined };
      }
    } catch { /* this one is not handed over */ }
  }
  return { packs, refused: "" };
}

/** The app answered "AI is stopped" (403 ai_stopped, or card_stopped for one job): which stop, read from the guard's state. null: the
 *  answer is something else. The state is asked only then, so an ordinary click asks nothing more. */
async function whichStop(body: unknown, ms = 2000): Promise<FillStop | null> {
  if (!fillStopOf(body, null)) return null;
  const state = await fetch("/api/guard/state", { cache: "no-store", signal: AbortSignal.timeout(Math.max(1, ms)) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  return fillStopOf(body, state);
}

/** A FillStop instead of a word: AI is stopped, so the app did not get as far as the permission. Nothing is cleared in the extension by
 *  that (it asks the app itself and stops what it holds). */
export type Allowed = "yes" | "no" | "unsure" | FillStop;
/** Does the user still allow filling? They may have changed it in another tab, or in another browser, where this extension
 *  cannot hear it. It asks for the pack of no job (0): the server looks at the permission before anything else (403), then
 *  finds no such job (404), so this is quick, makes no PDF and records nothing. "no" makes the extension drop the packs
 *  it still holds. "unsure" (no answer in time, no connection, an error) clears nothing, because "revoke" also ends an
 *  open batch and stops every open form: the caller then just does not open anything. */
export async function askAllowed(ms = 3000): Promise<Allowed> {
  // ms is for the whole question, the second reading (which stop) included: a caller that opens a tab afterwards has only
  // the few seconds Chrome allows after a click
  const end = Date.now() + ms;
  try {
    const r = await fetch("/api/cards/0/handoff", { signal: AbortSignal.timeout(ms) });
    const j = await r.json().catch(() => null);
    if (j?.error === "fill_not_allowed") { tell("revoke"); return "no"; }
    if (r.status === 403) { const s = await whichStop(j, Math.min(2000, end - Date.now())); if (s) return s; }
    return r.ok || r.status === 404 ? "yes" : "unsure";
  } catch {
    return "unsure";
  }
}

/** Once when a page with "自动申请" or "打开链接" opens: wake up the address both ask on a click. The app prepares it the first
 *  time it is asked after a start, which can take longer than a click may wait. It asks for the pack of no job (as askAllowed
 *  does), gives nothing to the extension and does nothing with the answer. */
export function useWarmUp() {
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    fetch("/api/cards/0/handoff?warm=1").catch(() => {});
  }, []);
}

// Several parts of a page may ask at the same moment, when the user comes back to it: one question answers them all.
let backAsk: Promise<Allowed> | null = null;
const askOnce = () => (backAsk ??= askAllowed().finally(() => { backAsk = null; }));

/** While `on`: each time the user comes back to this page, ask what is allowed now and draw the page again (the extension
 *  may also have recorded an application meanwhile). Without an answer the page stays as it is. */
export function useBackCheck(on: boolean, answered: (x: "yes" | "no") => void) {
  const router = useRouter();
  const said = useEffectEvent(answered);
  useEffect(() => {
    if (!on) return;
    let asking = false;   // the browser sends both events at once
    const back = async () => {
      if (document.hidden || asking) return;
      asking = true;
      const x = await askOnce();
      asking = false;
      // no answer about the permission (AI is stopped, or the app did not say): the page stays as it is
      if (x !== "yes" && x !== "no") return;
      said(x);
      router.refresh();
    };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => { window.removeEventListener("focus", back); document.removeEventListener("visibilitychange", back); };
  }, [on, router]);
}

/** unsure: the server did not say whether filling is still allowed. failed: it is allowed, but the pack did not get there. */
export type HandedOver = "ready" | "failed" | "not_allowed" | "unsure" | FillStop;
/** Hand one job's pack to the extension and wait for its word. The server and the extension each refuse when the user
 *  no longer allows filling ("not_allowed"). The permission may have been taken back where this extension could not hear
 *  it (another browser), so a refusal by the server is passed on: the extension then drops the packs it still holds.
 *  issued_at: as in getPacks, taken before the request leaves.
 *  by: the moment (Date.now()) all of it has to be over. The app gets up to 3 seconds of that; then the request is stopped
 *  ("unsure") and an answer that comes later is never read, so it gives nothing to the extension. The extension gets what is
 *  left, half a second at least and 2.5 at most. */
export async function handOver(id: number, by: number): Promise<HandedOver> {
  const issued_at = Date.now();
  try {
    const r = await fetch(`/api/cards/${id}/handoff`, { signal: AbortSignal.timeout(Math.max(0, Math.min(3000, by - issued_at - 500))) });
    const payload = await r.json().catch(() => null);
    if (payload?.error === "fill_not_allowed") { tell("revoke"); return "not_allowed"; }
    // AI is stopped (everything, all form filling, or this job): said as that, not as "could not confirm"
    if (r.status === 403) { const s = await whichStop(payload); if (s) return s; }
    // the server looks at the permission first: "no form" and "no name in the header" are said only when it is given
    if (r.status === 404 || r.status === 409) return "failed";
    if (!r.ok || !payload) return "unsure";
    return await new Promise((done) => {
      const stop = (x: HandedOver) => { window.removeEventListener("message", hear); window.clearTimeout(timer); done(x); };
      const hear = (e: MessageEvent) => {
        if (e.source !== window || e.origin !== location.origin || e.data?.source !== "jh-ext" || e.data.type !== "handoff-ok") return;
        stop(e.data.ok ? "ready" : e.data.reason === "revoked" ? "not_allowed" : "failed");
      };
      const timer = window.setTimeout(() => stop("failed"), Math.max(0, Math.min(2500, by - Date.now())));
      window.addEventListener("message", hear);
      window.postMessage({ source: "jh-page", type: "handoff", payload: { ...payload, issued_at } }, location.origin);
    });
  } catch {
    return "unsure";
  }
}

let unanswered = 0;
function onMessage(e: MessageEvent) {
  if (e.source !== window || e.origin !== location.origin) return;
  const r = readState(e.data);
  if (!r) return;
  unanswered = 0;
  // a request that failed says nothing about the batch that is there ("start" refused, the extension restarting)
  if (!r.ok && !r.batch.active) { if (!snap.known) set({ ...snap, known: true }); return; }
  set({ batch: r.batch, known: true });
}

/** Send a message and wait for its own answer; null when none comes. */
export function askExt(type: "batch-start" | "batch-add" | "batch-focus" | "batch-end", payload?: unknown, ms = 8000): Promise<BatchReply | null> {
  return new Promise((done) => {
    const stop = (r: BatchReply | null) => { window.removeEventListener("message", hear); window.clearTimeout(timer); done(r); };
    // "batch-add" is answered like "batch-start" (a batch-state); when there was no batch, the extension may say it as a start
    const answers = type === "batch-add" ? ["add", "start"] : [type.slice("batch-".length)];
    const hear = (e: MessageEvent) => {
      if (e.source !== window || e.origin !== location.origin) return;
      const r = readState(e.data);
      if (r && answers.includes(r.for)) stop(r);
    };
    const timer = window.setTimeout(() => stop(null), ms);
    window.addEventListener("message", hear);
    tell(type, payload);
  });
}

// The queue: the jobs of a "Start auto-fill" that have not been handed to the extension yet (job numbers, in order). It is kept in this
// tab's sessionStorage, so reloading the page goes on where it was; closing the tab drops it. Nothing in it is personal.
const QUEUE_KEY = "oj-apply-queue";
const NO_QUEUE: number[] = [];
let queued: number[] | null = null;
const queueListeners = new Set<() => void>();
function readQueue(): number[] {
  if (queued) return queued;
  let ids = NO_QUEUE;
  try { const got = parseQueue(sessionStorage.getItem(QUEUE_KEY)); if (got.length) ids = got; } catch { /* no storage: the queue lives until the page closes */ }
  return (queued = ids);
}
/** The queue right now (outside a render). */
export const getQueue = (): number[] => readQueue();
/** Replace the queue (an empty list clears it). */
export function setQueue(ids: number[]) {
  queued = ids.length ? ids : NO_QUEUE;
  try { if (ids.length) sessionStorage.setItem(QUEUE_KEY, JSON.stringify(ids)); else sessionStorage.removeItem(QUEUE_KEY); } catch { /* ignore */ }
  queueListeners.forEach((f) => f());
}
/** The queue as it is now; empty on the server and until the page has loaded. */
export const useQueue = (): number[] => useSyncExternalStore((f) => { queueListeners.add(f); return () => { queueListeners.delete(f); }; }, readQueue, () => NO_QUEUE);

const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
/** The batch as last heard. Reading only: one component on the page also calls useBatchLink. */
export const useBatch = () => useSyncExternalStore(subscribe, () => snap, () => START);

/** Listens to the extension while `on`, asks for the state once, and keeps asking every two seconds while a batch is
 *  open, also when this page is in the background: those questions are how the extension notices a form that got stuck. */
export function useBatchLink(on: boolean) {
  const active = useBatch().batch.active;
  useEffect(() => {
    if (!on) return;
    window.addEventListener("message", onMessage);
    tell("batch-get");
    const late = window.setTimeout(() => { if (!snap.known) set({ ...snap, known: true }); }, 1500);
    return () => { window.removeEventListener("message", onMessage); window.clearTimeout(late); unanswered = 0; set(START); };
  }, [on]);
  useEffect(() => {
    if (!on || !active) return;
    const h = window.setInterval(() => {
      // the extension was turned off or reloaded: its last word is not shown for ever
      if (++unanswered > 5) { set({ batch: NO_BATCH, known: true }); return; }
      tell("batch-get");
    }, 2000);
    return () => window.clearInterval(h);
  }, [on, active]);
}
