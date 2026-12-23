"use client";
import { useEffect, useId, useRef, useState } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import { FUNCTION } from "@/lib/labels";
import { dirSuggestions } from "./dir-suggest";
import { PAGE_SHOWN_AGAIN } from "./SearchForm";

// The job library's direction box: type a few letters or characters ("数据", "swe", "产品") and pick from the directions that fit,
// or open the whole list with the arrow keys or a click. A combobox in the ARIA sense, like the place box: arrows move, Enter
// picks, Escape closes then puts back what was chosen. The ✓ marks the direction chosen now. A pick is searched at once (as the lists beside it are). The value sent is in
// a hidden input: "" (my directions, or any without a profile), "any", or a direction's key.
type Item = { value: string; label: string };

/** mine: the user's own directions in words ("数据分析、软件工程"), "" without them. onPick: the form is sent. */
export function DirBox({ id: inputId, name, value: initValue, mine, locale, changed, onPick, className = "" }: {
  id?: string; name: string; value: string; mine: string; locale: Locale; changed: boolean; onPick: (form: HTMLFormElement | null) => void; className?: string;
}) {
  const t = tFor(locale);
  const id = useId();
  const listId = `${id}-list`;
  const head: Item[] = mine ? [{ value: "", label: t(`我的方向（${mine}）`, `Mine (${mine})`) }, { value: "any", label: t("不限", "Any") }] : [{ value: "", label: t("不限", "Any") }];
  const labelOf = (v: string) => head.find((h) => h.value === v)?.label ?? (FUNCTION[v]?.[locale] || head[0].label);
  const [value, setValue] = useState(initValue);
  const [text, setText] = useState(labelOf(initValue));
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const hidden = useRef<HTMLInputElement>(null);
  // what is typed: while the box still shows the chosen direction, the whole list is offered
  const typed = text === labelOf(value) ? "" : text;
  const list: Item[] = [...(typed ? [] : head), ...dirSuggestions(typed).map((k) => ({ value: k, label: FUNCTION[k][locale] }))];

  useEffect(() => {
    const again = () => { setValue(initValue); setText(labelOf(initValue)); setOpen(false); setActive(-1); };
    window.addEventListener(PAGE_SHOWN_AGAIN, again);
    return () => window.removeEventListener(PAGE_SHOWN_AGAIN, again);
  });

  const pick = (it: Item) => {
    setOpen(false); setActive(-1);
    setText(labelOf(it.value));
    if (it.value === value) return;
    setValue(it.value);
    // the hidden input is written before the form is read
    if (hidden.current) hidden.current.value = it.value;
    onPick(input.current?.form ?? null);
  };
  const putBack = () => { setText(labelOf(value)); setOpen(false); setActive(-1); };
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) { setOpen(true); return; }
      const n = list.length;
      if (!n) return;
      setActive((a) => (e.key === "ArrowDown" ? (a >= n - 1 ? 0 : a + 1) : (a <= 0 ? n - 1 : a - 1)));
    } else if (e.key === "Enter") {
      // Enter picks the marked direction, or the first that fits what is typed; never sends the form with a half-typed direction
      if (open || typed) {
        e.preventDefault();
        const it = list[active >= 0 ? active : 0];
        if (it && (active >= 0 || typed)) pick(it); else putBack();
      }
    } else if (e.key === "Escape") {
      if (open || typed) { e.preventDefault(); putBack(); }
    }
  };

  return (
    <div className={`relative ${className}`}>
      <input ref={hidden} type="hidden" name={name} value={value} />
      <input
        ref={input}
        id={inputId}
        type="text"
        role="combobox"
        data-focus-key={name}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && active >= 0 ? `${id}-o${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        value={text}
        onChange={(e) => { setText(e.target.value); setOpen(true); setActive(-1); }}
        // the list opens on a click, on typing or on the arrow keys, not on focus: the keyboard comes back here after a pick (Filters),
        // and Tab only passes through
        onFocus={(e) => e.currentTarget.select()}
        onClick={() => setOpen(true)}
        onBlur={putBack}
        onKeyDown={onKey}
        className={`min-h-10 w-full rounded-md bg-white py-2 pl-3 pr-8 text-sm text-slate-900 ${changed ? "border-2 border-blue-600" : "border border-slate-300"} placeholder:text-slate-500 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-blue-600`}
      />
      <span aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-500">▾</span>
      {open && (
        <div className="absolute left-0 top-full z-20 mt-1 max-h-80 w-full min-w-64 overflow-y-auto rounded-md border border-slate-200 bg-white shadow-lg">
          <ul id={listId} role="listbox" aria-label={t("方向", "Direction")}>
            {list.map((it, i) => (
              <li key={it.value || "mine"} id={`${id}-o${i}`} role="option" aria-selected={i === active}
                onMouseDown={(e) => e.preventDefault()} onClick={() => pick(it)} onMouseEnter={() => setActive(i)}
                className={`flex min-h-11 cursor-pointer items-center gap-2 px-3 py-2 text-sm sm:min-h-9 ${i === active ? "bg-blue-50 text-blue-900" : "text-slate-800"}`}>
                <span aria-hidden className="w-3 shrink-0 text-blue-700">{it.value === value ? "✓" : ""}</span><span>{it.label}</span>
              </li>
            ))}
          </ul>
          {list.length === 0 && <p className="px-3 py-2 text-sm text-slate-500" role="status">{t("没有这个方向。换个说法试试，比如“数据”“软件”“产品”。", "No direction like that. Try another word, like “data”, “software” or “product”.")}</p>}
        </div>
      )}
    </div>
  );
}
