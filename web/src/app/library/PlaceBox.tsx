"use client";
import { useEffect, useId, useRef, useState } from "react";
import { focusRing } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";
import { joinPlaces, MAX_PLACES } from "@/lib/library-core";
import { STATE_NAMES, stateLabel, stateZh } from "@/lib/place";
import { PAGE_SHOWN_AGAIN } from "./SearchForm";

// The search page's place box (docs/specs/地点联想_设计.md): type a city, a state or "remote", in Chinese or English,
// and pick from what the job pool has. Several places can be picked: each picked one stands in the box as a small label with
// its own ×, Backspace in an empty box takes the last one away. The value sent is in a hidden input: the picked suggestions'
// values ("Chicago, IL;CA;remote"), plus the typed text when something is typed but not picked, which the page reads
// (library/place.ts resolvePlace). "不限地点" replaces all of them.
// A combobox in the ARIA sense: arrows move, Enter picks, Escape closes then clears.
// label: states are English in both languages ("New Jersey (NJ)"); hint: the Chinese name, a small grey note, Chinese interface only.
type Item = { value: string; label: string; kind: "city" | "state" | "region" | "remote" | "any"; count?: number; hint?: string };

// When /api/places cannot be reached: states, the Bay Area and "remote" from the local list, without counts.
function offline(text: string, locale: Locale): Item[] {
  const q = text.trim().replace(/\s*\(([A-Za-z]{2})\)$/, (m, c: string) => (STATE_NAMES[c.toUpperCase()] ? "" : m)), lq = q.toLowerCase();
  const labelled = /\(([A-Za-z]{2})\)$/.exec(text.trim());
  if (!q) return [];
  const zh = locale === "zh";
  const out: Item[] = Object.entries(STATE_NAMES)
    .filter(([code, [en, zhName]]) => code.toLowerCase() === lq || (labelled && code === labelled[1].toUpperCase() && en.toLowerCase() === lq) || en.toLowerCase().startsWith(lq) || zhName.startsWith(q))
    // "Washington" is the state before the district: the one whose name is exactly what was typed comes first
    // a typed state code ("MA", "AL") is that state first; then the state whose name is what was typed; then the shorter name
    .sort(([ca, [a]], [cb, [b]]) => Number(cb.toLowerCase() === lq) - Number(ca.toLowerCase() === lq) || Number(b.toLowerCase() === lq) - Number(a.toLowerCase() === lq) || a.length - b.length)
    // "LA" typed by hand is Los Angeles, so Louisiana is sent with its name (lib/place-input-core.mjs placeParam)
    .map(([code]) => ({ value: code === "LA" ? stateLabel(code) : code, label: stateLabel(code), kind: "state" as const, ...(zh ? { hint: stateZh(code) } : {}) }));
  if (/^(sf |san francisco )?bay( area)?$/i.test(q) || q.startsWith("湾") || q.startsWith("旧金山湾"))
    out.unshift({ value: "bay-area", label: "SF Bay Area", kind: "region", ...(zh ? { hint: "旧金山湾区" } : {}) });
  if ("remote".startsWith(lq) || "远程".startsWith(q)) out.push({ value: "remote", label: "Remote", kind: "remote" });
  return out.slice(0, 8);
}

export type Picked = { value: string; label: string };

/** placeholder: what an empty box means (the library: "my places: CA, WA"); changed: the box is not at its default (a thicker
 *  blue frame); id: for a visible label. The first suggestion is always "anywhere" (value "any"). places: what the address has. */
export function PlaceBox({ name, places: initPlaces, typed: initTyped = "", locale, placeholder, changed = false, id: inputId, className = "w-full sm:w-56" }: {
  name: string; places: Picked[]; locale: Locale; placeholder?: string; changed?: boolean; id?: string; className?: string;
  /** a text of the address that is not a place: it stays typed in the box, so its spelling can be put right */
  typed?: string;
}) {
  const t = tFor(locale);
  const id = useId();
  const listId = `${id}-list`;
  const [text, setText] = useState(initTyped);
  const [said, setSaid] = useState("");   // the last place taken away, for screen readers
  const [picked, setPicked] = useState<Picked[]>(initPlaces);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Item[] | null>(null);
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const load = (q: string) => {
    clearTimeout(timer.current);
    const n = ++seq.current;
    timer.current = setTimeout(async () => {
      let got: Item[];
      try {
        const r = await fetch(`/api/places?q=${encodeURIComponent(q.trim())}&lang=${locale}`);
        if (!r.ok) throw new Error(String(r.status));
        got = await r.json();
        if (!Array.isArray(got)) throw new Error("bad");
      } catch {
        got = offline(q, locale);
      }
      if (n === seq.current) { setItems(got); setActive(-1); }
    }, q.trim() ? 150 : 0);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  // back or forward to this page: the box shows the place of the address again, as SearchForm does for the other fields
  useEffect(() => {
    const again = () => { clearTimeout(timer.current); seq.current += 1; setText(initTyped); setPicked(initPlaces); setItems(null); setOpen(false); setActive(-1); };
    window.addEventListener(PAGE_SHOWN_AGAIN, again);
    return () => window.removeEventListener(PAGE_SHOWN_AGAIN, again);
  }, [initPlaces, initTyped]);

  const show = () => { setOpen(true); if (items === null) load(text); };
  const full = picked.length >= MAX_PLACES;
  // a picked place is added (anywhere replaces them all, and a place replaces "anywhere"); the box is emptied for the next one
  const pick = (it: Item) => {
    setPicked((ps) => it.value === "any" ? [{ value: it.value, label: it.label }]
      : ps.some((p) => p.value === it.value) || ps.filter((p) => p.value !== "any").length >= MAX_PLACES ? ps.filter((p) => p.value !== "any")
      : [...ps.filter((p) => p.value !== "any"), { value: it.value, label: it.label }]);
    const real = picked.filter((p) => p.value !== "any");
    setSaid(it.value === "any" ? t(`已选 ${it.label}`, `Chose ${it.label}`) : real.some((p) => p.value === it.value) ? t(`${it.label} 已经选了`, `${it.label} is already chosen`)
      : real.length >= MAX_PLACES ? t(`最多选 ${MAX_PLACES} 个地点，没有加上 ${it.label}`, `Up to ${MAX_PLACES} places: ${it.label} was not added`) : t(`已加上 ${it.label}`, `Added ${it.label}`));
    setText(""); setOpen(false); setActive(-1); setItems(null);
    input.current?.focus();
  };
  const gone = (p: Picked | undefined) => { if (p) setSaid(t(`已去掉 ${p.label}`, `Removed ${p.label}`)); };
  const drop = (v: string) => { gone(picked.find((p) => p.value === v)); setPicked((ps) => ps.filter((p) => p.value !== v)); input.current?.focus(); };
  const clear = () => { setText(""); setPicked([]); setItems(null); setActive(-1); load(""); input.current?.focus(); };
  const typed = text.trim();
  const sent = picked.some((p) => p.value === "any") && !typed ? "any" : joinPlaces([...picked.filter((p) => p.value !== "any").map((p) => p.value), ...(typed ? [typed] : [])]);

  const anywhere: Item = { value: "any", label: t("不限地点", "Anywhere"), kind: "any" };
  const list = items === null ? [] : [anywhere, ...items.filter((it) => !picked.some((p) => p.value === it.value))];
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) { show(); return; }
      if (!list.length) return;
      const n = list.length;
      setActive((a) => (e.key === "ArrowDown" ? (a >= n - 1 ? 0 : a + 1) : (a <= 0 ? n - 1 : a - 1)));
    } else if (e.key === "Enter") {
      if (open && active >= 0 && list[active]) { e.preventDefault(); pick(list[active]); }
      // else the form is sent with what is typed; the page reads it
    } else if (e.key === "Escape") {
      if (open) { e.preventDefault(); setOpen(false); setActive(-1); }
      else if (text) { e.preventDefault(); setText(""); setItems(null); setOpen(false); }
    } else if (e.key === "Backspace" && !text && picked.length) {
      e.preventDefault();
      gone(picked[picked.length - 1]);
      setPicked((ps) => ps.slice(0, -1));
    }
  };

  // all open jobs there, every level: the search below may show fewer (it starts with intern and entry level)
  const count = (it: Item) => it.count == null ? "" : it.count === 0 ? t("现在没有岗位", "no jobs now") : t(`库里 ${it.count} 个`, `${it.count} open`);
  const kind = (it: Item) => it.kind === "state" ? t("州", "state") : "";
  const empty = !text.trim();
  // a state typed by name that has no job now ("Maine"): say so, instead of offering other places
  const typedState = offline(text, locale).find((i) => i.kind === "state" && [i.label.toLowerCase(), i.value.toLowerCase(), i.label.replace(/\s*\(..\)$/, "").toLowerCase()].includes(text.trim().toLowerCase()));
  const noJobsState = typedState?.label;

  const some = picked.length > 0 || !!text;
  return (
    <div className={`relative ${className}`}>
      <input type="hidden" name={name} value={sent} />
      {/* the box: the picked places as small labels, then the text to type in; a click anywhere in it puts the keyboard there */}
      <div onMouseDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); input.current?.focus(); } }}
        className={`flex h-full min-h-10 w-full flex-wrap items-center gap-1 rounded-md bg-white py-1 pl-1.5 text-sm ${changed ? "border-2 border-blue-600" : "border border-slate-300"} focus-within:outline-2 focus-within:outline-offset-0 focus-within:outline-blue-600 ${some ? "pr-10" : "pr-3"}`}>
        {picked.map((p) => (
          <span key={p.value} className="inline-flex max-w-full items-center rounded bg-blue-50 pl-1.5 text-xs leading-6 text-blue-900 ring-1 ring-inset ring-blue-200" data-place-picked={p.value}>
            <span className="truncate">{p.label}</span>
            <button type="button" aria-label={t(`去掉地点：${p.label}`, `Remove place: ${p.label}`)} onMouseDown={(e) => e.preventDefault()} onClick={() => drop(p.value)}
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded text-sm text-blue-700 hover:bg-blue-100 ${focusRing}`}><span aria-hidden>×</span></button>
          </span>
        ))}
      <input
        ref={input}
        id={inputId}
        type="text"
        role="combobox"
        aria-label={t("地点", "Place")}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && active >= 0 ? `${id}-o${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder={picked.length ? (full ? "" : t("再加一个地点", "Add another place")) : placeholder ?? t("城市、州或 remote","City, state or remote")}
        value={text}
        // typing a place takes "anywhere" away: what is typed is what is searched
        onChange={(e) => { setText(e.target.value); setPicked((ps) => ps.filter((p) => p.value !== "any")); setOpen(true); load(e.target.value); }}
        aria-describedby={picked.length ? `${id}-picked` : undefined}
        onFocus={show}
        onClick={show}
        onBlur={() => { setOpen(false); setActive(-1); }}
        onKeyDown={onKey}
        // the frame is the box around it (focus-within); the text takes the rest of the line, or a line of its own
        className="min-h-7 min-w-20 flex-1 bg-transparent px-1.5 py-1 text-sm outline-none placeholder:text-slate-500"
      />
      </div>
      {/* what is picked, for screen readers (the labels are outside the text box); and what was just taken away */}
      {picked.length > 0 && <span id={`${id}-picked`} className="sr-only">{t(`已选：${picked.map((p) => p.label).join("、")}`, `Chosen: ${picked.map((p) => p.label).join(", ")}`)}</span>}
      <span className="sr-only" role="status">{said}</span>
      {full && open && <p className="mt-1 text-xs text-slate-600" role="status" data-places-full>{t(`最多选 ${MAX_PLACES} 个地点，先去掉一个再加。`, `Up to ${MAX_PLACES} places. Remove one to add another.`)}</p>}
      {some && (
        <button type="button" aria-label={t("清空地点", "Clear places")} onMouseDown={(e) => e.preventDefault()} onClick={clear}
          className={`absolute right-0 top-0 flex h-10 w-10 items-center justify-center rounded text-slate-500 hover:bg-slate-100 hover:text-slate-700 ${focusRing}`}>
          <span aria-hidden>×</span>
        </button>
      )}
      {open && (
        <div className="absolute left-0 right-0 top-full z-20 sm:right-auto sm:w-96 mt-1 overflow-hidden rounded-md border border-slate-200 bg-white shadow-lg">
          {empty && <p className="px-3 pt-2 pb-1 text-xs text-slate-500">{t("打城市或州名，中英文都行；也可以打 remote。", "Type a city or state, or “remote”.")}{!!items?.length && t(" 岗位最多的城市：", " Cities with the most jobs:")}</p>}
          <ul id={listId} role="listbox" aria-label={t("地点建议", "Place suggestions")}>
            {list.map((it, i) => (
              <li key={`${it.kind}:${it.value}`} id={`${id}-o${i}`} role="option" aria-selected={i === active}
                onMouseDown={(e) => e.preventDefault()} onClick={() => pick(it)} onMouseEnter={() => setActive(i)}
                className={`flex min-h-11 cursor-pointer items-center justify-between gap-3 px-3 py-2 text-sm sm:min-h-9 ${i === active ? "bg-blue-50 text-blue-900" : "text-slate-800"}`}>
                <span className="flex min-w-0 items-baseline gap-1.5"><span className="truncate">{it.label}</span>{it.hint && locale === "zh" && <span className="shrink-0 whitespace-nowrap text-xs text-slate-500">{it.hint}</span>}</span>
                <span className="shrink-0 text-xs text-slate-500">{[kind(it), count(it)].filter(Boolean).join(" · ")}</span>
              </li>
            ))}
          </ul>
          {!empty && items !== null && items.length === 0 && (
            <p className="px-3 py-2 text-sm text-slate-500" role="status">{noJobsState
              ? t(`${noJobsState} 现在没有岗位。`, `No jobs in ${noJobsState} right now.`)
              : t("岗位库里没有这个地点的岗位。试试州名，或换个写法。", "No jobs in that place. Try the state, or another spelling.")}</p>
          )}
        </div>
      )}
    </div>
  );
}
