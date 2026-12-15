"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { SampleTag } from "@/components/TailorAll";
import { tFor, type Locale, type T } from "@/lib/i18n";
import { send } from "@/lib/labels";
import type { HistoryLine, Stage, TrackItem } from "@/lib/track-core";
import {
  countOf, dateLabel, dayOf, emptyText, FILTERS, filterName, hasDate, isActive, recordLines, reminderText, shortDate, STAGE, STAGE_LIST,
  stageName, visible, without, type Counts, type Filter,
} from "./track-text";

// The list on /track (docs/specs/投递跟进_设计.md sections 3 and 3.5): "to follow up" on top, the filters with their counts,
// a search, then one row per applied job with a dropdown for its stage. A row opens in place for its date, next step,
// notes and record. Every change is saved at once and can be taken back from the note at the bottom.

type Toast = { text: string; undo?: () => void };
/** A stage the user just picked, shown until the page's data has caught up (base: the stage the data had then). */
type Picked = { stage: Stage; base: Stage };

const netText = (t: T) => t("网络不通，请检查网络后再试一次。", "No connection. Check your network and try again.");

export function TrackList({ locale, items, counts, today, tz }: { locale: Locale; items: TrackItem[]; counts: Counts; today: string; tz: string }) {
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
  const remind = rows.filter((i) => i.reminder);

  function say(x: Toast | null) {
    window.clearTimeout(toastTimer.current);
    setToast(x);
    if (x) toastTimer.current = window.setTimeout(() => setToast(null), 6000);
  }
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);
  // /track#job-12 (the link on a job's own page): show that job whatever its stage, opened
  useEffect(() => {
    const m = /^#job-(\d+)$/.exec(location.hash);
    if (!m) return;
    const id = Number(m[1]);
    const h = window.setTimeout(() => {
      setFilter("all");
      setOpen((s) => new Set(s).add(id));
      window.setTimeout(() => document.getElementById(`job-${id}`)?.scrollIntoView({ block: "center" }), 50);
    }, 0);
    return () => window.clearTimeout(h);
  }, []);

  const toggle = (id: number, on?: boolean) => setOpen((s) => {
    const n = new Set(s);
    if (on ?? !n.has(id)) n.add(id); else n.delete(id);
    return n;
  });
  function jumpTo(id: number) {
    setFilter("remind");
    setSearch("");
    toggle(id, true);
    window.setTimeout(() => document.getElementById(`job-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
  }

  async function undo(id: number) {
    const r = await send(`/api/track/cards/${id}`, { action: "undo" });
    setPicked((o) => without(o, id));
    if (r.ok) say({ text: t("已撤销。", "Undone.") });
    else say({ text: r.code === "network" ? netText(t) : t("撤销不了：这之后又改过。", "Can't undo: it changed again since.") });
    router.refresh();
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

  async function unapply(i: TrackItem) {
    const r = await send(`/api/track/cards/${i.id}`, { action: "unapply" });
    if (!r.ok) { say({ text: r.code === "network" ? netText(t) : t("没存上，请再试一次。", "Not saved. Please try again.") }); return; }
    toggle(i.id, false);
    say({ text: t("已放回「要投的」。", "Moved back to To apply.") });
    router.refresh();
  }

  return (
    <div>
      {remind.length > 0 && (
        <section data-follow-up className="mt-5 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          <h2 className="font-semibold">{t(`该跟进了 ${remind.length} 个`, `${remind.length} to follow up`)}</h2>
          <ul className="mt-2 space-y-1">
            {remind.map((i) => (
              <li key={i.id}>
                <button type="button" onClick={() => jumpTo(i.id)} className="text-left hover:underline">
                  · <b className="font-medium">{i.company}</b> · {i.title}{t("：", ": ")}{reminderText(t, i, today)}
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-amber-800">{t("点一行跳到下面那个岗位。", "Click one to jump to it below.")}</p>
        </section>
      )}

      <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:items-center">
        <div role="group" aria-label={t("按状态筛选", "Filter by status")} className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
          {FILTERS.map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} data-filter={f}
              className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1 text-sm ${filter === f ? "border-slate-900 bg-slate-900 text-white"
                : f === "remind" && counts.remind > 0 ? "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}>
              {filterName(t, f)} <span className={filter === f ? "text-slate-300" : "text-slate-500"}>{countOf(counts, f)}</span>
            </button>
          ))}
        </div>
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("搜公司或岗位", "Search company or job")}
          aria-label={t("搜公司或岗位", "Search company or job")} className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm sm:ml-auto sm:w-56" />
      </div>

      {shown.length === 0 ? (
        <div className="mt-4 rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm text-slate-600">
          <p>{emptyText(t, filter, search)}</p>
          {(filter !== "all" || search) && (
            <button type="button" onClick={() => { setFilter("all"); setSearch(""); }} className="mt-2 underline">{t("看全部", "Show all")}</button>
          )}
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-slate-200 rounded-lg border border-slate-200">
          {shown.map((i) => (
            <Row key={i.id} locale={locale} item={i} today={today} tz={tz} open={open.has(i.id)} onToggle={() => toggle(i.id)}
              focusDate={focusDate === i.id} onFocused={() => setFocusDate(null)}
              onStage={(to) => changeStage(i, to)} onUnapply={() => unapply(i)}
              onCompany={() => { setSearch(i.company); setFilter("all"); }} />
          ))}
        </ul>
      )}

      {toast && (
        <div role="status" className="fixed inset-x-0 bottom-4 z-30 flex justify-center px-4 print:hidden">
          <div className="flex items-center gap-3 rounded-md bg-slate-900 px-4 py-2 text-sm text-white shadow-lg">
            <span>{toast.text}</span>
            {toast.undo && <button type="button" onClick={() => { const u = toast.undo; say(null); u?.(); }} className="underline">{t("撤销", "Undo")}</button>}
          </div>
        </div>
      )}
    </div>
  );
}

function Row({ locale, item: i, today, tz, open, onToggle, focusDate, onFocused, onStage, onUnapply, onCompany }: {
  locale: Locale; item: TrackItem; today: string; tz: string; open: boolean; onToggle: () => void; focusDate: boolean; onFocused: () => void;
  onStage: (to: Stage) => Promise<boolean>; onUnapply: () => void; onCompany: () => void;
}) {
  const t = tFor(locale);
  const router = useRouter();
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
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
    <li id={`job-${i.id}`} data-track-row={i.id} className={i.stage === "dropped" || i.stage === "rejected" ? "bg-slate-50/60" : ""}>
      <div className="px-4 py-3 sm:flex sm:items-center sm:gap-4">
        <button type="button" onClick={onToggle} aria-expanded={open} className="block min-w-0 text-left sm:flex-1">
          <span className="block font-medium break-words">
            {i.company}
            {i.ats === "sample" && <SampleTag locale={locale} className="ml-2" />}
          </span>
          <span className="block text-sm break-words text-slate-700">{i.title}</span>
        </button>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 sm:mt-0 sm:shrink-0">
          {i.same_company > 1 && (
            <button type="button" onClick={onCompany} className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600 hover:bg-slate-200">
              {t(`这家投了 ${i.same_company} 个`, `${i.same_company} at this company`)}
            </button>
          )}
          {i.pending > 0 && (
            <a href="#confirm" className="rounded-full bg-blue-50 px-2 py-0.5 text-xs text-blue-800 ring-1 ring-blue-200">
              {t(`有 ${i.pending} 条待确认 ↑`, `${i.pending} to confirm ↑`)}
            </a>
          )}
          <label className="flex items-center gap-1.5">
            <span className="sr-only">{t("状态", "Status")}</span>
            <select value={i.stage} disabled={busy} data-stage-select
              onChange={async (e) => { setBusy(true); setErr(""); const ok = await onStage(e.target.value as Stage); setBusy(false); if (!ok) setErr(t("没存上，请再试一次。", "Not saved. Please try again.")); }}
              title={STAGE[i.stage].hint[locale]}
              className={`rounded-md border border-slate-300 py-1 pl-2 pr-7 text-sm disabled:opacity-60 ${STAGE[i.stage].tone}`}>
              {STAGE_LIST.map((s) => <option key={s} value={s} title={STAGE[s].hint[locale]}>{stageName(t, s)}</option>)}
            </select>
          </label>
          <span className="text-xs text-slate-500">
            {t(`${applied} 投`, `Applied ${applied}`)}{changed !== applied && <> · {t(`${changed} 改`, `Changed ${changed}`)}</>}
          </span>
          <button type="button" onClick={onToggle} aria-expanded={open} aria-label={open ? t("收起", "Close") : t("展开", "Open")}
            className="hidden rounded px-1.5 text-slate-500 hover:bg-slate-100 sm:inline-block">{open ? "▾" : "▸"}</button>
        </div>
      </div>
      {(attention || reminder) && (
        <div className="-mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pb-3 text-sm">
          {attention && <span className={reminder ? "text-amber-800" : "text-slate-600"}>{attention}</span>}
          {reminder?.kind === "quiet" && (
            <button type="button" disabled={busy} onClick={async () => { if (await act({ action: "snooze" })) setSnoozed(true); }}
              className="rounded-md border border-amber-300 bg-white px-2.5 py-0.5 text-amber-900 hover:bg-amber-50 disabled:opacity-40">{t("再等两周", "Wait two more weeks")}</button>
          )}
          {reminder?.kind === "due_past" && (
            <button type="button" disabled={busy} onClick={() => act({ action: "edit", due_on: "" })}
              className="text-amber-900 underline disabled:opacity-40">{t("清掉日期", "Clear the date")}</button>
          )}
        </div>
      )}
      {err && <p className="px-4 pb-2 text-sm text-rose-700" role="alert">{err}</p>}
      {open && <Details locale={locale} item={i} today={today} tz={tz} focusDate={focusDate} onFocused={onFocused} onUnapply={onUnapply} />}
    </li>
  );
}

/** The opened row: the date of the stage, the next step, the notes (each saved when the user leaves the box), the record. */
function Details({ locale, item: i, today, tz, focusDate, onFocused, onUnapply }: {
  locale: Locale; item: TrackItem; today: string; tz: string; focusDate: boolean; onFocused: () => void; onUnapply: () => void;
}) {
  const t = tFor(locale);
  const [history, setHistory] = useState<HistoryLine[] | null>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let live = true;
    fetch(`/api/track/cards/${i.id}`).then((r) => (r.ok ? r.json() : null)).then((b) => { if (live && b?.history) setHistory(b.history); }).catch(() => {});
    return () => { live = false; };
  }, [i.id, i.stage, i.due_on]);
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
              <SavedField key={`due:${i.due_on}`} locale={locale} id={i.id} field="due_on" value={i.due_on ?? ""} kind="date" inputRef={dateRef} />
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
              <li key={l.id} className={l.undone ? "text-slate-400 line-through" : ""}>
                {l.text}
                {l.evidence && <span className="block break-words pl-4 text-xs text-slate-500">{l.evidence}</span>}
              </li>
            ))}
          </ul>
        ) : <p className="mt-1 text-slate-400">…</p>}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1">
        <Link href={`/apply/${i.id}`} className="text-blue-700 underline">{t("看当时投的简历和答案 →", "See the resume and answers you sent →")}</Link>
        <button type="button" onClick={onUnapply} className="text-slate-500 underline">{t("其实没投，撤回", "I didn't apply, undo")}</button>
      </div>
    </div>
  );
}

/** One box of the opened row, saved when the user leaves it; says "Saved" or what went wrong next to it. */
function SavedField({ locale, id, field, value, kind = "text", placeholder, inputRef }: {
  locale: Locale; id: number; field: "note" | "next_step" | "due_on"; value: string; kind?: "text" | "area" | "date"; placeholder?: string;
  inputRef?: React.Ref<HTMLInputElement>;
}) {
  const t = tFor(locale);
  const router = useRouter();
  const last = useRef(value);
  const [state, setState] = useState<"" | "saving" | "saved" | "failed" | "net">("");
  async function save(v: string) {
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
        <input ref={inputRef} id={`${field}-${id}`} type="date" defaultValue={value} onBlur={(e) => save(e.target.value)} onChange={(e) => { if (/^20\d{2}-\d{2}-\d{2}$/.test(e.target.value)) void save(e.target.value); }} className={`${cls} sm:w-44`} />
      ) : (
        <input id={`${field}-${id}`} defaultValue={value} placeholder={placeholder} maxLength={500} onBlur={(e) => save(e.target.value)} className={cls} />
      )}
      {note}
    </span>
  );
}
