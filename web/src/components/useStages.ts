"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import { replyErrorText, type Reply } from "@/lib/labels";
import type { Auto, Stage } from "@/lib/queue";
import type { Quota } from "@/lib/types";
import { pausedJobs } from "./guard-text";
import { sendKept } from "./keep";
import { stageWord, whyNotMade } from "./stage-text";
import { announce, toast } from "./Toast";
import { useGuardState } from "./useGuardState";

// Where every job on the page stands right now, for all pages: one question to the server every few seconds for the whole
// page (api/apply/status), however many jobs it shows, and one way to press "定制材料", "暂停", "继续", "撤销" and "收藏".
// What the server answers to a press is shown at once; an answer to a question asked before the press is thrown away.

const EVERY = 4000;

/** A job by its card, or by its key when the user has no card for it yet. */
export type JobRef = { cardId?: number | null; jobKey?: string | null };
/** chat: the job was handed to the user's AI in a chat and nothing came back yet (lib/queue.ts handedToChat) */
export type At = { stage: Stage | null; auto: Auto | null; chat?: boolean };
export type Row = At & { id: number | null; job_key: string | null };
export type Live = {
  /** the server has answered since this page opened; before that the page shows what it was drawn with */
  known: boolean;
  sig: string | null;
  /** when it answered (ms) */
  at: number;
  rows: Row[];
  /** the day's numbers, from the answer to the last press */
  quota: Quota | null;
};

const EMPTY: Live = { known: false, sig: null, at: 0, rows: [], quota: null };
let live = EMPTY;
let epoch = 0;
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();
const set = (next: Live) => { live = next; listeners.forEach((f) => f()); };

/** Ask now. */
export async function poll() {
  const asked = epoch;
  let j: { sig?: unknown; cards?: Row[] } | null = null;
  try {
    const r = await fetch("/api/apply/status");
    j = r.ok ? await r.json() : null;
  } catch { /* offline for a moment: the next one asks again */ }
  if (!j || !Array.isArray(j.cards) || asked !== epoch || !listeners.size) return;
  const old = new Map(live.rows.map((r) => [r.id, r]));
  // a job that stands where it stood keeps its object, so only the rows that changed are drawn again
  const rows = j.cards.map((c) => { const o = old.get(c.id); return o && JSON.stringify(o) === JSON.stringify(c) ? o : c; });
  set({ ...live, known: true, sig: typeof j.sig === "string" ? j.sig : null, at: Date.now(), rows });
}

const tick = () => { if (!document.hidden) void poll(); };
function subscribe(f: () => void) {
  if (!listeners.size) {
    timer = setInterval(tick, EVERY);
    document.addEventListener("visibilitychange", tick);
    setTimeout(tick, 300);   // "Back" may bring a page the browser kept from before: it learns at once where its jobs stand
  }
  listeners.add(f);
  return () => {
    listeners.delete(f);
    if (listeners.size) return;
    clearInterval(timer);
    document.removeEventListener("visibilitychange", tick);
    live = EMPTY;   // the next page starts from what the server drew, not from what this one last heard
  };
}

export const useLive = () => useSyncExternalStore(subscribe, () => live, () => EMPTY);

/** Where a job of the page stands now: what was last heard, else what the page was drawn with. */
export function atNow(l: Live, j: JobRef & At): At {
  const r = l.rows.find((x) => isIt(x, j));
  // one the server does not name is on no list any more; only a job applied to long ago is left out of its answer
  return r ?? (l.known && j.stage !== "applied" ? { stage: null, auto: null } : j);
}

const isIt = (r: Row, o: JobRef) => (!!o.cardId && r.id === o.cardId) || (!!o.jobKey && r.job_key === o.jobKey);
const GONE: Row = { id: null, job_key: null, stage: null, auto: null };
/** The job's row; GONE when the server no longer names it; undefined before the server was asked. */
const look = (o: JobRef) => live.rows.find((r) => isIt(r, o)) ?? (live.known ? GONE : undefined);

function put(o: JobRef, at: At, quota: Quota | null = null) {
  const was = live.rows.find((r) => isIt(r, o));
  const row: Row = { id: o.cardId ?? was?.id ?? null, job_key: o.jobKey ?? was?.job_key ?? null, stage: at.stage, auto: at.auto, chat: at.chat ?? false };
  set({ ...live, quota: quota ?? live.quota, rows: was ? live.rows.map((r) => (r === was ? row : r)) : [...live.rows, row] });
}

type Answer = { id?: number; cardId?: number; stage?: Stage | null; auto?: Auto | null; chat?: boolean; quota?: Quota; already?: boolean };
/** One press. Whatever the answer, the page then shows where the server says the job stands. It counts even when the page is
 *  left before the answer is there. */
export async function press(o: JobRef, action: string, more: Record<string, unknown> = {}): Promise<Reply<Answer>> {
  epoch++;
  const r = o.cardId ? await sendKept<Answer>(`/api/cards/${o.cardId}`, { action, ...more }) : await sendKept<Answer>("/api/cards", { job_key: o.jobKey, action, ...more });
  epoch++;
  const d = r.data as Answer | null;
  if (d && "stage" in d) put({ ...o, cardId: d.cardId ?? d.id ?? o.cardId }, { stage: d.stage ?? null, auto: d.auto ?? null, chat: d.chat ?? false }, d.quota ?? null);
  else if (d?.quota) set({ ...live, quota: d.quota });
  if (r.ok) void poll();
  return r;
}

/** A job that was just added some other way (api/add): the page knows where it stands before it asks again. */
export function placed(o: JobRef, at: At) { epoch++; put(o, at); }

/** The day's numbers: what the page was drawn with, then what the last press brought back. */
export function useLiveQuota(q0: Quota): Quota {
  const now = useSyncExternalStore(subscribe, () => live.quota, () => null);
  const [base, setBase] = useState({ q0, old: now });
  if (base.q0 !== q0) setBase({ q0, old: now });   // drawn again by the server: its numbers are the newer ones
  return now && now !== base.old ? now : q0;
}

export type Job = JobRef & At & {
  /** in the saved list when the page was drawn; also true for one being tailored that came from there */
  saved: boolean;
  /** the posting has closed */
  closed?: boolean;
  /** finished materials are there although the job is on no list (it was removed): they are put back, not written again */
  made?: boolean;
  company: string; title: string;
};

/** Everything the buttons of one job need. `view`: which page, for the app's own record of what was used. */
export function useJob(job: Job, o: { locale: Locale; quota?: Quota; view?: string }) {
  const { locale, view } = o;
  const t = tFor(locale);
  const [doing, setDoing] = useState<"tailor" | "quick" | null>(null);
  const busy = !!doing, setBusy = (on: boolean) => setDoing(on ? "tailor" : null);
  const [refused, setRefused] = useState<string | null>(null);
  const [shut, setShut] = useState(false);   // it closed between the page opening and the press
  const [fromSaved, setFromSaved] = useState(job.saved);
  const row = useSyncExternalStore(subscribe, () => look(job), () => undefined);
  // a job sent long ago is no longer named by the server: it is still "applied"
  const at: At = !row || (row === GONE && job.stage === "applied") ? job : row;
  const closed = !!job.closed || shut;
  const stage: Stage | null = closed && (!at.stage || at.stage === "saved" || at.stage === "idle") ? "closed" : at.stage;
  const saved = at.stage === "saved" || at.stage === "idle" || (at.stage === "closed" && job.saved);
  const cardId = row?.id ?? job.cardId ?? null;
  const ref: JobRef = { cardId, jobKey: job.jobKey };
  const extra = view ? { view } : {};

  // said to a screen reader whenever it changes: by a press, or because the AI got on with it
  const word = stageWord(t, stage, at.auto) || (saved ? t("已收藏", "Saved") : t("还没定制", "Not tailored yet"));
  const before = useRef(word);
  useEffect(() => {
    if (before.current === word) return;
    before.current = word;
    announce(`${job.company || job.title}${t("：", ": ")}${word}`);
  }, [word, job.company, job.title, t]);

  /** True when the job is now being tailored (or its finished materials are back on the list). */
  async function tailor(): Promise<boolean> {
    if (busy) return false;
    setRefused(null);
    if (job.made && !at.stage) {
      setBusy(true);
      const r = await press(ref, "restore", extra);
      setBusy(false);
      if (!r.ok) setRefused(r.code);
      return r.ok;
    }
    // no daily limit: one press starts it (the cost is said beside the button, not asked at a count)
    setFromSaved(saved);
    setBusy(true);
    const r = await press(ref, "tailor", extra);
    setBusy(false);
    if (r.ok) return true;
    if (r.code === "job_closed") setShut(true);
    else setRefused(r.code);
    return false;
  }

  /** Shown first, then sent; if it was not saved, the job goes back to how it was and one sentence says so. */
  async function quick(action: string, next: At): Promise<boolean> {
    if (busy) return false;
    const was: At = { stage: at.stage, auto: at.auto };
    setRefused(null);
    epoch++;
    put(ref, next);
    setDoing("quick");
    const r = await press(ref, action, extra);
    setDoing(null);
    if (r.ok) return true;
    if (!r.data || !("stage" in r.data)) put(ref, was);
    if (r.code === "job_closed") { setShut(true); return false; }
    toast({ bad: true, text: whyNotMade(t, r.code)?.text ?? replyErrorText(locale, r) });
    return false;
  }
  /** "改由网页来做": the chat AI's task is void and the page's own run does it. True when it went through. */
  async function takeOver(): Promise<boolean> {
    if (busy) return false;
    setRefused(null);
    setDoing("quick");
    const r = await press(ref, "takeover", extra);
    setDoing(null);
    if (r.ok) return true;
    // (a 409 brings the job's newer state with it: the page already shows it)
    toast({ bad: true, text: whyNotMade(t, r.code)?.text ?? replyErrorText(locale, r) });
    return false;
  }
  const pause = () => quick("pause", { stage: at.stage === "ready" ? "ready" : "paused", auto: at.auto && { ...at.auto, state: "paused", error: null } });
  const resume = () => quick("resume", { stage: at.stage === "ready" ? "ready" : "tailoring", auto: at.auto && { ...at.auto, state: "queued", error: null } });
  /** Null when it did not go through; otherwise where the job is now (back in the saved list, or on none). */
  const undo = async () => (await quick("undo", at.stage === "ready" ? { stage: "ready", auto: null } : { stage: fromSaved ? "saved" : null, auto: null })) ? { stage: look(ref)?.stage ?? null } : null;
  const save = () => quick("save", { stage: "saved", auto: null });
  const unsave = () => quick("unsave", { stage: null, auto: null });
  // The chat's AI has this job and has not handed it back: "your AI is on it" (or "paused" when the guard holds it), and "do it from the page" in place of "Tailor materials"
  const guard = useGuardState();
  const chat = !!(at.chat ?? job.chat) && !at.auto && (stage === "idle" || stage === "tailoring") && !closed;
  const chatPaused = chat && !!cardId && pausedJobs(guard).some((p) => p.card === cardId);
  return { stage, auto: at.auto, saved, closed, cardId, busy, starting: doing === "tailor", refused, chat, chatPaused, tailor, takeOver, pause, resume, undo, save, unsave };
}
export type JobState = ReturnType<typeof useJob>;
