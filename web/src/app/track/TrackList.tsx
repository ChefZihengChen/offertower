"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { MAIL_CHANGED } from "@/components/MailFailDialog";
import { companyWord, realCompany } from "@/components/company";
import { SampleTag } from "@/components/TailorAll";
import { btn, chip, field, focusRing, option, tag } from "@/components/ui";
import { tFor, type Locale, type T } from "@/lib/i18n";
import { send } from "@/lib/labels";
import type { HistoryLine, Proposal, Stage, TrackItem } from "@/lib/track-core";
import {
  countOf, dateLabel, dayOf, emptyText, FILTERS, filterName, hasDate, isActive, mailChangeText, mailMoveText, mailUndoneText, recordLines, reminderText, shortDate,
  STAGE, STAGE_LIST, stageName, titleWord, unsureHint, unsureTag, UPDATES_JUMP, visible, without, type Counts, type Filter,
} from "./track-text";
import { Updates } from "./Updates";

// The list on /track (docs/specs/投递跟进_设计.md sections 3 and 3.5): the card of updates on top (Updates.tsx: the emails to
// pick, what email changed, what to follow up, in one card of a fixed height), the filters with their counts, a search, then
// one row per applied job with a dropdown for its stage. A row opens in place for its date, next step,
// notes and record. Every change is saved at once and can be taken back from the note at the bottom.

type Toast = { text: string; undo?: () => void };
/** A stage the user just picked, shown until the page's data has caught up (base: the stage the data had then). */
type Picked = { stage: Stage; base: Stage };

/** "Company · Job title", for the labels a screen reader reads (a job added by hand may have no company). */
const jobName = (t: T, i: { company: string; title: string }) => [companyWord(t, i.company), i.title].filter(Boolean).join(" · ");
const netText = (t: T) => t("网络不通，请检查网络后再试一次。", "No connection. Check your network and try again.");

/** empty: what the page shows when nothing is applied. It is drawn here, not by the page, so that the note at the bottom
 *  (and its "Undo") stays when the last job is taken back. */
export function TrackList({ locale, items, counts, today, tz, empty, proposals = [], stageAt = {}, folded = false }: {
  locale: Locale; items: TrackItem[]; counts: Counts; today: string; tz: string; empty: ReactNode; proposals?: Proposal[]; stageAt?: Record<number, string>; folded?: boolean;
}) {
  const t = tFor(locale);
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("active");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<Set<number>>(() => new Set());
  const [picked, setPicked] = useState<Record<number, Picked>>({});
  const [focusDate, setFocusDate] = useState<number | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  const rows = items.map((i) => {
    const p = picked[i.id];
    return p && p.base === i.stage ? { ...i, stage: p.stage } : i;
  });
  const shown = visible(rows, filter, search);
  // "Open" also shows the jobs an email just closed (rejected) while their mark is up: its count says so too
  // The numbers are counted from the rows as shown, so a stage the user just picked moves its job between the numbers at once
  // (the server's `counts` are the same numbers for the rows as drawn; `counts.remind` stays the server's: a reminder depends on dates it knows)
  const byStage = Object.fromEntries(STAGE_LIST.map((s) => [s, rows.filter((i) => i.stage === s).length])) as Record<Stage, number>;
  const shownCounts: Counts = { ...counts, ...byStage, all: rows.length, active: rows.filter((i) => isActive(i.stage) || i.mail_change).length };

  function say(x: Toast | null) {
    window.clearTimeout(toastTimer.current);
    setToast(x);
    // long enough to read and reach "Undo" (a new note replaces it sooner)
    if (x) toastTimer.current = window.setTimeout(() => setToast(null), x.undo ? 12000 : 8000);
  }
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);
  // /track#job-12 (the link on a job's own page, or a company named by the daily email check at the top): show that job
  // whatever its stage, opened
  useEffect(() => {
    let h: number | undefined;
    const show = (id: number) => {
      window.clearTimeout(h);
      h = window.setTimeout(() => {
        setFilter("all");
        setSearch("");
        setOpen((s) => new Set(s).add(id));
        window.setTimeout(() => {
          const row = document.getElementById(`job-${id}`);
          const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
          row?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "center" });
          row?.querySelector<HTMLButtonElement>("[data-row-toggle]")?.focus({ preventScroll: true });
        }, 50);
      }, 0);
    };
    const fromHash = () => { const m = /^#job-(\d+)$/.exec(location.hash); if (m) show(Number(m[1])); };
    const fromJump = (e: Event) => { const id = Number((e as CustomEvent).detail); if (Number.isSafeInteger(id)) show(id); };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    window.addEventListener("oj-track-jump", fromJump);
    return () => { window.clearTimeout(h); window.removeEventListener("hashchange", fromHash); window.removeEventListener("oj-track-jump", fromJump); };
  }, []);

  const toggle = (id: number, on?: boolean) => setOpen((s) => {
    const n = new Set(s);
    if (on ?? !n.has(id)) n.add(id); else n.delete(id);
    return n;
  });
  /** From the card of updates: the job's row, opened and in view. The filter goes to one that shows it. */
  function jumpTo(id: number) {
    const row = rows.find((i) => i.id === id);
    setFilter((f) => (row && visible([row], f, "").length ? f : row && visible([row], "active", "").length ? "active" : "all"));
    setSearch("");
    toggle(id, true);
    // Scroll to the row (no sliding when the system asks for less motion), then put the keyboard focus on its "Hide"
    // button, so Tab goes on from there. preventScroll keeps the smooth scroll going; after a mouse click the browser
    // shows no focus frame, after Enter it does.
    window.setTimeout(() => {
      const row = document.getElementById(`job-${id}`);
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      row?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "center" });
      row?.querySelector<HTMLButtonElement>("[data-row-toggle]")?.focus({ preventScroll: true });
    }, 50);
  }

  /** Take back the job's newest change (the toast's "Undo", or "Undo" on that line of the record). False when refused. */
  async function undo(id: number, fromEmail = false): Promise<boolean> {
    const r = await send(`/api/track/cards/${id}`, { action: "undo" });
    setPicked((o) => without(o, id));
    if (r.ok) say({ text: fromEmail ? mailUndoneText(t) : t("已撤销。", "Undone.") });
    else say({ text: r.code === "network" ? netText(t)
      : r.code === "moved_on" ? t("撤销不了：这之后状态又改过了。要改回去，直接在状态下拉里选。", "Can't undo: the status changed again since. Pick the one you want in the status menu.")
      : t("没有能撤销的改动了。", "Nothing left to undo.") });
    router.refresh();
    return r.ok;
  }

  /** "Undo" on the mark of a change the daily email check made: that change goes back, and that email never changes the job again. */
  async function undoMail(i: TrackItem, fromCard = false) {
    if (!i.mail_change) return;
    const r = await send(`/api/track/updates/${i.mail_change.id}`, { action: "undo" });
    setPicked((o) => without(o, i.id));
    say({ text: r.ok ? mailUndoneText(t) : r.code === "network" ? netText(t)
      : r.code === "moved_on" ? t("撤销不了：这之后状态又改过了。要改回去，直接在状态下拉里选。", "Can't undo: the status changed again since. Pick the one you want in the status menu.")
      : t("没撤销成，请再试一次。", "Not undone. Please try again.") });
    router.refresh();
    window.dispatchEvent(new Event(MAIL_CHANGED));   // the line at the top ("updated 2, undone 1") follows right away
    // the mark (and its button) is gone: the keyboard focus goes to the row, not to the top of the page; from the card of
    // updates it stays in the card (its tab's list), not on a row far below
    window.setTimeout(() => (fromCard ? document.getElementById("updates-panel-mail")
      : document.getElementById(`job-${i.id}`)?.querySelector<HTMLButtonElement>("[data-row-toggle]"))?.focus({ preventScroll: true }), 80);
  }

  /** The dropdown. False when it was not saved (the row then says so, and the dropdown goes back). */
  async function changeStage(i: TrackItem, to: Stage): Promise<boolean> {
    const base = items.find((x) => x.id === i.id)?.stage ?? i.stage;
    setPicked((p) => ({ ...p, [i.id]: { stage: to, base } }));
    const r = await send<{ changed: boolean }>(`/api/track/cards/${i.id}`, { action: "stage", to });
    if (!r.ok) {
      setPicked((o) => without(o, i.id));
      return false;
    }
    if (hasDate(to)) { toggle(i.id, true); setFocusDate(i.id); }
    if (!isActive(to) || !isActive(i.stage) || to === "applied")
      say({ text: t(`已改成「${stageName(t, to)}」`, `Changed to ${stageName(t, to)}`), undo: () => undo(i.id) });
    router.refresh();
    return true;
  }

  /** "I didn't apply" (after the row's own confirm). Its undo puts the job back as it was (its day, status, dates). */
  async function unapply(i: TrackItem): Promise<boolean> {
    const r = await send(`/api/track/cards/${i.id}`, { action: "unapply" });
    if (!r.ok) { say({ text: r.code === "network" ? netText(t) : t("没存上，请再试一次。", "Not saved. Please try again.") }); return false; }
    toggle(i.id, false);
    say({ text: i.back_to === "none" ? t(`已把「${realCompany(i.company) || i.title}」从投递跟进里拿掉。`, `${realCompany(i.company) || i.title} is removed from Applications.`)
      : i.back_to === "saved" ? t(`已把「${realCompany(i.company) || i.title}」放回「收藏夹」。`, `${realCompany(i.company) || i.title} is back in Saved jobs.`)
      : t(`已把「${realCompany(i.company) || i.title}」放回「等待投递」。`, `${realCompany(i.company) || i.title} is back in Ready to apply.`), undo: () => reapply(i) });
    router.refresh();
    return true;
  }
  async function reapply(i: TrackItem) {
    const r = await send(`/api/track/cards/${i.id}`, { action: "reapply" });
    say({ text: r.ok ? t(`已恢复「${realCompany(i.company) || i.title}」，状态和日期都和撤回前一样。`, `${realCompany(i.company) || i.title} is back, with the same status and dates as before.`)
      : r.code === "network" ? netText(t) : t("没存上，请再试一次。", "Not saved. Please try again.") });
    router.refresh();
  }

  const note = toast && (
    <div role="status" className="fixed inset-x-0 bottom-4 z-30 flex justify-center px-4 print:hidden">
      <div className="flex items-center gap-3 rounded-md bg-slate-900 px-4 py-2 text-sm text-white shadow-lg">
        <span>{toast.text}</span>
        {toast.undo && <button type="button" onClick={() => { const u = toast.undo; say(null); u?.(); }} className="shrink-0 whitespace-nowrap underline">{t("撤销", "Undo")}</button>}
      </div>
    </div>
  );
  const updates = <Updates locale={locale} proposals={proposals} stageAt={stageAt} rows={rows} today={today} tz={tz} onJump={jumpTo} onUndoMail={undoMail} folded={folded} />;
  if (items.length === 0) return <div>{updates}{empty}{note}</div>;

  return (
    <div>
      {updates}

      <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:items-start">
        {/* the filters wrap onto more lines in a narrow window instead of scrolling sideways */}
        <div role="group" aria-label={t("按状态筛选", "Filter by status")} className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} data-filter={f}
              className={`${chip} ${filter === f ? option(true)
                : f === "remind" && counts.remind > 0 ? "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100" : option(false)}`}>
              {filterName(t, f)} <span className={filter === f ? "text-blue-800" : "text-slate-500"}>{countOf(shownCounts, f)}</span>
            </button>
          ))}
        </div>
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("搜公司或岗位", "Search company or job")}
          aria-label={t("搜公司或岗位", "Search company or job")} className={`${field} sm:-mt-1 sm:ml-auto sm:w-56`} />
      </div>

      {shown.length === 0 ? (
        <div className="mt-4 rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm text-slate-600">
          <p>{emptyText(t, filter, search)}</p>
          {(filter !== "all" || search) && (
            <button type="button" onClick={() => { setFilter("all"); setSearch(""); }} className={`mt-2 ${btn.text}`}>{t("看全部", "Show all")}</button>
          )}
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-slate-200 rounded-lg border border-slate-200">
          {shown.map((i) => (
            <Row key={i.id} locale={locale} item={i} today={today} tz={tz} open={open.has(i.id)} onToggle={() => toggle(i.id)}
              focusDate={focusDate === i.id} onFocused={() => setFocusDate(null)}
              onStage={(to) => changeStage(i, to)} onUnapply={() => unapply(i)} onUndo={(fromEmail) => undo(i.id, fromEmail)} onUndoMail={() => undoMail(i)}
              onCompany={() => { setSearch(i.company); setFilter("all"); }} />
          ))}
        </ul>
      )}

      {note}
    </div>
  );
}

function Row({ locale, item: i, today, tz, open, onToggle, focusDate, onFocused, onStage, onUnapply, onUndo, onUndoMail, onCompany }: {
  locale: Locale; item: TrackItem; today: string; tz: string; open: boolean; onToggle: () => void; focusDate: boolean; onFocused: () => void;
  onStage: (to: Stage) => Promise<boolean>; onUnapply: () => Promise<boolean>; onUndo: (fromEmail: boolean) => Promise<boolean>; onUndoMail: () => Promise<void>; onCompany: () => void;
}) {
  const t = tFor(locale);
  const router = useRouter();
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  // the mark of the daily email check: only while the job is still where the email put it
  const mc = i.mail_change && i.mail_change.to === i.stage ? i.mail_change : null;
  const [snoozed, setSnoozed] = useState(false);
  const reminder = snoozed && i.reminder?.kind === "quiet" ? null : i.reminder;
  const applied = shortDate(dayOf(i.applied_at, tz), today);
  const changed = shortDate(dayOf(i.stage_at, tz), today);
  const attention = reminder ? reminderText(t, { ...i, reminder }, today) : i.next_step ? t(`下一步：${i.next_step}`, `Next: ${i.next_step}`) : "";

  async function act(body: Record<string, unknown>) {
    setBusy(true);
    setErr("");
    const r = await send(`/api/track/cards/${i.id}`, body);
    setBusy(false);
    if (!r.ok) { setErr(r.code === "network" ? netText(t) : t("没存上，请再试一次。", "Not saved. Please try again.")); return false; }
    router.refresh();
    return true;
  }

  return (
    <li id={`job-${i.id}`} data-track-row={i.id} className={i.stage === "dropped" || i.stage === "rejected" ? "bg-slate-50/70" : ""}>
      <div className="px-4 py-3 sm:flex sm:items-start sm:gap-4">
        <div className="min-w-0 sm:flex-1">
          <button type="button" onClick={onToggle} aria-expanded={open} className={`block min-w-0 rounded-sm text-left ${focusRing}`}>
            <span className={`block font-medium break-words ${i.stage === "dropped" || i.stage === "rejected" ? "text-slate-600" : "text-slate-900"}`}>
              {companyWord(t, i.company)}
              {i.ats === "sample" && <SampleTag locale={locale} className="ml-2" />}
            </span>
            <span className="block text-sm break-words text-slate-600">{titleWord(t, i.title)}</span>
          </button>
          {(attention || reminder) && (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              {attention && <span className={reminder ? (reminder.kind === "due_past" ? "font-medium text-rose-700" : "font-medium text-amber-800") : "text-slate-600"}>{attention}</span>}
              {reminder?.kind === "quiet" && (
                <button type="button" disabled={busy} onClick={async () => { if (await act({ action: "snooze" })) setSnoozed(true); }}
                  className={btn.secondarySm}>{t("再等两周", "Wait two more weeks")}</button>
              )}
              {reminder?.kind === "due_past" && (
                <button type="button" disabled={busy} onClick={() => act({ action: "edit", due_on: "" })}
                  className={btn.text}>{t("清掉日期", "Clear the date")}</button>
              )}
            </div>
          )}
          {/* the mark of the daily email check: short (the move and the day; the email's subject on hover and in the card of updates) */}
          {mc && (
            <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600" data-mail-change={mc.id} title={mailChangeText(t, mc, today)}>
              <span className={tag.info}>{t("邮件自动改的", "Changed from email")}</span>
              <span className="sr-only">{mailChangeText(t, mc, today)}</span>
              <span aria-hidden>{mailMoveText(t, mc)}{mc.date ? ` · ${shortDate(mc.date, today)}` : ""}</span>
              {mc.unsure && <><span className={tag.attention} title={unsureHint(t)}>{unsureTag(t)}</span><span className="sr-only">{t("：", ": ")}{unsureHint(t)}</span></>}
              <button type="button" disabled={busy} data-mail-change-undo
                onClick={async () => { setBusy(true); await onUndoMail(); setBusy(false); }}
                aria-label={t(`撤销邮件自动改的：${jobName(t, i)}`, `Undo the change from email: ${jobName(t, i)}`)} className={btn.text}>{t("撤销", "Undo")}</button>
            </p>
          )}
        </div>
        {/* -mt-1: the 32px controls centred on the company's 24px line */}
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 sm:-mt-1 sm:shrink-0 sm:justify-end">
          {i.same_company > 1 && realCompany(i.company) && (
            <button type="button" onClick={onCompany} className={`rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600 hover:bg-slate-200 ${focusRing}`}>
              {t(`这家投了 ${i.same_company} 个`, `${i.same_company} at this company`)}
            </button>
          )}
          {i.pending > 0 && (
            <a href="#confirm" onClick={(e) => { e.preventDefault(); window.dispatchEvent(new CustomEvent(UPDATES_JUMP, { detail: "pick" })); }}
              className={`rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-900 ring-1 ring-amber-300 ${focusRing}`}>
              {i.pending === 1 ? t("有封邮件要你选一下 ↑", "An email needs you ↑") : t(`有 ${i.pending} 封邮件要你选一下 ↑`, `${i.pending} emails need you ↑`)}
            </a>
          )}
          <span className="text-xs text-slate-500 tabular-nums">
            {t(`${applied} 投`, `Applied ${applied}`)}{changed !== applied && <> · {t(`${changed} 改`, `Changed ${changed}`)}</>}
          </span>
          <label className="flex items-center gap-1.5">
            <select value={i.stage} disabled={busy} data-stage-select aria-label={t(`状态：${jobName(t, i)}`, `Status: ${jobName(t, i)}`)}
              onChange={async (e) => { setBusy(true); setErr(""); const ok = await onStage(e.target.value as Stage); setBusy(false); if (!ok) setErr(t("没存上，请再试一次。", "Not saved. Please try again.")); }}
              title={STAGE[i.stage].hint[locale]}
              className={`min-h-10 min-w-[6.5rem] rounded-md border border-slate-300 py-1 pl-2.5 pr-7 text-sm font-medium disabled:opacity-60 sm:min-h-8 ${focusRing} ${STAGE[i.stage].tone}`}>
              {STAGE_LIST.map((s) => <option key={s} value={s} title={STAGE[s].hint[locale]}>{stageName(t, s)}</option>)}
            </select>
          </label>
          <button type="button" onClick={onToggle} aria-expanded={open} data-row-toggle aria-label={open ? t(`收起详情：${jobName(t, i)}`, `Hide details: ${jobName(t, i)}`) : t(`展开详情：${jobName(t, i)}`, `Show details: ${jobName(t, i)}`)}
            className={`ml-auto inline-flex min-h-10 items-center gap-1 rounded-md px-2 text-sm text-slate-700 hover:bg-slate-100 sm:ml-0 sm:min-h-8 ${focusRing}`}>
            {open ? t("收起", "Hide") : t("详情", "Details")}<span aria-hidden>{open ? "▾" : "▸"}</span>
          </button>
        </div>
      </div>
      {err && <p className="px-4 pb-2 text-sm text-rose-700" role="alert">{err}</p>}
      {open && <Details locale={locale} item={i} today={today} tz={tz} focusDate={focusDate} onFocused={onFocused} onUnapply={onUnapply} onUndo={onUndo} />}
    </li>
  );
}

/** The opened row: the date of the stage, the next step, the notes (each saved when the user leaves the box), the record. */
function Details({ locale, item: i, today, tz, focusDate, onFocused, onUnapply, onUndo }: {
  locale: Locale; item: TrackItem; today: string; tz: string; focusDate: boolean; onFocused: () => void;
  onUnapply: () => Promise<boolean>; onUndo: (fromEmail: boolean) => Promise<boolean>;
}) {
  const t = tFor(locale);
  const [history, setHistory] = useState<HistoryLine[] | null>(null);
  const [asking, setAsking] = useState(false);   // "I didn't apply" waits for a second press
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const dateRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let live = true;
    fetch(`/api/track/cards/${i.id}`).then((r) => (r.ok ? r.json() : null)).then((b) => { if (live && b?.history) setHistory(b.history); }).catch(() => {});
    return () => { live = false; };
  }, [i.id, i.stage, i.due_on, reload]);
  useEffect(() => {
    if (focusDate && dateRef.current) { dateRef.current.focus(); onFocused(); }
  }, [focusDate, onFocused]);
  const lines = history ? recordLines(t, history, i, tz, today) : null;

  return (
    <div className="border-t border-slate-100 bg-slate-50/70 px-4 py-3 text-sm" data-track-details>
      <div className="grid gap-2 sm:grid-cols-[7rem_1fr] sm:items-center">
        {hasDate(i.stage) && (
          <>
            <label htmlFor={`due-${i.id}`} className="text-slate-600">{dateLabel(t, i.stage)}</label>
            <span className="flex items-center gap-2">
              <SavedField key={`due:${i.stage}`} locale={locale} id={i.id} field="due_on" value={i.due_on ?? ""} kind="date" inputRef={dateRef}
                label={`${dateLabel(t, i.stage)}${t("：", ": ")}${jobName(t, i)}`} />
              <span className="text-xs text-slate-500">{t("可以不填", "Optional")}</span>
            </span>
          </>
        )}
        <label htmlFor={`next_step-${i.id}`} className="text-slate-600">{t("下一步", "Next step")}</label>
        <SavedField key={`next:${i.next_step}`} locale={locale} id={i.id} field="next_step" value={i.next_step ?? ""} placeholder={t("比如：周五前做完测评", "e.g. finish the test by Friday")} />
        <label htmlFor={`note-${i.id}`} className="self-start pt-1.5 text-slate-600">{t("备注", "Notes")}</label>
        <SavedField key={`note:${i.note}`} locale={locale} id={i.id} field="note" value={i.note ?? ""} kind="area" placeholder={t("联系人、面试官、你想记的任何事", "Contacts, interviewers, anything to remember")} />
      </div>
      <div className="mt-3">
        <p className="text-slate-600">{t("记录", "History")}</p>
        {lines ? (
          <ul className="mt-1 space-y-1 text-slate-700">
            {lines.map((l) => (
              <li key={l.id} data-record-line={l.id}>
                <span className={l.undone ? "text-slate-500 line-through" : ""}>{l.text}</span>
                {l.undone && <span className={`ml-2 ${tag.neutral}`} data-record-undone>{t("已撤销", "Undone")}</span>}
                {l.unapply && !asking && (
                  <button type="button" data-record-unapply onClick={() => setAsking(true)}
                    aria-label={t(`撤销：其实没投，撤回 ${jobName(t, i)}`, `Undo: I didn't apply to ${jobName(t, i)}`)}
                    className={`ml-2 ${btn.text}`}>{t("撤销", "Undo")}</button>
                )}
                {l.undo && (
                  <button type="button" disabled={busy} data-record-undo
                    onClick={async () => { setBusy(true); await onUndo(history?.find((h) => h.id === l.id)?.source === "ai_email"); setBusy(false); setReload((n) => n + 1); }}
                    aria-label={t(`撤销这次改动：${l.text}`, `Undo this change: ${l.text}`)}
                    className={`ml-2 ${btn.text}`}>{t("撤销", "Undo")}</button>
                )}
                {l.evidence && <span className={`block break-words pl-4 text-xs text-slate-500 ${l.undone ? "line-through" : ""}`}>{l.evidence}</span>}
              </li>
            ))}
          </ul>
        ) : <p className="mt-1 text-slate-400">…</p>}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1">
        {i.back_to !== "none" && <Link href={`/apply/${i.id}`} className="text-blue-700 underline">{t("看当时投的简历和答案 →", "See the resume and answers you sent →")}</Link>}
        {!asking && <button type="button" onClick={() => setAsking(true)} className={btn.text}>{t("其实没投，撤回", "I didn't apply, undo")}</button>}
      </div>
      {asking && (
        <div role="group" aria-label={t("确认撤回", "Confirm")} className="mt-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-950" data-unapply-confirm>
          <p>{i.back_to === "none"
            ? t("从投递跟进里拿掉？这条是按投递确认信建的，网页里没有它的岗位资料。", "Remove it from Applications? It was added from a confirmation email; the app has no posting for it.")
            : i.back_to === "saved"
            ? t("放回「收藏夹」？它会从投递跟进里拿掉，现在的状态、日期和提醒都会清空。", "Move it back to Saved jobs? It leaves Applications, and its status, date and reminders are cleared.")
            : t("放回「等待投递」？它会从投递跟进里拿掉，现在的状态、日期和提醒都会清空。", "Move it back to Ready to apply? It leaves Applications, and its status, date and reminders are cleared.")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={async () => { setBusy(true); const ok = await onUnapply(); setBusy(false); if (ok) setAsking(false); }}
              className={btn.primarySm}>{i.back_to === "none" ? t("拿掉", "Remove") : i.back_to === "saved" ? t("放回「收藏夹」", "Move back") : t("放回「等待投递」", "Move back")}</button>
            <button type="button" disabled={busy} onClick={() => setAsking(false)}
              className={btn.secondarySm}>{t("算了，我投了", "Keep it, I applied")}</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** One box of the opened row, saved when the user leaves it; says "Saved" or what went wrong next to it. */
function SavedField({ locale, id, field, value, kind = "text", placeholder, inputRef, label }: {
  locale: Locale; id: number; field: "note" | "next_step" | "due_on"; value: string; kind?: "text" | "area" | "date"; placeholder?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>; label?: string;
}) {
  const t = tFor(locale);
  const router = useRouter();
  const last = useRef(value);
  const wait = useRef<number | undefined>(undefined);
  const [state, setState] = useState<"" | "saving" | "saved" | "failed" | "net">("");
  // The date box is not remade when its saved value changes (that would drop the keyboard focus mid-typing): a change
  // from elsewhere (an undo, "clear the date") is put in while the user is not in the box.
  useEffect(() => {
    const el = document.getElementById(`${field}-${id}`);
    if (kind !== "date" || !(el instanceof HTMLInputElement) || value === last.current || document.activeElement === el) return;
    el.value = value;
    last.current = value;
  }, [kind, value, field, id]);
  useEffect(() => () => window.clearTimeout(wait.current), []);
  async function save(v: string) {
    window.clearTimeout(wait.current);
    if (v.trim() === last.current.trim()) return;
    setState("saving");
    const r = await send(`/api/track/cards/${id}`, { action: "edit", [field]: v });
    if (!r.ok) { setState(r.code === "network" ? "net" : "failed"); return; }
    last.current = v;
    setState("saved");
    window.setTimeout(() => setState((s) => (s === "saved" ? "" : s)), 2000);
    router.refresh();
  }
  const cls = "w-full rounded-md border border-slate-300 bg-white px-2 py-1.5";
  const note = state === "saved" ? <span className="text-xs text-emerald-700">{t("已保存", "Saved")}</span>
    : state === "failed" ? <span className="text-xs text-rose-700">{t("没存上，请再试一次。", "Not saved. Please try again.")}</span>
    : state === "net" ? <span className="text-xs text-rose-700">{netText(t)}</span> : null;
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      {kind === "area" ? (
        <textarea id={`${field}-${id}`} defaultValue={value} placeholder={placeholder} rows={2} maxLength={2000} onBlur={(e) => save(e.target.value)} className={cls} />
      ) : kind === "date" ? (
        // typed with the keyboard or picked: saved a moment after a whole date is in, on Enter, or on leaving the box
        <input ref={inputRef} id={`${field}-${id}`} type="date" defaultValue={value} aria-label={label} onBlur={(e) => save(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") void save(e.currentTarget.value); }}
          onChange={(e) => { const v = e.target.value; window.clearTimeout(wait.current); if (/^20\d{2}-\d{2}-\d{2}$/.test(v)) wait.current = window.setTimeout(() => void save(v), 1200); }}
          className={`${cls} sm:w-44`} />
      ) : (
        <input id={`${field}-${id}`} defaultValue={value} placeholder={placeholder} maxLength={500} onBlur={(e) => save(e.target.value)} className={cls} />
      )}
      {note}
    </span>
  );
}
