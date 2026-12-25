"use client";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { box, btn, empty, field, focusRing, link } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";
import { send, type Reply } from "@/lib/labels";
import { publishWriting, type WritingArea } from "./writing-summary";

// "简历写法" and "简答题写法" in Settings (docs/specs/写法要求_设计.md section 3): the user's own list of how resumes and written
// answers are written. One item is changed where it is (Enter or leaving the box saves it, Esc puts it back), deleted at once with
// Undo in its place, and the whole list can go back to the defaults (Undo too). Every save carries the version the item was read at
// (app/api/writing): when the user's AI changed or deleted the same item in a chat meanwhile, nothing is written over; an amber box
// lets the user choose. The list is read again when the window comes back, when the section is opened, and every 30 seconds while
// it is open. The rules that cannot be changed are shown read-only under it.

type Who = "user" | "ai";
export type WritingItem = { id: string; n: number; text: string; is_default: boolean; zh: string | null; en: string | null; by: Who | null; at: string | null; version: number; said: string | null };
export type WritingListData = { area: WritingArea; items: WritingItem[]; count: number; max: number; defaults: number; changed: boolean; ai_today: { added: number; changed: number; removed: number } };
type Words = { zh: string; en: string };
type Conflict = { kind: "changed"; current: WritingItem; loud: boolean } | { kind: "gone"; at: string | null; by: Who | null; loud: boolean };
/** An item being changed (or the new one, id NEW). item, index: what it was and where, so the box stays put when the item is gone. */
type Draft = { text: string; base: string; version: number; item: WritingItem | null; index: number; err: string | null; saving: boolean; conflict: Conflict | null;
  /** Esc was pressed with words typed: asked once whether to throw them away (a second Esc does; typing goes on and clears the question) */
  discard?: boolean };
/** A deleted item: a dashed bar in its place, with Undo. */
type Bar = { id: string; text: string; version: number; index: number; height: number; err: string | null; busy: boolean };
type ResetBar = { defaults: number; added: number; changed: number; undo: unknown; err: string | null; busy: boolean };
type Row = { kind: "item"; item: WritingItem } | { kind: "bar"; bar: Bar } | { kind: "orphan"; id: string; draft: Draft };

const NEW = "new";
const SOON = 160;   // the count shows from here on
const chars = (s: string) => Array.from(s).length;
const head = (s: string, n: number) => { const a = Array.from(s); return a.length > n ? `${a.slice(0, n).join("")}…` : s; };
const one = (s: string) => s.replace(/\s+/g, " ").trim();

/** "今天 14:05", "昨天 09:30", "12月16日"; "today 2:05 PM", "yesterday 9:30 AM", "Dec 16". In the user's own time zone. */
function whenText(locale: Locale, tz: string | null, at: string | null, now: number): string {
  if (!at) return "";
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return "";
  const zone = (() => { try { new Intl.DateTimeFormat("en-US", { timeZone: tz || undefined }); return tz || undefined; } catch { return undefined; } })();
  const day = (x: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(x);
  const time = locale === "en" ? new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(d)
    : new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
  if (day(d) === day(new Date(now))) return locale === "en" ? `today ${time}` : `今天 ${time}`;
  if (day(d) === day(new Date(now - 864e5))) return locale === "en" ? `yesterday ${time}` : `昨天 ${time}`;
  if (locale === "en") return new Intl.DateTimeFormat("en-US", { timeZone: zone, month: "short", day: "numeric" }).format(d);
  const [, m, dd] = day(d).split("-");
  return `${Number(m)}月${Number(dd)}日`;
}

export function WritingList({ locale, area, initial, locked, lockedTitle, lockedIntro, maxText, tz, now: now0 }: {
  locale: Locale; area: WritingArea; initial: WritingListData; locked: Words[]; lockedTitle: Words; lockedIntro: Words; maxText: number; tz: string | null; now: number;
}) {
  const t = tFor(locale);
  const [data, setData] = useState(initial);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [bars, setBars] = useState<Bar[]>([]);
  const [reset, setReset] = useState<ResetBar | null>(null);
  const [resetErr, setResetErr] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const resettingRef = useRef(false);
  const [asks, setAsks] = useState<Record<string, WritingItem>>({});   // "this one was just changed by your AI: delete it anyway?"
  const [rowErr, setRowErr] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<string | null>(null);
  const [blank, setBlank] = useState<string | null>(null);
  const [fresh, setFresh] = useState(false);
  const [now, setNow] = useState(now0);
  const root = useRef<HTMLDivElement>(null);
  const draftsRef = useRef<Record<string, Draft>>({});
  const dataRef = useRef(initial);
  const seq = useRef(0);
  const focusNext = useRef<string | null>(null);
  const savedTimer = useRef<number | undefined>(undefined);
  const name = area === "resume" ? t("简历写法", "How resumes are written") : t("简答题写法", "How answers are written");
  const shown = (i: WritingItem) => (i.is_default ? (locale === "en" ? i.en : i.zh) ?? i.text : i.text);

  // ------------------------------------------------------------------------------------------------ what the page holds
  const putDrafts = (next: Record<string, Draft>) => { draftsRef.current = next; setDrafts(next); };
  const put = (id: string, patch: Partial<Draft>) => { const d = draftsRef.current[id]; if (d) putDrafts({ ...draftsRef.current, [id]: { ...d, ...patch } }); };
  const drop = (id: string) => { const { [id]: _gone, ...rest } = draftsRef.current; void _gone; putDrafts(rest); };
  const focus = (selector: string) => { focusNext.current = selector; };

  /** The list as the server has it now. poll: read on its own (not after the user's own change): what changed is said, and an item
   *  the user is changing that changed meanwhile gets the amber box. */
  async function load(poll: boolean) {
    const mine = ++seq.current;
    let next: WritingListData | null = null;
    try {
      const r = await fetch(`/api/writing?area=${area}`, { cache: "no-store" });
      next = r.ok ? ((await r.json()) as { lists?: WritingListData[] }).lists?.[0] ?? null : null;
    } catch { next = null; }
    if (!next || mine !== seq.current) return;
    setNow(Date.now());
    if (poll) {
      const sig = (d: WritingListData) => `${d.items.map((i) => `${i.id}:${i.version}`).join(",")}|${JSON.stringify(d.ai_today)}`;
      setFresh(sig(next) !== sig(dataRef.current));
      const ds = { ...draftsRef.current };
      let touched = false;
      for (const [id, d] of Object.entries(ds)) {
        if (id === NEW || d.saving || d.conflict) continue;
        const cur = next.items.find((i) => i.id === id);
        if (!cur) { ds[id] = { ...d, conflict: { kind: "gone", at: null, by: null, loud: false } }; touched = true; }
        else if (cur.version !== d.version) { ds[id] = { ...d, conflict: { kind: "changed", current: cur, loud: false } }; touched = true; }
      }
      if (touched) putDrafts(ds);
    }
    dataRef.current = next;
    setData(next);
  }
  const mine = () => { seq.current++; };   // the user's own change: a reading started before it is not used

  useEffect(() => {
    publishWriting(area, { count: data.count, changed: data.changed, aiToday: data.ai_today.added + data.ai_today.changed + data.ai_today.removed > 0 });
  }, [area, data]);

  // read again when the window comes back, when the section is opened, and every 30 seconds while it is open
  const loadRef = useRef(load);
  useEffect(() => { loadRef.current = load; });
  useEffect(() => {
    const det = root.current?.closest("details");
    const again = () => void loadRef.current(true);
    const onVisible = () => { if (document.visibilityState === "visible") again(); };
    const onToggle = () => {
      if (det?.open) return again();
      // closed: the bars go, and the numbers close up
      setBars([]); setReset(null); setAsks({}); setRowErr({}); setFresh(false);
    };
    const timer = window.setInterval(() => { if (det?.open && document.visibilityState === "visible") again(); }, 30_000);
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", onVisible);
    det?.addEventListener("toggle", onToggle);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", onVisible);
      det?.removeEventListener("toggle", onToggle);
    };
  }, []);

  // after each drawing: a box as high as its words, and the keyboard where the last action said
  useLayoutEffect(() => {
    for (const el of root.current?.querySelectorAll<HTMLTextAreaElement>("textarea[data-editor]") ?? []) { el.style.height = "auto"; el.style.height = `${el.scrollHeight + 2}px`; }
    const sel = focusNext.current;
    if (!sel) return;
    const el = root.current?.querySelector<HTMLElement>(sel);
    if (!el) return;
    focusNext.current = null;
    el.focus();
    if (el instanceof HTMLTextAreaElement) el.setSelectionRange(el.value.length, el.value.length);
  });
  useEffect(() => () => window.clearTimeout(savedTimer.current), []);

  // ------------------------------------------------------------------------------------------------ the words of what went wrong
  const noLink = t("没存上，你写的还在框里。一般是网页刚重启，过几秒按回车再存一次。", "Not saved; what you wrote is still here. The app has probably just restarted: press Enter again in a few seconds.");
  const tooLong = (n: number) => t(`超过 ${maxText} 字，没存。删掉 ${n - maxText} 个字再按回车。`, `Over ${maxText} characters, not saved. Cut ${n - maxText} and press Enter.`);
  const keyLike = t("这条里有一串像密码或密钥的字，没存。去掉那串字再按回车。", "This has something that looks like a password or key, so it wasn't saved. Take it out and press Enter.");
  const fullNow = t(`没存：清单刚满 ${data.max} 条（你的 AI 刚加了一条）。你写的还在框里，删掉一条再按回车。`, `Not saved: the list just reached ${data.max} (your AI added one). What you wrote is still here; delete one, then press Enter.`);
  const failText = (r: Reply<unknown>, text: string) => {
    if (r.ok) return null;
    const c = r.code;
    if (c === "too_long") return tooLong(Number(r.data?.length) || chars(text));
    if (c === "key_shaped" || c === "looks_like_key") return keyLike;
    if (c === "list_full") return fullNow;
    if (c === "empty") return t("空的没存。要删这条请点「删」。", "An empty line isn't saved. To remove this one, press Delete.");
    return noLink;
  };

  // ------------------------------------------------------------------------------------------------ changing one
  function startEdit(item: WritingItem, index: number) {
    setBlank(null);
    setRowErr((e) => { const { [item.id]: _x, ...rest } = e; void _x; return rest; });
    if (draftsRef.current[item.id]) return focus(`[data-editor="${item.id}"]`);
    const words = shown(item);
    putDrafts({ ...draftsRef.current, [item.id]: { text: words, base: words, version: item.version, item, index, err: null, saving: false, conflict: null } });
    focus(`[data-editor="${item.id}"]`);
  }
  function startNew() {
    setBlank(null);
    if (!draftsRef.current[NEW]) putDrafts({ ...draftsRef.current, [NEW]: { text: "", base: "", version: 0, item: null, index: Infinity, err: null, saving: false, conflict: null } });
    focus(`[data-editor="${NEW}"]`);
  }
  function cancel(id: string) {
    // words were typed (or changed): Esc does not throw them away at once; it asks, and a second Esc does. Nothing changed: it closes, as before.
    const d = draftsRef.current[id];
    if (d && !d.saving && !d.discard && one(d.text) !== (id === NEW ? "" : one(d.base))) { put(id, { discard: true }); return; }
    drop(id);
    focus(id === NEW ? "[data-add]" : `[data-edit="${id}"]`);
  }
  function flash(id: string) {
    setSaved(id);
    window.clearTimeout(savedTimer.current);
    savedTimer.current = window.setTimeout(() => setSaved(null), 2000);
  }

  async function commit(id: string, how: "enter" | "blur" | "mine") {
    const d = draftsRef.current[id];
    if (!d || d.saving || (d.conflict && how !== "mine")) return;
    const text = one(d.text);
    if (!text || (id !== NEW && text === one(d.base) && how !== "mine")) {
      drop(id);
      if (id !== NEW && !text) setBlank(id);
      if (how === "enter") focus(id === NEW ? "[data-add]" : `[data-edit="${id}"]`);
      return;
    }
    // too long: not saved, and the box stays open with what was typed (a Chinese input method is never cut short)
    if (chars(text) > maxText) return put(id, { err: tooLong(chars(text)) });
    put(id, { saving: true, err: null, conflict: null });
    mine();
    const r = id === NEW
      ? await send<{ item: WritingItem }>("/api/writing", { action: "add", area, text })
      : await send<{ item: WritingItem }>("/api/writing", { action: "edit", area, id, text, version: d.version });
    if (r.ok) {
      // a changed item shows its new words at once (with "Changed by you"), not the old ones until the list is read again
      const item = r.data.item;
      if (id !== NEW && item && dataRef.current.items.some((i) => i.id === id)) {
        const next = { ...dataRef.current, items: dataRef.current.items.map((i) => (i.id === id ? item : i)) };
        dataRef.current = next;
        setData(next);
      }
      drop(id);
      flash(item?.id ?? id);
      if (how !== "blur") focus(`[data-edit="${r.data.item?.id ?? id}"]`);
      return load(false);
    }
    if (r.code === "changed" && r.data?.current) return put(id, { saving: false, conflict: { kind: "changed", current: r.data.current as WritingItem, loud: true } });
    if (r.code === "gone" || r.code === "not_found") {
      put(id, { saving: false, conflict: { kind: "gone", at: (r.data?.removed_at as string) ?? null, by: (r.data?.by as Who) ?? null, loud: true } });
      return load(false);
    }
    put(id, { saving: false, err: failText(r, text) });
  }

  /** The amber box: the user's words over what their AI changed, or the AI's words kept. */
  function takeMine(id: string) {
    const d = draftsRef.current[id];
    if (d?.conflict?.kind !== "changed") return;
    put(id, { version: d.conflict.current.version, base: shown(d.conflict.current) });
    void commit(id, "mine");
  }
  function keepTheirs(id: string) {
    drop(id);
    if (dataRef.current.items.some((i) => i.id === id)) focus(`[data-edit="${id}"]`);
    mine();
    void load(false);
  }
  async function saveAsNew(id: string) {
    const d = draftsRef.current[id];
    if (!d) return;
    const text = one(d.text);
    if (!text) return keepTheirs(id);
    put(id, { saving: true, err: null });
    mine();
    const r = await send<{ item: WritingItem }>("/api/writing", { action: "add", area, text });
    if (!r.ok) return put(id, { saving: false, err: failText(r, text) });
    drop(id);
    flash(r.data.item.id);
    focus(`[data-edit="${r.data.item.id}"]`);
    return load(false);
  }

  // ------------------------------------------------------------------------------------------------ deleting, and taking it back
  async function remove(item: WritingItem, index: number, version = item.version) {
    setBlank(null);
    const height = root.current?.querySelector<HTMLElement>(`[data-writing-item="${item.id}"]`)?.offsetHeight ?? 0;
    mine();
    const r = await send<{ removed: { id: string; version: number } }>("/api/writing", { action: "remove", area, id: item.id, version });
    setAsks((a) => { const { [item.id]: _x, ...rest } = a; void _x; return rest; });
    if (r.ok) {
      // the item leaves the list together with its bar coming in: never both at once (that pushed the numbers below it down by one)
      const next = { ...dataRef.current, items: dataRef.current.items.filter((i) => i.id !== item.id) };
      dataRef.current = next;
      setData(next);
      setBars((b) => [...b, { id: item.id, text: shown(item), version: r.data.removed.version, index, height, err: null, busy: false }]);
      focus(`[data-undo="${item.id}"]`);
      return load(false);
    }
    if (r.code === "changed" && r.data?.current) { setAsks((a) => ({ ...a, [item.id]: r.data!.current as WritingItem })); return load(false); }
    if (r.code === "gone" || r.code === "not_found") return load(false);
    setRowErr((e) => ({ ...e, [item.id]: t("没删掉：没连上网页。过几秒再点一次「删」。", "Not deleted: the app could not be reached. Press Delete again in a few seconds.") }));
  }
  async function undo(bar: Bar) {
    setBars((b) => b.map((x) => (x.id === bar.id ? { ...x, busy: true, err: null } : x)));
    mine();
    const r = await send("/api/writing", { action: "restore", area, id: bar.id, version: bar.version });
    if (r.ok) {
      setBars((b) => b.filter((x) => x.id !== bar.id));
      focus(`[data-del="${bar.id}"]`);
      return load(false);
    }
    const err = r.code === "list_full" ? t(`放不回去：清单已经 ${data.max} 条了。删掉一条再按撤销。`, `It can't go back: the list already has ${data.max}. Delete one, then press Undo.`)
      : r.code === "changed" || r.code === "gone" || r.code === "not_found" ? t("撤销不了：这条在别处已经放回去或改过了。", "This can't be undone: it was put back or changed elsewhere.")
      : t("没撤销：没连上网页。过几秒再按一次撤销。", "Not undone: the app could not be reached. Press Undo again in a few seconds.");
    setBars((b) => b.map((x) => (x.id === bar.id ? { ...x, busy: false, err } : x)));
    void load(false);
  }

  // ------------------------------------------------------------------------------------------------ the defaults again
  async function toDefaults() {
    // one at a time: a second press while the first is going would put an Undo of "already the defaults" over the real one
    if (resettingRef.current) return;
    resettingRef.current = true;
    setResetting(true);
    try {
      setResetErr(null);
      setBlank(null);
      mine();
      const r = await send<{ defaults: number; dropped: { added: number; changed: number }; undo: unknown }>("/api/writing", { action: "reset", area });
      if (!r.ok) return setResetErr(t("没恢复：没连上网页。过几秒再点一次。", "Not restored: the app could not be reached. Try again in a few seconds."));
      putDrafts({});
      setBars([]); setAsks({}); setRowErr({});
      // the list (and the count beside the title) is read first, so the Undo bar and the new count show together
      await load(false);
      setReset({ defaults: r.data.defaults, added: r.data.dropped?.added ?? 0, changed: r.data.dropped?.changed ?? 0, undo: r.data.undo, err: null, busy: false });
      focus("[data-undo-reset]");
    } finally {
      resettingRef.current = false;
      setResetting(false);
    }
  }
  async function undoReset() {
    if (!reset) return;
    setReset({ ...reset, busy: true, err: null });
    mine();
    const r = await send("/api/writing", { action: "restore_all", area, undo: reset.undo });
    if (!r.ok) {
      const err = r.status === 0 || r.code === "failed" ? t("没撤销：没连上网页。过几秒再按一次撤销。", "Not undone: the app could not be reached. Press Undo again in a few seconds.")
        : t("撤销不了：清单在别处又改过了。", "This can't be undone: the list was changed elsewhere since.");
      return setReset({ ...reset, busy: false, err });
    }
    // the list comes back first, then the bar goes: the count beside the title changes with it
    await load(false);
    setReset(null);
    focus("[data-reset], [data-edit]");
  }

  // ------------------------------------------------------------------------------------------------ drawing it
  // the rows: the list as it is, with a deleted item's bar and a box whose item is gone kept where they were
  const rows: Row[] = data.items.map((item) => ({ kind: "item", item }));
  const holes: { index: number; row: Row }[] = [
    ...bars.map((bar) => ({ index: bar.index, row: { kind: "bar", bar } as Row })),
    ...Object.entries(drafts).filter(([id]) => id !== NEW && !data.items.some((i) => i.id === id)).map(([id, draft]) => ({ index: draft.index, row: { kind: "orphan", id, draft } as Row })),
  ].sort((a, b) => a.index - b.index);
  for (const h of holes) rows.splice(Math.min(h.index, rows.length), 0, h.row);

  const ai = data.ai_today, aiAny = ai.added + ai.changed + ai.removed > 0;
  const aiParts = [
    ai.changed && t(`改了 ${ai.changed} 条`, `${ai.changed} changed`),
    ai.added && t(`加了 ${ai.added} 条`, `${ai.added} added`),
    ai.removed && t(`删了 ${ai.removed} 条`, `${ai.removed} removed`),
  ].filter(Boolean).join(t("、", ", "));
  const full = data.count >= data.max;
  const about = "max-w-3xl text-sm text-slate-600";

  const editor = (id: string, d: Draft, n: number) => {
    const len = chars(one(d.text)), over = len > maxText;
    const hint = `w-${area}-${id}-hint`, count = `w-${area}-${id}-count`, err = `w-${area}-${id}-err`;
    const c = d.conflict;
    const who = (by: Who | null) => (by === "user" ? t("另一个窗口里的你", "you, in another window") : t("你的 AI", "your AI"));
    return (
      <div className="min-w-0 flex-1">
        <textarea data-editor={id} rows={1} value={d.text} readOnly={d.saving}
          aria-label={id === NEW ? t(`新的第 ${n} 条`, `New item ${n}`) : t(`第 ${n} 条`, `Item ${n}`)}
          aria-invalid={over || !!d.err || undefined} aria-describedby={[hint, over && count, d.err && err].filter(Boolean).join(" ")}
          placeholder={id === NEW ? (area === "resume" ? t("例如：技能里 SQL 放第一个", "e.g. Put SQL first in skills") : t("例如：why company 两三句就够", "e.g. Keep \"why this company\" to two or three sentences")) : undefined}
          onChange={(e) => put(id, { text: e.target.value.replace(/\s*[\r\n]+\s*/g, " "), err: null, discard: false })}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") { e.preventDefault(); void commit(id, "enter"); }
            else if (e.key === "Escape") { e.preventDefault(); cancel(id); }
          }}
          onBlur={() => void commit(id, "blur")}
          className={`${field} resize-none overflow-hidden leading-6 transition-opacity motion-reduce:transition-none ${d.saving ? "opacity-60" : ""}`} />
        <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <span id={hint} className="text-sm text-slate-600">{t("按回车存，Esc 不改了", "Enter to save, Esc to cancel")}</span>
          {/* shows only when saving takes longer than 0.3 seconds */}
          <span aria-hidden={!d.saving} className={`text-sm text-slate-600 transition-opacity duration-0 ${d.saving ? "opacity-100 delay-300" : "opacity-0"}`}>{t("正在保存…", "Saving…")}</span>
          {len > SOON && <span id={count} data-count className={`ml-auto text-xs tabular-nums ${over ? "font-medium text-rose-700" : "text-slate-500"}`}>{len} / {maxText}</span>}
        </div>
        {d.discard && <p data-discard role="alert" className="mt-1 text-sm font-medium text-amber-900">{t("放弃刚打的字吗？再按一次 Esc 放弃；想留着就接着打字，按回车存。", "Throw away what you typed? Press Esc again to discard it; keep typing to keep it, Enter saves.")}</p>}
        {d.err && <p id={err} role="alert" className="mt-1 text-sm text-rose-700">{d.err}</p>}
        {c && (
          <div data-conflict={c.kind} role={c.loud ? "alert" : "status"} className={`mt-2 ${box.attention} p-3`}>
            {c.kind === "changed" ? (
              <>
                <p>{c.current.by === "user"
                  ? t(`这条刚在另一个窗口里被改过（${whenText(locale, tz, c.current.at, now)}），你的修改还没存。`, `This one was just changed in another window (${whenText(locale, tz, c.current.at, now)}); your edit isn't saved yet.`)
                  : t(`这条刚被你的 AI 改过（${whenText(locale, tz, c.current.at, now)}），你的修改还没存。`, `Your AI just changed this one (${whenText(locale, tz, c.current.at, now)}); your edit isn't saved yet.`)}</p>
                <p className="mt-1">{t(`现在是：「${shown(c.current)}」`, `It now says: "${shown(c.current)}"`)}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" disabled={d.saving} onClick={() => takeMine(id)} className={btn.primarySm}>{t("用我刚写的", "Use what I wrote")}</button>
                  <button type="button" disabled={d.saving} onClick={() => keepTheirs(id)} className={btn.secondarySm}>{c.current.by === "user" ? t("留现在的", "Keep what it says now") : t("留 AI 改的", "Keep your AI's")}</button>
                </div>
              </>
            ) : (
              <>
                <p>{c.by === "user"
                  ? t(`这条刚在另一个窗口里被删掉了${c.at ? `（${whenText(locale, tz, c.at, now)}）` : ""}。你写的还在框里。`, `This one was just removed in another window${c.at ? ` (${whenText(locale, tz, c.at, now)})` : ""}. What you wrote is still here.`)
                  : t(`这条刚被${who(c.by)}删掉了${c.at ? `（${whenText(locale, tz, c.at, now)}）` : ""}。你写的还在框里。`, `Your AI just removed this one${c.at ? ` (${whenText(locale, tz, c.at, now)})` : ""}. What you wrote is still here.`)}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" disabled={d.saving} onClick={() => void saveAsNew(id)} className={btn.primarySm}>{t("存成新的一条", "Save it as a new one")}</button>
                  <button type="button" disabled={d.saving} onClick={() => keepTheirs(id)} className={btn.secondarySm}>{t("不要了", "Discard it")}</button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  const source = (i: WritingItem) => {
    if (i.is_default || !i.at || !i.by) return null;
    const added = i.id.startsWith("u") && i.version <= 1;
    const recent = i.by === "ai" && now - new Date(i.at).getTime() < 864e5;
    const when = whenText(locale, tz, i.at, now);
    const words = i.by === "ai"
      ? (added ? t(`你的 AI 加的 · ${when}`, `Added by your AI · ${when}`) : t(`你的 AI 改的 · ${when}`, `Changed by your AI · ${when}`))
      : (added ? t(`你加的 · ${when}`, `Added by you · ${when}`) : t(`你改过 · ${when}`, `Changed by you · ${when}`));
    return <span data-source={i.by} suppressHydrationWarning className={`text-xs ${recent ? "text-blue-800" : "text-slate-500"}`}>{recent && <span aria-hidden>● </span>}{words}</span>;
  };

  const resetWords = (r: ResetBar) => {
    const zh = [r.added && `你加的 ${r.added} 条`, r.changed && `改过的 ${r.changed} 条`].filter(Boolean);
    const en = [r.added && (r.added === 1 ? "the one you added" : `the ${r.added} you added`), r.changed && (r.changed === 1 ? "the one you changed" : `the ${r.changed} you changed`)].filter(Boolean) as string[];
    const plural = r.added + r.changed > 1;
    return t(`恢复成默认 ${r.defaults} 条了。${zh.length ? `${zh.join("、")}${zh.length > 1 ? "都" : ""}去掉了。` : ""}`,
      `Back to the ${r.defaults} defaults.${en.length ? ` ${en.join(" and ").replace(/^t/, "T")} ${plural ? "are" : "is"} gone.` : ""}`);
  };

  return (
    <div ref={root} data-writing={area}>
      <p className={about}>
        {area === "resume" ? t("写简历时照这几条写。", "Resumes are written by these. ")
          : t("用在 why company、why role 和申请表上要写一段话的题。写稿时照这几条写。", "Used for \"why this company\", \"why this role\" and the written questions on application forms. Answers are written by these. ")}
        {t("点一条就能改，改完按回车或点别处就存好了。只管之后新做的材料；已经做好的不会自己变，要按新的写，在那份材料上点【重新定制】。",
          "Click one to change it; press Enter or click elsewhere and it is saved. They apply to new materials only; ones already made stay as they are. To redo one, press \"Tailor again\" on it.")}
      </p>
      <p className={`mt-1 ${about}`}>
        {t("也可以跟你的 AI 说，比如：", "You can also tell your AI, for example: ")}
        <span className="text-slate-800">{area === "resume" ? t("「以后技能里 SQL 放第一个」", "\"From now on, put SQL first in my skills\"") : t("「以后 why company 两三句就够」", "\"From now on, keep 'why this company' to two or three sentences\"")}</span>
      </p>
      <p className={`mt-1 ${about}`}>
        {t("这里只管怎么写。要加经历、论文、证书，", "This is only about how things are written. To add experience, papers or certificates, ")}
        <Link href="/profile#facts" className={link}>{t("去我的档案 →", "go to Profile →")}</Link>
      </p>

      {/* what the user's AI changed in this list today, one line (no box); "just updated" when it was read on its own just now */}
      <p role="status" data-ai-today className={`max-w-3xl text-sm text-slate-700 ${aiAny ? "mt-3" : ""}`}>
        {aiAny && <>
          {fresh && <span className="font-medium">{t("刚更新：", "Just updated: ")}</span>}
          {t(`你的 AI 今天改过这张清单：${aiParts}。不想要的，可以在`, `Your AI changed this list today: ${aiParts}. To take any of it back, go to `)}
          <Link href="/ai-log" className={link}>{t("「AI 记录」里撤回 →", "AI activity →")}</Link>
        </>}
      </p>

      {reset && (
        <div data-reset-bar className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-2.5">
          <p className="min-w-0 flex-1 text-sm text-slate-800">{resetWords(reset)}</p>
          <button type="button" data-undo-reset disabled={reset.busy} aria-busy={reset.busy} onClick={() => void undoReset()} className={btn.secondarySm}
            aria-label={t("撤销：把清单换回恢复默认之前的样子", "Undo: put the list back as it was")}>{t("撤销", "Undo")}</button>
          {reset.err && <p role="alert" className="basis-full text-sm text-rose-700">{reset.err}</p>}
        </div>
      )}

      {rows.length > 0 && (
        <ol className="mt-3 max-w-3xl divide-y divide-slate-200 rounded-lg border border-slate-200" aria-label={name}>
          {rows.map((row, index) => {
            const n = index + 1;
            if (row.kind === "bar") {
              const b = row.bar;
              return (
                <li key={`bar-${b.id}`} data-writing-bar={b.id} style={b.height ? { minHeight: `${b.height}px` } : undefined} className="flex flex-col justify-center px-2 py-1.5">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border-2 border-dashed border-slate-300 bg-slate-50 px-3 py-2">
                    <p className="min-w-0 flex-1 text-sm text-slate-700">{t(`删掉了：「${head(b.text, 40)}」`, `Removed: "${head(b.text, 40)}"`)}</p>
                    <button type="button" data-undo={b.id} disabled={b.busy} aria-busy={b.busy} onClick={() => void undo(b)} className={btn.secondarySm}
                      aria-label={t(`撤销删除第 ${n} 条：${head(b.text, 20)}`, `Undo removing item ${n}: ${head(b.text, 20)}`)}>{t("撤销", "Undo")}</button>
                    {b.err && <p role="alert" className="basis-full text-sm text-rose-700">{b.err}</p>}
                  </div>
                </li>
              );
            }
            if (row.kind === "orphan") return (
              <li key={`orphan-${row.id}`} data-writing-item={row.id} className="flex gap-3 px-3 py-2 sm:px-4">
                <span className="w-5 shrink-0 pt-2 text-right text-sm tabular-nums text-slate-500">{n}</span>
                {editor(row.id, row.draft, n)}
              </li>
            );
            const i = row.item, d = drafts[i.id], words = shown(i), ask = asks[i.id];
            const meta = source(i);
            return (
              <li key={i.id} data-writing-item={i.id} className="flex gap-3 px-3 py-2 sm:px-4">
                {/* pt-2.5: the number's 20px line on the middle of the item's first 24px line */}
                <span className="w-5 shrink-0 pt-2.5 text-right text-sm tabular-nums text-slate-500">{n}</span>
                <div className="min-w-0 flex-1">
                  {d ? editor(i.id, d, n) : (
                    <div className="flex flex-col sm:flex-row sm:items-start sm:gap-3">
                      <div role="button" tabIndex={0} data-text={i.id} onClick={() => startEdit(i, index)}
                        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); startEdit(i, index); } }}
                        className={`min-w-0 flex-1 cursor-text rounded-sm py-2 text-sm leading-6 text-slate-900 hover:bg-slate-50 ${focusRing}`}>{words}</div>
                      <div className="flex shrink-0 gap-4">
                        <button type="button" data-edit={i.id} onClick={() => startEdit(i, index)} className={`inline-flex min-h-10 items-center text-sm ${btn.text}`}
                          aria-label={t(`改第 ${n} 条：${head(words, 20)}`, `Edit item ${n}: ${head(words, 20)}`)}>{t("改", "Edit")}</button>
                        <button type="button" data-del={i.id} onClick={() => void remove(i, index)}
                          className={`inline-flex min-h-10 items-center rounded-sm text-sm text-rose-700 underline underline-offset-2 hover:text-rose-900 ${focusRing}`}
                          aria-label={t(`删第 ${n} 条：${head(words, 20)}`, `Delete item ${n}: ${head(words, 20)}`)}>{t("删", "Delete")}</button>
                      </div>
                    </div>
                  )}
                  {(meta || saved === i.id || (i.said && !d)) && (
                    <div className="flex flex-wrap items-baseline gap-x-3">
                      {meta}
                      {saved === i.id && <span role="status" data-saved className="text-xs font-medium text-emerald-700">{t("已保存", "Saved")}</span>}
                      {i.said && !d && (
                        <details className="group/said basis-full text-xs text-slate-500 sm:basis-auto">
                          <summary className={`inline-flex min-h-8 cursor-pointer list-none items-center rounded-sm [&::-webkit-details-marker]:hidden ${focusRing}`}>
                            {t("你当时说的", "What you said")}<span aria-hidden className="ml-1 group-open/said:hidden">▸</span><span aria-hidden className="ml-1 hidden group-open/said:inline">▾</span>
                          </summary>
                          <p className="mt-1 whitespace-pre-wrap rounded bg-slate-50 p-2 text-slate-700">{i.said}</p>
                        </details>
                      )}
                    </div>
                  )}
                  {blank === i.id && <p role="status" className="text-sm text-amber-800">{t("空的没存。要删这条请点「删」。", "An empty line isn't saved. To remove this one, press Delete.")}</p>}
                  {rowErr[i.id] && <p role="alert" className="text-sm text-rose-700">{rowErr[i.id]}</p>}
                  {ask && (
                    <div data-ask-delete role="alert" className={`mt-2 ${box.attention} p-3`}>
                      <p>{t(`这条刚被你的 AI 改过，现在是：「${shown(ask)}」。还要删吗？`, `Your AI just changed this one. It now says: "${shown(ask)}". Delete it anyway?`)}</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button type="button" onClick={() => void remove(ask, index, ask.version)} className={btn.primarySm}>{t("删掉", "Delete")}</button>
                        <button type="button" onClick={() => { setAsks((a) => { const { [i.id]: _x, ...rest } = a; void _x; return rest; }); focus(`[data-del="${i.id}"]`); }} className={btn.secondarySm}>{t("留着", "Keep it")}</button>
                      </div>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
          {drafts[NEW] && (
            <li data-writing-item={NEW} className="flex gap-3 px-3 py-2 sm:px-4">
              <span className="w-5 shrink-0 pt-2 text-right text-sm tabular-nums text-slate-500">{rows.length + 1}</span>
              {editor(NEW, drafts[NEW], rows.length + 1)}
            </li>
          )}
        </ol>
      )}
      {rows.length === 0 && drafts[NEW] && (
        <ol className="mt-3 max-w-3xl rounded-lg border border-slate-200" aria-label={name}>
          <li data-writing-item={NEW} className="flex gap-3 px-3 py-2 sm:px-4">
            <span className="w-5 shrink-0 pt-2 text-right text-sm tabular-nums text-slate-500">1</span>
            {editor(NEW, drafts[NEW], 1)}
          </li>
        </ol>
      )}

      {data.count === 0 && !drafts[NEW] ? (
        <div data-writing-empty className={`mt-3 max-w-3xl ${empty.frame}`}>
          <p className={empty.title}>{t(`${name}是空的`, `${name} is empty`)}</p>
          <p className={empty.text}>{t("现在只按下面「不能改」的几条写，其他由写稿的 AI 自己拿主意。", "Only the fixed rules below apply now; the rest is up to the AI that writes.")}</p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
            <button type="button" data-reset disabled={resetting} aria-busy={resetting} onClick={() => void toDefaults()} className={btn.primary}>{t(`恢复默认的 ${data.defaults} 条`, `Restore the ${data.defaults} defaults`)}</button>
            <button type="button" data-add onClick={startNew} className={`min-h-10 text-sm ${btn.text}`}>{t("加一条自己的", "Add your own")}</button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex max-w-3xl flex-col gap-2 sm:flex-row sm:items-center">
          {full ? (
            <p data-writing-full className="text-sm text-amber-800">{t(`已经 ${data.max} 条了，最多 ${data.max} 条。删掉或合并一条再加。`, `This list is full (${data.max} at most). Delete or merge one to add another.`)}</p>
          ) : !drafts[NEW] && (
            <button type="button" data-add onClick={startNew} className={`${btn.secondary} w-full sm:w-auto`}>{t("＋ 加一条", "+ Add one")}</button>
          )}
          {data.changed && (
            <button type="button" data-reset disabled={resetting} aria-busy={resetting} onClick={() => void toDefaults()} className={`min-h-10 self-start text-sm sm:ml-auto sm:self-auto ${btn.text}`}>{t("恢复默认", "Restore the defaults")}</button>
          )}
        </div>
      )}
      {resetErr && <p role="alert" className="mt-2 text-sm text-rose-700">{resetErr}</p>}

      {/* the rules that cannot be changed: always shown, never folded (UI设计规范 4.9) */}
      <div data-writing-locked className={`mt-5 max-w-3xl ${box.neutral}`}>
        <p className="font-semibold text-slate-900">{t(lockedTitle.zh, lockedTitle.en)}</p>
        <p className="mt-1">{t(lockedIntro.zh, lockedIntro.en)}</p>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          {locked.map((l) => <li key={l.en}>{t(l.zh, l.en)}</li>)}
        </ul>
      </div>
    </div>
  );
}
