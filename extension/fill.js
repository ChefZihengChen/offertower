// Helpers for putting values into forms built with React (Greenhouse, Ashby) and plain HTML (Lever). They set values
// the way a person's typing would arrive, so the page's own code sees them. Nothing here ever submits a form.
(() => {
  const J = (globalThis.__jh = globalThis.__jh || {});

  const norm = (s) => String(s == null ? "" : s).toLowerCase().replace(/[‘’]/g, "'").replace(/[*✱]/g, "").replace(/\s+/g, " ").trim();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // While a page fills a form it registers itself here (setLive): { stopped(): the user's permission is gone and this page must not
  // write any more, check(): ask again whether it still is (the page keeps its own rhythm, about every 300 ms; it may throw
  // to stop its work) }. Every wait, and every write and click below, looks at it, so a stop is not missed by a wait that is
  // running (a place box waiting for suggestions) or by a write that comes after one. The check lives here, in the shared
  // functions, not at each call site.
  let live = null;
  const halted = () => !!(live && live.stopped && live.stopped());
  // mine(): the person has taken over the box being written right now (a real key press or click in it): every further step of
  // this field (typing, choosing, clicking, the follow-up write) is skipped, and nothing is cleaned up (what they left is theirs).
  const yielded = () => !!(live && live.mine && live.mine());
  async function waitFor(fn, ms = 4000, step = 120) {
    const end = Date.now() + ms;
    for (;;) {
      if (halted() || yielded() || intrusion) return null;
      if (live && live.check && (await live.check()) === false) return null;
      const v = fn();
      if (v || Date.now() > end) return v;
      await sleep(step);
    }
  }
  const visible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));

  /** The item whose text says the same as want: exact, then starts with, then contains. */
  function best(items, want, text) {
    const w = norm(want);
    if (!w) return null;
    const t = items.map((x) => [x, norm(text(x))]);
    // each looser test counts only when it points at one option: "Yes" with "Yes, I will need sponsorship" and
    // "Yes, I am authorized" both offered is the user's to answer, not the first one's
    const one = (f) => { const all = t.filter(f); return all.length === 1 ? all[0] : all.length ? false : null; };
    for (const f of [([, s]) => s === w, ([, s]) => s.startsWith(w + ",") || s.startsWith(w + " ") || s.startsWith(w + "."),
      ([, s]) => w.length > 3 && s.includes(w), ([, s]) => s.length > 1 && (w.startsWith(s + ",") || w.startsWith(s + " "))]) {
      const hit = one(f);
      if (hit === false) return null;
      if (hit) return hit[0];
    }
    return null;
  }

  function setNative(el, value) {
    if (halted() || yielded()) return;
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
  }
  // Our own writes: a click on a radio or checkbox makes the BROWSER fire input / change events that count as "trusted", so while
  // one of our writes runs the page's listeners of real actions are told (ownWrite()) to ignore what they see.
  let writing = 0;
  const own = (fn) => { writing++; try { fn(); } finally { writing--; } };
  // The person typing right now (a real key press, a paste, an input method's composition) with the cursor in a form box: the fill
  // must not take the cursor away or write the next box until they stop for about a second.
  let typedAt = 0, composing = false;
  const isFieldEl = (el) => !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || !!el.isContentEditable);
  // A search box the fill is writing holds the cursor (`ours`). Real keys that arrive there while the person did not click into it are
  // theirs for another box (they were typing; the cursor was taken): they are flagged (the page's own record of the person's actions
  // ignores flagged events), and the search stops (`intrusion`), see takeBack.
  let ours = null, intrusion = false;
  const flagged = new WeakSet();
  if (typeof document !== "undefined" && document.addEventListener) {     // (the unit tests run this file with no page)
    for (const ev of ["pointerdown", "mousedown", "click"]) document.addEventListener(ev, (e) => {
      if (e.isTrusted && ours && (e.target === ours.el || (ours.el.contains && ours.el.contains(e.target)))) ours.clicked = true;
    }, true);
    for (const ev of ["keydown", "input", "paste", "compositionstart", "compositionupdate", "compositionend"]) document.addEventListener(ev, (e) => {
      if (!e.isTrusted || writing > 0) return;
      if (ev === "compositionstart") composing = true; else if (ev === "compositionend") composing = false;
      typedAt = Date.now();
      if (ours && !ours.clicked && document.activeElement === ours.el) { flagged.add(e); intrusion = true; }
    }, true);
  }
  const typingNow = () => typeof document !== "undefined" && isFieldEl(document.activeElement) && ((composing && Date.now() - typedAt < 8000) || Date.now() - typedAt < 1000);
  /** Remember where the cursor is (the box and the selection); the returned function puts it back if a write took it away. */
  function keepFocus() {
    const el = document.activeElement;
    if (!isFieldEl(el)) return () => {};
    let s = null, e = null, d = null;
    try { s = el.selectionStart; e = el.selectionEnd; d = el.selectionDirection; } catch (x) { /* a box with no selection (a number box, a select) */ }
    return () => {
      const now = document.activeElement;
      if (!el.isConnected || now === el || (now && now !== document.body)) return;      // (only when the cursor was dropped: another box the person went to is theirs)
      try { el.focus({ preventScroll: true }); if (s !== null) el.setSelectionRange(s, e, d || "none"); } catch (x) { /* nothing to restore */ }
    };
  }
  const fire = (el, ...types) => { if (!halted() && !yielded()) own(() => types.forEach((t) => el.dispatchEvent(new Event(t, { bubbles: true })))); };
  const press = (el) => { if (!halted() && !yielded()) own(() => ["pointerdown", "mousedown", "pointerup", "mouseup", "click"].forEach((t) =>
    el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window })))); };
  const click = (el) => { if (!halted() && !yielded()) own(() => el.click()); };

  // A phone field often rewrites what it is given: Greenhouse's phone box turns "555-123-4567" into "(555) 123-4567",
  // and drops or adds the "+1" its country dropdown already says. Phone numbers are compared by their digits, the
  // country code 1 aside, so a number the page only reformatted is not reported as "not filled".
  const isPhone = (el) => !!el && (el.type === "tel" || /phone|mobile/i.test(`${el.id || ""} ${el.name || ""} ${el.getAttribute ? el.getAttribute("autocomplete") || "" : ""}`));
  const phoneDigits = (s) => { const d = String(s == null ? "" : s).replace(/\D/g, ""); return d.length === 11 && d[0] === "1" ? d.slice(1) : d; };
  function sameValue(el, got, want) {
    if (norm(got) === norm(want)) return true;
    if (!isPhone(el)) return false;
    const a = phoneDigits(got), b = phoneDigits(want);
    return a.length >= 7 && (a === b || (b.length > a.length && b.endsWith(a) && a.length >= 10) || (a.length > b.length && a.endsWith(b) && b.length >= 10));
  }

  /** Is this text, as a whole, the same thing as that one? Case, spaces, punctuation put aside; a web address without its scheme, "www."
   *  and trailing slashes; a phone number by its digits (a country code 1 aside). Never a part of a word: "Alexander" is not "Alex". */
  function sameText(a, b) {
    const s1 = String(a == null ? "" : a).trim().toLowerCase().replace(/\s+/g, " "), s2 = String(b == null ? "" : b).trim().toLowerCase().replace(/\s+/g, " ");
    if (!s1 || !s2) return false;
    // an e-mail address: case only (a dot or a hyphen is part of the name)
    if (/@/.test(s1) || /@/.test(s2)) return s1 === s2;
    // a phone number: its digits; the country code may differ only as +1 (or none written, for a 10-digit number)
    const ph = (s) => /^\+?[\d\s().-]{7,}$/.test(s);
    if (ph(s1) && ph(s2)) {
      const nat = (s) => { const d = s.replace(/\D/g, ""); return d.length === 11 && d[0] === "1" ? d.slice(1) : d; };
      return nat(s1).length >= 7 && nat(s1) === nat(s2);
    }
    // a web address: the scheme, "www." and the last slash only (a hyphen or a dot is part of it)
    const url = (s) => s.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#]+$/, "");
    if (/^(?:https?:\/\/)?(?:www\.)?[a-z0-9][\w-]*(?:\.[a-z0-9][\w-]*)*\.[a-z]{2,}(?:[/?#]|$)/.test(s1) && /^(?:https?:\/\/)?(?:www\.)?[a-z0-9][\w-]*(?:\.[a-z0-9][\w-]*)*\.[a-z]{2,}(?:[/?#]|$)/.test(s2)) return url(s1) === url(s2);
    // any other text: the same words, whatever the case, spaces and punctuation between them
    const flat = (s) => s.replace(/[^\p{L}\p{N}]+/gu, "");
    return !!flat(s1) && flat(s1) === flat(s2);
  }

  /** A phone number split for the North American plan: { cc: "1", national: "6175550123" } for "+1 617 555 0123", "16175550123",
   *  "(617) 555-0123" (no code written: taken as national); null for anything else (+86, +44, a short or odd number), which is
   *  never cut. */
  function nanp(s) {
    const t = String(s == null ? "" : s).trim();
    const d = t.replace(/\D/g, "");
    if (t.startsWith("+")) return d.length === 11 && d[0] === "1" ? { cc: "1", national: d.slice(1) } : null;
    if (d.length === 11 && d[0] === "1") return { cc: "1", national: d.slice(1) };
    if (d.length === 10) return { cc: "", national: d };
    return null;
  }
  /** Does this country control already show a country that is not on +1 ("China +86", a flag titled "Germany: +49")? Then a number of
   *  the United States keeps its code: cut to ten digits it would be read as a number of that other country. A control that shows
   *  nothing, a placeholder or +1 is not one of those. */
  function otherCountry(ctl) {
    const area = ctl.closest("[class*='control' i]") || ctl;
    const one = area.querySelector("[class*='single-value' i], [class*='singleValue' i]");
    const opt = ctl.tagName === "SELECT" ? ctl.selectedOptions[0] : null;
    const says = String(opt ? (ctl.value === "" ? "" : `${opt.text} ${opt.value}`) : one ? one.textContent : ctl.getAttribute("title") || (ctl.matches("button") ? ctl.innerText : "") || "").trim();
    if (!says || isPlaceholder(says)) return false;
    const code = /\+\s?(\d{1,3})/.exec(says);
    if (code) return code[1] !== "1";
    return !/united states|\bu\.?s\.?a?\b|canada|country|code|flag/i.test(says);
  }
  /** Does this phone box sit next to a control of its own for the country (a dropdown, intl-tel-input's flag)? Then the box holds the
   *  national number only. Looked for in the box's own wrapper, a few levels up, never past one that holds another text box. */
  function hasCountryControl(el) {
    if (!el || !el.closest) return false;
    const CC = /country|dial|calling|phone-?code|flag/i;
    const isCtl = (c) => c !== el && !c.contains(el) && !el.contains(c) && (c.matches('select, [role="combobox"], button, [class*="selected-flag" i], [class*="flag" i]')
      && CC.test(`${c.id || ""} ${c.getAttribute("name") || ""} ${c.getAttribute("data-automation-id") || ""} ${c.getAttribute("aria-label") || ""} ${typeof c.className === "string" ? c.className : ""}`));
    let up = el.parentElement;
    for (let i = 0; i < 4 && up && up !== document.body && up.tagName !== "FORM"; i++, up = up.parentElement) {
      if (up.matches("fieldset, [role='group']") && i > 0) break;
      const ctl = [...up.querySelectorAll("*")].find(isCtl);
      if (ctl) return !otherCountry(ctl);
      const others = [...up.querySelectorAll('input:not([type="hidden"]):not([type="file"]), textarea')]
        .filter((x) => x !== el && x.getAttribute("role") !== "combobox" && !CC.test(`${x.id || ""} ${x.name || ""} ${x.getAttribute("aria-label") || ""}`));
      if (others.length) return false;
    }
    return false;
  }
  /** What to write into a phone box: the national number when the form has its own country control (or `national` says so: Workday's
   *  phone box is always national), the whole number as written otherwise. A number that is not +1 is never cut. */
  function phoneToWrite(el, v, national) {
    const p = nanp(v);
    if (!p || !p.cc && String(v).trim().startsWith("+")) return v;
    return p.cc && (national || hasCountryControl(el)) ? p.national : v;
  }

  async function setText(el, v, opts) {
    if (isPhone(el) && el.type !== "hidden") v = phoneToWrite(el, v, !!(opts && opts.national));
    // when the cursor is in another box (the person's), this one is written without taking the cursor: no focus, no blur
    const other = typeof document !== "undefined" && isFieldEl(document.activeElement) && document.activeElement !== el;
    if (!other) el.focus();
    setNative(el, v);
    fire(el, "input", "change");
    if (!other) el.blur();
    // the phone box formats on the next tick or two: wait for it to settle before reading the value back
    return !!(await waitFor(() => sameValue(el, el.value, v), isPhone(el) ? 800 : 30, 40));
  }

  function setSelect(sel, want) {
    const opt = best([...sel.options].filter((o) => o.value !== ""), want, (o) => o.text);
    if (!opt) return false;
    setNative(sel, opt.value);
    fire(sel, "input", "change");
    return sel.value === opt.value;
  }

  function labelOf(input) {
    if (input.id) {
      const l = document.querySelector(`label[for="${CSS.escape(input.id)}"]`);
      if (l) return l.innerText;
    }
    const l = input.closest("label");
    if (l) return l.innerText;
    return input.getAttribute("aria-label") || input.value || "";
  }

  function choose(inputs, want) {
    const hit = best(inputs, want, (i) => labelOf(i) || i.value) || best(inputs, want, (i) => i.value);
    if (!hit) return false;
    if (!hit.checked) click(hit);
    return hit.checked;
  }

  function chooseMany(inputs, wants) {
    let any = false;
    for (const w of wants) {
      const hit = best(inputs, w, (i) => labelOf(i) || i.value);
      if (hit) { if (!hit.checked) click(hit); any = any || hit.checked; }
    }
    return any;
  }

  const OPTIONS = '[role="option"], .select__option, .dropdown-location, .dropdown-results > div, .pac-item';
  const optionsNow = () => [...document.querySelectorAll(OPTIONS)].filter(visible);

  async function clearCombo(input) {
    setNative(input, "");
    fire(input, "input");
    input.blur();
    await sleep(60);
  }

  /** After a stop, the half word this extension itself typed into a search box is taken out again and its list closes. The only
   *  write allowed once stopped, and it can only empty: it is done only when the box still holds exactly what was typed (anything
   *  the person typed or changed is theirs and stays). */
  function wipe(input, text) {
    try {
      if (input.value !== text) return;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.blur();
    } catch (e) { /* the page took the box away: nothing to clear */ }
  }

  /** A searchable dropdown: type, wait for its options, click the one that matches. */
  async function pickCombo(input, want, { typed, contains, ms = 3500 } = {}) {
    // this box has to hold the cursor while it is written: wait first when the person is typing, and put the cursor back after
    if (live && live.calm && !(await live.calm())) return false;
    const back = keepFocus();
    try { return await pickComboAt(input, want, { typed, contains, ms }, back); } finally { ours = null; intrusion = false; back(); }
  }
  /** Real keys came while this search box held the extension's cursor: the search stops, what the extension typed (and the keys that
   *  landed after it) is taken out of the box, the cursor goes back to where the person had it, and the keys are put back there when
   *  that can be done (a text box or text area); when not, the page is told (live.notice). Returns null: "not done, try again later". */
  function takeBack(input, text, back) {
    const v = String(input.value || "");
    const extra = v.startsWith(text) ? v.slice(text.length) : "";
    try {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "");
      own(() => { input.dispatchEvent(new Event("input", { bubbles: true })); input.blur(); });      // (leaving a box the keys changed makes the browser fire a real "change": ours, not the person's)
    } catch (x) { /* the page took the box away */ }
    ours = null; intrusion = false;
    back();
    let put = v === text || v === "";
    const el = document.activeElement;
    if (extra && el && /^(INPUT|TEXTAREA)$/.test(el.tagName) && typeof el.setRangeText === "function") {
      try { own(() => { el.setRangeText(extra, el.selectionStart, el.selectionEnd, "end"); el.dispatchEvent(new Event("input", { bubbles: true })); }); put = true; } catch (x) { put = false; }
    } else if (extra) put = false;
    if (!put && live && live.notice) live.notice("keyLost");
    return null;
  }
  async function pickComboAt(input, want, { typed, contains, ms }, back) {
    input.focus();
    press(input);
    const text = typed != null ? typed : want;
    ours = { el: input, text, clicked: false }; intrusion = false;
    setNative(input, text);
    fire(input, "input");
    let hit = null;
    await waitFor(() => {
      const o = optionsNow();
      hit = contains ? o.find((x) => norm(x.innerText).includes(norm(contains))) : best(o, want, (x) => x.innerText);
      return hit;
    }, ms);
    if (intrusion && !yielded()) return takeBack(input, text, back);
    if (!hit || halted() || yielded()) { if (halted()) wipe(input, text); else if (!yielded()) await clearCombo(input); return false; }
    press(hit);
    await sleep(200);
    if (intrusion) { takeBack(input, "", back); return true; }      // (the choice was made; only the keys that landed after it are put back)
    input.blur();
    return true;
  }

  /** A place search: type the city, take the first suggestion with the city in it. */
  async function pickLocation(input, want) {
    const city = String(want).split(",")[0].trim();
    return pickCombo(input, want, { typed: city, contains: city, ms: 7000 });
  }

  function attachFile(input, b64, name) {
    if (halted()) return false;
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], name, { type: "application/pdf" }));
    input.files = dt.files;
    fire(input, "input", "change");
    return !!(input.files && input.files.length);
  }

  /** What fillBox would choose in this box, worked out without touching it: { picks: the elements it would select, now: the ones that
   *  are selected now }, or null for a text box or a search box. Used to tell "the form holds what the extension would put there"
   *  (even when the option's wording is longer: "No, I do not require sponsorship") from "the form holds something else". The same
   *  matching as the fill itself (best), never a comparison of letters. */
  function plan(box, q) {
    const v = String(q.value == null ? "" : q.value);
    const radios = [...box.querySelectorAll('input[type="radio"]')];
    if (radios.length) {
      const h = best(radios, v, (i) => labelOf(i) || i.value) || best(radios, v, (i) => i.value);
      return { picks: h ? [h] : [], now: radios.filter((r) => r.checked) };
    }
    const checks = [...box.querySelectorAll('input[type="checkbox"]')];
    if (checks.length > 1 || (checks.length && q.type === "multi")) {
      const picks = [...new Set(v.split(/\s*;\s*/).map((w) => best(checks, w, (i) => labelOf(i) || i.value)).filter(Boolean))];
      return { picks, now: checks.filter((c) => c.checked) };
    }
    const sel = box.querySelector("select");
    if (sel) {
      const o = best([...sel.options].filter((x) => x.value !== ""), v, (x) => x.text);
      return { picks: o ? [o] : [], now: sel.value !== "" && sel.selectedOptions[0] ? [sel.selectedOptions[0]] : [] };
    }
    if (box.querySelector('[role="combobox"], input[aria-autocomplete="list"]')) return null;
    const btns = [...box.querySelectorAll("button")].filter((b) => b.hasAttribute("aria-pressed") || /^(yes|no)$/i.test(b.innerText.trim()));
    if (btns.length) {
      const b = best(btns, v, (x) => x.innerText);
      return { picks: b ? [b] : [], now: btns.filter((x) => x.getAttribute("aria-pressed") === "true") };
    }
    return null;
  }
  /** A list's or select's first line that only asks for a choice ("Select", "Please select", "Choose one", "--", "...", empty): nothing is chosen. */
  const isPlaceholder = (s) => /^\s*((please\s+)?(select|choose|pick)\b.*|[-–—_.…\s]*)$/i.test(String(s == null ? "" : s));

  /** Fill whatever control the field's box holds. */
  async function fillBox(box, q) {
    const v = q.value;
    const radios = [...box.querySelectorAll('input[type="radio"]')];
    if (radios.length) return choose(radios, v);
    const checks = [...box.querySelectorAll('input[type="checkbox"]')];
    if (checks.length > 1 || (checks.length && q.type === "multi")) return chooseMany(checks, v.split(/\s*;\s*/));
    const sel = box.querySelector("select");
    if (sel) return setSelect(sel, v);
    const combo = box.querySelector('[role="combobox"], input[aria-autocomplete="list"]');
    if (combo) return q.type === "location" ? pickLocation(combo, v) : pickCombo(combo, v);
    const btns = [...box.querySelectorAll("button")].filter((b) => b.hasAttribute("aria-pressed") || /^(yes|no)$/i.test(b.innerText.trim()));
    if (btns.length) {
      const b = best(btns, v, (x) => x.innerText);
      if (!b) return false;
      if (halted() || yielded()) return false;
      own(() => b.click());
      return true;
    }
    const inp = box.querySelector('textarea, input:not([type="hidden"]):not([type="file"]):not([type="radio"]):not([type="checkbox"])');
    if (inp) return setText(inp, q.type === "number" ? v.replace(/[^0-9.]/g, "") : v);
    return false;
  }

  // ---- Degree, school and major: matching a profile's wording to a form's list --------------------------------------
  // Companies spell these differently ("Bachelor's", "BS", "B.S.", "Bachelor of Science"), so each kind is reduced to
  // a comparable form. One rule for all three: pick an option only when exactly one option fits; when none fit or
  // several do, return no choice, and the caller leaves the field empty and marks it for the user. Never a best guess.
  const words = (s) => String(s == null ? "" : s).toLowerCase().replace(/[‘’`´]/g, "'").replace(/&/g, " and ")
    .replace(/(\w)\.(?=\w)/g, "$1").replace(/'/g, "").replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();   // "b.s." -> "bs"
  const ONE = (all, f) => {
    const hit = all.filter(f);
    return hit.length === 1 ? { index: all.indexOf(hit[0]), status: "match" } : { index: -1, status: hit.length ? "ambiguous" : "none" };
  };

  // degree: the level, and the kind (science, arts ...) when the wording says it
  const LEVELS = [
    ["highschool", /\b(high school|secondary school|ged|hs diploma)\b/],
    ["associate", /\b(associates?|aas|aa)\b/],
    ["bachelor", /\b(bachelors?|bs|bsc|ba|beng|bba|bfa|btech|sb)\b/],
    ["master", /\b(masters?|ms|msc|ma|meng|mba|mfa|mph|mpa|mpp)\b/],
    ["doctorate", /\b(doctorates?|doctoral|doctor|phd|dphil|edd)\b/],
  ];
  const KINDS = [["science", /\b(science|sciences|bs|bsc|sb|ms|msc|aas)\b/], ["arts", /\b(arts|ba|ma|ab|aa)\b/],
    ["engineering", /\b(engineering|beng|meng)\b/], ["business", /\b(business|bba|mba)\b/]];
  function degreeOf(s) {
    const w = words(s);
    const levels = LEVELS.filter(([, re]) => re.test(w)).map(([n]) => n);
    // a lone "as" or "ab" is the short degree name only when it is the whole text; inside a sentence it is a word
    if (!levels.length && w === "as") levels.push("associate");
    if (!levels.length && w === "ab") levels.push("bachelor");
    return { level: levels.length === 1 ? levels[0] : null, kinds: KINDS.filter(([, re]) => re.test(w)).map(([n]) => n) };
  }
  function matchDegree(want, options) {
    const w = degreeOf(want);
    if (!w.level) return { index: -1, status: "none" };
    const o = options.map(degreeOf);
    const same = options.map((_, i) => i).filter((i) => o[i].level === w.level);
    if (!same.length) return { index: -1, status: "none" };
    if (w.kinds.length) {
      // the user said which kind: an option naming it is the choice; an option naming another kind is not; an option
      // naming none can stand in, only when it is the single one left
      const named = same.filter((i) => o[i].kinds.some((k) => w.kinds.includes(k)));
      if (named.length) return named.length === 1 ? { index: named[0], status: "match" } : { index: -1, status: "ambiguous" };
      const plain = same.filter((i) => !o[i].kinds.length);
      return plain.length === 1 ? { index: plain[0], status: "match" } : { index: -1, status: plain.length ? "ambiguous" : "none" };
    }
    return same.length === 1 ? { index: same[0], status: "match" } : { index: -1, status: "ambiguous" };
  }

  // school: the same words once "St."/"Saint", "&"/"and", a leading "The" and punctuation are set aside; a short name
  // known by many ("MIT") is also read as the full name. A short name with two schools behind it lists both, so it
  // is chosen only when exactly one of them is in the list.
  const SCHOOLS = {
    "mit": ["massachusetts institute of technology"],
    "ucla": ["university of california los angeles"],
    "uc berkeley": ["university of california berkeley"], "ucb": ["university of california berkeley"],
    "ucsd": ["university of california san diego"], "uc san diego": ["university of california san diego"],
    "uci": ["university of california irvine"], "uc irvine": ["university of california irvine"],
    "uc davis": ["university of california davis"], "ucsb": ["university of california santa barbara"],
    "nyu": ["new york university"],
    "cmu": ["carnegie mellon university"],
    "uiuc": ["university of illinois urbana champaign"],
    "ut austin": ["university of texas austin"],
    "georgia tech": ["georgia institute of technology"],
    "usc": ["university of southern california", "university of south carolina"],
    "bu": ["boston university", "bucknell university"],
  };
  const schoolKey = (s) => words(s).replace(/\b(st|saint)\b/g, "saint").replace(/\buniv\b/g, "university")
    .split(" ").filter((t) => t !== "at" && t !== "the").join(" ");
  const schoolForms = (s) => { const k = schoolKey(s); return { key: k, full: (SCHOOLS[k] || []).map(schoolKey) }; };
  function matchSchool(want, options) {
    const w = schoolForms(want);
    if (!w.key) return { index: -1, status: "none" };
    const targets = [w.key, ...w.full];
    // an option that is itself the short name counts as the full name it stands for
    return ONE(options.map(schoolForms), (x) => targets.includes(x.key) || x.full.some((f) => targets.includes(f)));
  }

  // major: abbreviations, singular or plural ("Computer Science" and "Computer Sciences"), "and"/"&"
  const MAJORS = {
    "cs": ["computer science"], "cse": ["computer science and engineering"], "ee": ["electrical engineering"],
    "ece": ["electrical and computer engineering"], "me": ["mechanical engineering"],
    "ce": ["civil engineering", "computer engineering"],
    "is": ["information systems", "information science"],
    "stats": ["statistics"], "stat": ["statistics"], "econ": ["economics"], "math": ["mathematics"],
    "bme": ["biomedical engineering"], "chem": ["chemistry"], "poli sci": ["political science"],
  };
  const SILENT = { and: 1, of: 1, in: 1, the: 1 };
  const plain = (s) => words(s).split(" ").filter((t) => t && !SILENT[t]).join(" ");
  const majorKey = (s) => plain(s).split(" ").map((t) => (t.length > 3 && /[^s]s$/.test(t) ? t.slice(0, -1) : t)).join(" ");
  const majorForms = (s) => [majorKey(s), ...(MAJORS[plain(s)] || []).map(majorKey)];
  function matchMajor(want, options) {
    const targets = majorForms(want);
    if (!targets[0]) return { index: -1, status: "none" };
    return ONE(options.map(majorForms), (x) => x.some((k) => targets.includes(k)));
  }

  /** Which of the option texts is the one the user's value means: { index, status }, status "match", "ambiguous"
   *  (several fit) or "none". kind is "degree", "school" or "major". No match, no index. */
  function match(kind, want, options) {
    const f = { degree: matchDegree, school: matchSchool, major: matchMajor }[kind];
    if (!f || !want || !options || !options.length) return { index: -1, status: "none" };
    return f(want, options.map((x) => String(x == null ? "" : x)));
  }
  /** The item whose text is the one match(kind, want) finds, or null. */
  function bestKind(kind, items, want, text) {
    const r = match(kind, want, items.map(text));
    return r.status === "match" ? items[r.index] : null;
  }

  // ---- What the page really shows, the three kinds of mark, and a visible CAPTCHA ----------------------------------------
  /** The value a field's box shows now, read back from the page (a person's view of it): "" when nothing is chosen. */
  function shown(box) {
    if (!box) return "";
    const clean = (s) => String(s == null ? "" : s).replace(/\s+/g, " ").replace(/[*✱]/g, "").trim();
    const on = [...box.querySelectorAll('input[type="radio"]:checked, input[type="checkbox"]:checked')];
    if (on.length) return on.map((i) => clean(labelOf(i) || i.value)).filter(Boolean).join("; ");
    const sel = box.querySelector("select");
    if (sel) return sel.value === "" ? "" : clean(sel.selectedOptions[0] ? sel.selectedOptions[0].text : sel.value);
    const sv = box.querySelector('[class*="single-value"], [class*="singleValue"], [class*="SingleValue"]');
    if (sv && clean(sv.textContent)) return clean(sv.textContent);
    const pressed = [...box.querySelectorAll('button[aria-pressed="true"], button[aria-checked="true"], [role="radio"][aria-checked="true"], button[class*="active" i], button[class*="selected" i]')];
    if (pressed.length) return clean(pressed.map((b) => b.innerText).join("; "));
    const btn = box.querySelector('button[aria-haspopup="listbox"]');
    if (btn && !/^(select|choose)\b/i.test(clean(btn.innerText))) return clean(btn.innerText);
    const inp = box.querySelector('textarea, input:not([type="hidden"]):not([type="file"]):not([type="radio"]):not([type="checkbox"])');
    return inp && !(inp.getAttribute("role") === "combobox" && inp.closest("[class*='control']")) ? clean(inp.value) : "";
  }

  /** What the box holds now, for "you changed this": like shown(), but a lone checkbox (or a group of them with no names) says ticked / not ticked, never its value ("1"). */
  function shownMine(box, ticked, unticked) {
    if (!box) return "";
    // Yes / No buttons: the answer is the pressed button's word. The hidden checkbox beside them is not a tick box of its own.
    if (box.querySelector(".ashby-application-form-input-yesno, [data-option]")) {
      return [...box.querySelectorAll("button[aria-pressed='true'], [data-option][aria-pressed='true']")].map((b) => b.innerText.trim()).filter(Boolean).join("; ");
    }
    const cbs = [...box.querySelectorAll('input[type="checkbox"]')];
    const other = box.querySelector('input[type="radio"], select, textarea, input:not([type="checkbox"]):not([type="hidden"]):not([type="file"])');
    if (cbs.length && !other) {
      const on = cbs.filter((c) => c.checked);
      if (!on.length) return unticked;
      const names = cbs.length > 1 ? on.map((c) => String(labelOf(c) === c.value ? "" : labelOf(c)).replace(/\s+/g, " ").replace(/[*✱]/g, "").trim()).filter(Boolean) : [];
      return names.length ? names.join("; ") : ticked;
    }
    return shown(box);
  }

  // The marks on the company's page: a coloured outline and a short word on it, both drawn by one style sheet that is
  // adopted into the document (nothing is inserted into the page), the word through ::after of the question's own box.
  //   red     solid        needs you        (need, failed, resume, cover, voluntaryReq, captcha)
  //   yellow  double 4px   from your profile, please check   (check)
  //   grey    dashed       your choice      (voluntary, consent)
  //   green   solid        filled by you    (answered: a red one the person has filled in since; emptied again, it is red again)
  const RED = ["need", "failed", "resume", "cover", "voluntaryReq", "captcha"];
  const FONT = '-apple-system,BlinkMacSystemFont,"PingFang SC","Segoe UI",sans-serif';
  const MARK_CSS = `[data-jh]{outline-offset:6px !important;border-radius:6px}
[data-jh]::after{content:attr(data-jh-label);position:absolute;right:10px;top:-10px;z-index:2;padding:0 6px;border-radius:4px;font:600 11px/17px ${FONT};color:#fff;white-space:nowrap;pointer-events:none}
${RED.map((k) => `[data-jh="${k}"]`).join(",")}{outline:2px solid #e11d48 !important}
${RED.map((k) => `[data-jh="${k}"]::after`).join(",")}{background:#e11d48}
[data-jh="check"]{outline:4px double #b45309 !important}
[data-jh="check"]::after{background:#b45309}
[data-jh="voluntary"],[data-jh="consent"]{outline:2px dashed #94a3b8 !important}
[data-jh="voluntary"]::after,[data-jh="consent"]::after{background:#64748b}
[data-jh="answered"]{outline:2px solid #047857 !important}
[data-jh="answered"]::after{background:#047857}`;
  function ensureStyle() {
    if (document.__jhStyled) return;
    document.__jhStyled = true;
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(MARK_CSS);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    } catch (e) {
      const st = document.createElement("style");
      st.textContent = MARK_CSS;
      (document.head || document.documentElement).appendChild(st);
    }
  }
  /** Mark a question's box. The box keeps its place in the page: the word floats at its corner. */
  function mark(box, kind, label) {
    if (!box || box.nodeType !== 1) return;
    ensureStyle();
    box.setAttribute("data-jh", kind);
    box.setAttribute("data-jh-label", label || "");
    if (getComputedStyle(box).position === "static") box.style.setProperty("position", "relative");
  }
  /** Take our mark off a box (the person has changed it: from then on it is theirs, with no outline and no word of ours). */
  function unmark(box) {
    if (!box || box.nodeType !== 1) return;
    box.removeAttribute("data-jh");
    box.removeAttribute("data-jh-label");
  }
  const colourOf = (kind) => (RED.includes(kind) ? "r" : kind === "check" || kind === "prefilled" ? "y" : kind === "answered" ? "a" : "g");

  /** Is a CAPTCHA that a person can see on this page: "recaptcha", "hcaptcha", "turnstile" or null. Only looks. The
   *  small badge of an invisible reCAPTCHA, an invisible hCaptcha or Turnstile and a challenge that has not been
   *  shown yet do not count; a challenge that pops up after Submit does. */
  const CAPTCHAS = [
    ["recaptcha", /recaptcha\/(?:api2|enterprise)\/(?:anchor|bframe)|recaptcha\.net\/recaptcha/i],
    ["hcaptcha", /hcaptcha\.com\/.*frame=(?:checkbox|challenge)(?!-invisible)|hcaptcha\.com\/captcha/i],
    ["turnstile", /challenges\.cloudflare\.com/i],
  ];
  function onScreen(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 30 || r.height < 30 || r.right <= 0 || r.bottom <= 0) return false;
    if (getComputedStyle(el).visibility !== "visible") return false;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.display === "none" || Number(cs.opacity) === 0) return false;
    }
    return true;
  }
  function captchaFind(root = document) {
    const frames = [...root.querySelectorAll("iframe")];
    // Turnstile and some others draw their iframe inside a closed shadow root: an extension may look into it
    const open = (typeof chrome !== "undefined" && chrome.dom && chrome.dom.openOrClosedShadowRoot) || null;
    for (const h of root.querySelectorAll(".cf-turnstile, .h-captcha, .g-recaptcha, [id^='cf-chl-widget']")) {
      const sr = h.shadowRoot || (open ? open(h) : null);
      if (sr) frames.push(...sr.querySelectorAll("iframe"));
    }
    for (const f of frames) {
      const src = f.getAttribute("src") || "";
      const hit = CAPTCHAS.find(([, re]) => re.test(src));
      if (hit && !f.closest(".grecaptcha-badge") && onScreen(f)) return { kind: hit[0], el: f };
    }
    return null;
  }
  const captchaVisible = (root) => { const c = captchaFind(root); return c ? c.kind : null; };

  // ---- Work authorization and sponsorship: who a question asks about ----------------------------------------------------
  // Used where the pack carries only the profile's Yes/No (Workday). The answer is empty unless the WHOLE sentence is one
  // of a few known ones: the words are put in plain form, a few side phrases that change nothing ("now or in the future",
  // "visa", "in the United States") are taken off, and what is left must be one of the sentences in CORES. A single word
  // left over that no sentence explains, a note under the question that may turn Yes and No round, an option that says
  // more than Yes or No, a time limit or "any employer", another country: the answer stays empty and the question is the
  // user's. A wrong Yes on a legal form is worse than a blank. This is a short copy of the web app's table (src/lib/form.ts);
  // web/scripts/fixtures/legal-questions.json is shared by both sides' tests, so the two cannot drift apart.
  // legalWant(label, { authorized, sponsor }, { options, description }) -> { ask: "auth" | "sponsor", answer: "Yes" | "No" | null }
  // or null when the question is neither about work authorization nor about sponsorship.
  const LEGAL = /sponsor|\bvisas?\b|authori[sz]|(?:eligible|legally|right|permitted|allowed) to work|work (?:permit|status|eligib)|citizen|immigration|\bh-?1b\b|\bopt\b(?![ -](?:in|out)\b)|\bcpt\b|green[- ]?card|\blpr\b|\bon tn\b|\btn (?:visa|holder|status)\b|cap[- ]gap|non-?immigrant|\bh1-b\b|permanent residen(?:t|cy|ce)|\bf-?1\b|\bh-?4\b|\bj-?1\b|\btn visa\b|employment eligibility|security clearance|export control|\bitar\b|u\.?s\.? person/i;
  const ELSEWHERE = /\b(?:canada|canadian|united kingdom|u\.?k\.?|britain|europe(?:an)?|eu|germany|netherlands|dutch|ireland|france|spain|sweden|poland|portugal|switzerland|india|australia|new zealand|singapore|japan|china|hong kong|korea|israel|mexico|brazil|argentina|colombia|uae|dubai|philippines)\b/i;
  const THAT_COUNTRY = /\b(?:the|this|your) (?:country|location|region)\b|country (?:in which|where|you|of)|location (?:in which|where|you are applying|of this|for which)|where (?:this|the) (?:role|job|position)/i;
  const USA_WORD = /\bU\.?S\.?A?\b|\bU\.S\.|[Uu]nited [Ss]tates|[Aa]merica/;     // capitals only: "us" is also a word
  // the only notes under a question that say nothing about its meaning
  const HARMLESS_NOTE = /^(?:(?:please )?(?:select|choose)(?: one| an option| your answer)?|(?:this question is )?required|required by law|please answer honestly)\.?$/i;
  const LIMITS_SIDE = /\b(?:without (?:any )?(?:restrictions?|limitations?|time limits?)(?: or (?:any )?(?:time )?(?:restrictions?|limitations?|limits?))?|with no (?:time limits?|restrictions?|limitations?)|on an? (?:permanent|indefinite|unrestricted) basis|permanently|permanent(?= (?:work )?authorization)|indefinitely|unrestricted|for any usa employer|for any employer|with any employer)\b/g;
  const WV = "(?:authorized|eligible|permitted|allowed|able|entitled)", NEED = "(?:require|need)";
  const SIDE = [
    /\b(?:now|today|currently|at this time|at present|presently|right now) (?:and )?or (?:at any (?:time|point) )?in (?:the )?future\b/g,
    /(\bwill you )ever\b/g,
    /\bat any time\b(?! in)(?=.*\bsponsorship\b)|(?<=\bsponsorship\b.*)\bat any time\b(?! in)/g,
    /\bif (?:you are )?(?:hired|employed|selected|offered (?:the|this|a) (?:job|position|role))\b/g,
    /\b(?:now or in the future|now or in future|in the future|in future|at any time in the future|at this time|at present|presently|currently|right now)\b/g,
    /\b(?:legally|lawfully|legal|valid)\b/g,
    /\b(?:in|within) (?:the )?usa\b|\bthe usa\b/g,
    /\b(?:in )?the country (?:where|in which) (?:this|the) (?:role|job|position) is (?:based|located)\b/g,
    /\bfor (?:this|the|our) (?:company|organization|role|position|job|opportunity)\b/g,
    /\b(?:(?:visa|h1b|immigration|employment|work|employer|employer provided|company|company provided|any|any form of|any kind of|our|current or future|current|future|the need for|a need for|need for|need of|requiring|needing) )+(?=sponsorship\b)/g,
    /\b(?:in|at|for) (?:this|the|that) (?:location|country|region)\b/g,   // only reached when legalWant took the job to be in the US
    /\bfor an? immigration related (?:employment )?benefit\b/g,
    /\bfor (?:an? )?(?:employment (?:based )?|work )?visa(?: status)?(?: to (?:remain|stay|continue|work)(?: in your current location)?)?\b/g,   // before the next: "sponsorship for employment visa status"
  ];
  // words that follow "sponsorship" and say nothing more; the word itself stays
  const SPONSOR_TAIL = new RegExp("\\bsponsorship (?:" + [
    "from (?:us|(?:an? |your |any |the |our )?(?:employer|company))",
    // "to obtain, extend or renew your work authorization": what sponsorship is for, in other words
    "(?:in order )?to (?:(?:obtain|extend|renew|maintain|or|and) )+(?:your |my )?(?:current )?(?:(?:work|employment) (?:authorization|eligibility)|(?:work |employment |immigration )?(?:visa|status)|authorization to work)",
    "(?:in order )?to (?:continue |remain |stay |maintain )?(?:(?:your |my )(?:current )?)?(?:work|working|be employed|be hired|employment|employed)",
    "for (?:work |employment )?authorization", "for employment",
  ].join("|") + ")\\b", "g");
  // last, when every longer time phrase is out: "authorized to work in the US today", "sponsorship ... with us"
  const LAST = [/\b(?:with|at) (?:us|this company|the company|our company)\b/g, /\b(?:as of )?(?:today|now)\b/g];
  // [whole sentence, what it asks]
  const CORES = [
    [new RegExp(`^(?:are you|am i) ${WV} to work$`), "authorized"],
    [/^do you have (?:the )?(?:right to work|work authorization|authorization to work|permission to work)$/, "authorized"],
    [new RegExp(`^i am ${WV} to work$`), "authorized"],
    [/^i have (?:the )?(?:right to work|work authorization|authorization to work)$/, "authorized"],
    [new RegExp(`^(?:will|would|do|does) you ${NEED} sponsorship$`), "need"],
    [/^is sponsorship (?:required|needed)(?: for you)?$/, "need"],
    [new RegExp(`^(?:will|would|do|does) you ${NEED} (?:us|our company|the company|this company|the employer) to commence an immigration case in order to employ you$`), "need"],   // "require Acme to commence ("sponsor") an immigration case ..."
    [new RegExp(`^(?:will|would|do) you ${NEED} (?:the company|this company|our company|the employer|us) to sponsor you(?: (?:for )?(?:an? )?(?:work visa|visa|employment visa))?$`), "need"],
    [new RegExp(`^(?:will|would|do) you ${NEED} (?:the company|this company|our company|the employer|us) to (?:commence|initiate|file|start|begin|sponsor)(?: sponsor| sponsorship)? an? (?:immigration|visa) (?:case|petition|process)(?: in order)? to (?:employ|hire) you$`), "need"],
    [new RegExp(`^i (?:will |do |would )?${NEED} sponsorship$`), "need"],
    [new RegExp(`^(?:are you|am i) ${WV} to work without sponsorship$`), "free"],
    [/^(?:can|could) you work without sponsorship$/, "free"],
    [/^do you have (?:the )?(?:right to work|work authorization|authorization to work) without sponsorship$/, "free"],
    [new RegExp(`^i am ${WV} to work without sponsorship$`), "free"],
    [new RegExp(`^i (?:do|will) not ${NEED} sponsorship$`), "free"],
    [new RegExp(`^you (?:do|will) not ${NEED} sponsorship$`), "free"],
    [/^sponsorship is not (?:required|needed)(?: for me)?$/, "free"],
  ];
  const BOTH_CORE =new RegExp(`^i am ${WV} to work and (?:do|will) not ${NEED} sponsorship$`);
  /** The label in plain words, or null when it is more than one sentence or line. */
  function plainWords(label) {
    let s = String(label).replace(/[‘’]/g, "'").replace(/ /g, " ").trim();
    if (/\n/.test(s)) return null;
    s = s.replace(/\*+\s*$/, "").replace(/\([^)]*\)/g, " ").replace(/\bU\.?\s?S\.?(?:A\.?)?(?=[\s,?!.;:)]|$)/g, "usa").replace(/\bunited states(?: of america)?\b/gi, "usa");
    // the dot of a company ending ("Brightwater Labs, Inc. to") does not end a sentence
    s = s.replace(/\b(inc|ltd|corp|co|llc|plc)\.(?=[\s,?!]|$)/gi, "$1");
    if (/[?!.]\s*\S/.test(s.replace(/[?!.\s]+$/, ""))) return null;
    return s.replace(/\bh[- ]?1[- ]?b\b/gi, "h1b").toLowerCase().replace(/won't/g, "will not").replace(/can't/g, "cannot").replace(/n't\b/g, " not")
      .replace(/\bi'm\b/g, "i am").replace(/\byou're\b/g, "you are").replace(/\bi'll\b/g, "i will").replace(/\bi've\b/g, "i have").replace(/authoris/g, "authoriz")
      .replace(/[?!.,;:"“”*\-–—/]/g, " ").replace(/\s+/g, " ").trim()
      // two more ways to say "now or in the future", put in the usual words
      .replace(/\b(?:currently|presently) or (?=will you in (?:the )?future\b)/g, "now or ").replace(/\beither (?=(?:now|currently|at this time) or\b)/g, "");
  }
  /** What the sentence asks, or null when it is not a whole known sentence. */
  // ---- is this name the job's company? (the same rules as the web app's sameCompany in web/src/lib/form.ts) ----
  const COMPANY_ENDING = new Set("inc incorporated llc ltd limited corp corporation co company plc gmbh ag sa bv nv lp llp pllc srl pty".split(" "));
  // the only words a sentence may add to the job's company name (besides a legal ending): the usual closing words of a company's name
  const NAME_WORDS = new Set("labs lab technologies technology tech group holdings holding capital bank software systems solutions analytics partners ventures studios health financial services international global".split(" "));
  // a company whose name is, or holds, one of these is an ordinary phrase, not a name: nothing is ever taken out of a sentence for it
  const NOT_A_COMPANY = new Set("family families your my dependent dependents spouse children no not never without any sponsor sponsors sponsorship visa visas employer employers current former other another previous".split(" "));
  const GENERIC_NAME = new Set("the first general new global national american united international group".split(" "));
  const companyWords = (s) => {
    const w = String(s == null ? "" : s).toLowerCase().replace(/['‘’]/g, "").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
    while (w.length > 1 && COMPANY_ENDING.has(w[w.length - 1])) w.pop();
    if (w.length > 1 && w[0] === "the") w.shift();
    return w;
  };
  const nameToken = (t) => t.toLowerCase().replace(/['‘’]/g, "").replace(/[^a-z0-9]+/g, "");
  /** How many of the first words of `tokens` are the job's company, as the sentence writes it (0: none). The same rules as companySpan
   *  in web/src/lib/form.ts: the company without its legal ending and a leading "the"; the sentence starts with its words, or with
   *  the first words of it (a short form of 3+ letters, not generic, leaving out at most two); after the full name only legal endings
   *  and, up to two, NAME_WORDS may follow; anything else ends the name and stays in the sentence. */
  function companySpan(tokens, company) {
    const cw = companyWords(company);
    if (!cw.length || cw.some((w) => NOT_A_COMPANY.has(w))) return 0;
    const tk = tokens.map(nameToken);
    let i = 0, m = 0;
    while (i < tk.length && m < cw.length) {
      if (tk[i] === "") { i++; continue; }
      if (tk[i] !== cw[m]) break;
      i++; m++;
    }
    if (m === 0) return 0;
    if (m < cw.length && ((m === 1 && (cw[0].length < 3 || GENERIC_NAME.has(cw[0]))) || cw.length - m > 2)) return 0;
    let end = i;
    if (m === cw.length && !(cw.length === 1 && (cw[0].length < 3 || GENERIC_NAME.has(cw[0])))) {
      let extra = 0;
      for (let j = i; j < tk.length; j++) {
        if (tk[j] === "") continue;
        if (COMPANY_ENDING.has(tk[j])) { end = j + 1; continue; }
        if (NAME_WORDS.has(tk[j]) && extra < 2) { extra++; end = j + 1; continue; }
        break;
      }
    } else if (m < cw.length) {
      for (let j = i; j < tk.length; j++) { if (tk[j] === "") continue; if (COMPANY_ENDING.has(tk[j])) { end = j + 1; continue; } break; }
    }
    return end;
  }
  /** Is `name` (words as a sentence writes them) the job's company? Not symmetric: the first is the sentence's, the second the job's. */
  function sameCompany(name, company) {
    const tokens = String(name == null ? "" : name).split(/\s+/).filter(Boolean);
    return tokens.length > 0 && companySpan(tokens, company) === tokens.length;
  }
  // "Do you anticipate needing sponsorship?" asks what "Will you need ..." asks; "... once your OPT ends" names a later time and nothing more (as in web/src/lib/form.ts)
  const ANTICIPATE = /\bdo you (?:currently )?(?:anticipate|expect|foresee) (?:needing|requiring|to need|to require) /;
  const AFTER_STATUS = /\b(?:after|once|when|upon|following) (?:the (?:end|expiration|completion) of )?(?:your |my )?(?:current )?(?:(?:f ?1 )?(?:stem )?opt(?: stem)?(?: extension| period| ead)?|cpt|ead|(?:work|employment) (?:authorization|permit)|(?:f ?1 )?(?:visa|status))(?: (?:ends|expires|is over|runs out|has ended|has expired|expiration|ending|expiring))?(?= |$)/;
  function recognize(flat, company) {
    let s = flat;
    const lead = /^(?:(?:can|could|would|do) you (?:please )?confirm|please confirm|please (?:indicate|state|select|answer)|confirm)(?: that| whether| if)? /.exec(s);
    if (lead) {
      s = s.slice(lead[0].length);
      // "Please confirm whether you are authorized to work ..." asks the same as "Are you authorized to work ...";
      // the statement form is read as a question only after such a lead
      s = s.replace(/^you are /, "are you ").replace(/^you ((?:require|need) )/, "do you $1");
    }
    s = s.replace(/\bdo you now or will you(?: in the future)? /, "do you ").replace(/\bat any point\b/g, "at any time").replace(ANTICIPATE, "will you need ");
    let limits = false, later = false;
    s = s.replace(AFTER_STATUS, () => { later = true; return " "; });
    s = s.replace(LIMITS_SIDE, () => { limits = true; return " "; });
    for (const re of SIDE) s = s.replace(re, (whole, keep) => (typeof keep === "string" ? keep : " ")).replace(/\s+/g, " ");
    s = s.replace(/\s+/g, " ").trim();
    // the job's own company, as the sentence may write it (sameCompany); no other name counts
    if (company && String(company).trim()) {
      // "for <company>": only the words that are the company's name go (companySpan); every other word stays and is judged with the sentence
      s = s.replace(/\b(?:for|with|at) ((?:[a-z0-9&']+ ?){1,6})/g, (whole, run) => {
        const words = run.trim().split(" ");
        const n = companySpan(words, company);
        return n > 0 ? " " + words.slice(n).join(" ") + " " : whole;
      });
      // it stands for "the company" where the sentence names who is to sponsor
      s = s.replace(/\b(require|need) ((?:[a-z0-9&']+ ){1,6}?)to\b/, (whole, v, name) => (sameCompany(name.trim(), company) ? `${v} the company to` : whole));
    }
    // twice: a tail may stand behind another ("sponsorship from an employer to continue working")
    for (let i = 0; i < 2; i++) s = s.replace(/\s+/g, " ").replace(SPONSOR_TAIL, "sponsorship");
    for (const re of LAST) s = s.replace(re, " ");
    s = s.replace(/\s+/g, " ").trim();
    if (BOTH_CORE.test(s)) return { what: "free", both: true, limits, later };
    for (const [re, what] of CORES) if (re.test(s)) return { what, both: false, limits, later };
    return null;
  }
  // an option list that is only Yes and No (a placeholder aside); any other option may mean something more
  // (only whole placeholder lines count as placeholders; one Yes and one No at most)
  // (and the fixed ways a list says "no answer", which may stand beside Yes and No)
  const PLACEHOLDER = /^(?:|select|please select|select one|select an option|choose one|prefer not to say|i prefer not to say|prefer not to answer|decline to answer|i decline to answer|i don'?t know|i do not know|not sure)(?:\s*(?:\.\.\.|…))?$|^[-–—]+$/i;
  const plainOptions = (options) => {
    if (!Array.isArray(options)) return true;
    let yes = 0, no = 0;
    for (const o of options) {
      const s = String(o).trim();
      if (/^yes$/i.test(s)) yes++; else if (/^no$/i.test(s)) no++; else if (!PLACEHOLDER.test(s)) return false;
    }
    return yes <= 1 && no <= 1;
  };
  // The only brackets that say nothing: an example list of visa names ("e.g. H-1B, TN"), the same with "etc.", and the quoted
  // word ("sponsor"). A lone visa name in brackets ("(H-1B)", "(OPT)") says who the question is about, so it is not one.
  const VISA_ONLY = new Set(["h1b", "h1b1", "tn", "o1", "l1", "e3", "visa", "visas", "status", "work", "employment", "and", "or", "etc"]);
  const visaList = (s) => { const w = s.toLowerCase().replace(/\bh[- ]?1[- ]?b(?:[- ]?1)?\b/g, "h1b").replace(/\bo[- ]?1\b/g, "o1").replace(/\bl[- ]?1\b/g, "l1").replace(/\be[- ]?3\b/g, "e3").split(/[^a-z0-9]+/).filter(Boolean); return w.length > 0 && w.every((x) => VISA_ONLY.has(x)); };
  const asideOk = (inner) => {
    if (/^["“”]sponsor["“”]$/i.test(inner)) return true;
    const eg = /^(?:e\.?g\.?|i\.?e\.?|such as|for example|including)[\s,:]+(.+)$/i.exec(inner);
    if (eg) return visaList(eg[1]);
    return /\betc\.?$/i.test(inner) && visaList(inner);
  };
  // the section's title (Workday: the step's heading) must be a plain one; "Canada applicants", "About your spouse" are not
  // The same whole-title list as the web app's PLAIN_SECTION (web/src/lib/form.ts), matched on the title with every
  // non-letter turned into a space; a title with anything more in it ("Your Background in Canada") is not on it.
  const SECTION_OK = new RegExp("^(?:" + [
    "(?:us |u s )?work (?:authorization|eligibility|status)(?: questions)?", "work authorization (?:and )?(?:visa )?sponsorship", "(?:visa )?sponsorship", "employment eligibility", "right to work",
    "(?:(?:general|additional|us|u s|supplemental) )?application(?: questions| form| information)?", "(?:us |u s )?application questions",
    "additional (?:information|questions|details)", "general(?: questions| information)?", "questions", "quick questions", "screening(?: questions)?", "custom questions", "eligibility",
    "other(?: questions| information)?", "basic (?:information|questions)", "legal(?: questions)?", "your application", "information", "your background", "about you", "background",
    "personal information", "candidate questions", "supplemental questions", "primary questionnaire",
  ].join("|") + ")$");
  // ---- The user's own status, asked as such (the same rules as statusSet / statusOption / statusAsk in web/src/lib/form.ts) ----------
  // "Do you have a green card?", "Are you currently on an F-1 visa?", a list of statuses to pick from. The pack carries the profile's
  // one status as a fixed word (P.status: citizen, green_card, f1_student, f1_opt, f1_stem_opt, h1b, h4_ead, or "" for none / other);
  // the answer is Yes when it is among the statuses the question names, No when it is another of the seven, and empty otherwise.
  const STATUS_KEYS = new Set(["citizen", "green_card", "f1_student", "f1_opt", "f1_stem_opt", "h1b", "h4_ead"]);
  const F1_ALL = ["f1_student", "f1_opt", "f1_stem_opt"], OPT_ALL = ["f1_opt", "f1_stem_opt"];
  const STATUS_OF = Object.assign({
    cit: ["citizen"], gc: ["green_card"], f1: F1_ALL, opt: OPT_ALL, "f1 opt": OPT_ALL, stem: ["f1_stem_opt"], "f1 stem": ["f1_stem_opt"], "opt stem": ["f1_stem_opt"], "f1 opt stem": ["f1_stem_opt"],
    h1b: ["h1b"], h4: ["h4_ead"], cpt: ["cpt"], "cpt f1": ["cpt"],
  }, Object.fromEntries("j1 tn o1 e3 l1 h1b1 daca asylee refugee tps".split(" ").map((w) => [w, ["x_" + w]])));
  const STATUS_FILLER = new Set("usa a an the visa visas status holder holders lawful legal of currently i am im on in my".split(" "));
  /** The statuses one name stands for, or null when any of its words is not part of a status name. */
  function statusSet(text) {
    const s = String(text == null ? "" : text).replace(/[‘’‚‛′]/g, "'").replace(/[“”„‟″]/g, '"').normalize("NFKC").toLowerCase()
      .replace(/\bu\.?\s?s\.?(?:a\.?)?(?=[\s,/()?!.;:]|$)|\bunited states(?: of america)?\b|\bamerica\b/g, " usa ").replace(/\bamerican\b/g, " usa ")
      .replace(/\bh[- ]?1[- ]?b[- ]?1\b/g, " h1b1 ").replace(/\bh[- ]?1[- ]?b\b/g, " h1b ").replace(/\b([fjhol])[- ]?([1-4])\b/g, " $1$2 ").replace(/\be[- ]?3\b/g, " e3 ")
      .replace(/\b(?:stem )?opt (?:stem )?extension\b|\bstem opt\b|\bopt stem\b|\bstem extension\b|\bstem\b/g, " stem ")
      .replace(/\bpermanent residen(?:t|ts|cy|ce)(?: card)?(?: alien)?\b|\bgreen[- ]?card\b|\blpr\b/g, " gc ").replace(/\bcitizen(?:ship)?\b/g, " cit ")
      .replace(/\s*(?:\/|,|&|;|\bor\b|\band\b)\s*/g, " | ").replace(/[()\[\]\-–—.:*'"?!]/g, " ");
    const out = new Set();
    let parts = 0;
    for (const part of s.split("|")) {
      let w = [...new Set(part.split(/\s+/).filter((x) => x && !STATUS_FILLER.has(x)))];
      if (!w.length) continue;
      if (w.length > 1) w = w.filter((x) => x !== "student" && x !== "ead");
      const set = STATUS_OF[w.sort().join(" ")];
      if (!set) return null;
      set.forEach((x) => out.add(x));
      parts++;
    }
    return parts ? [...out] : null;
  }
  /** The index of the one option that is the profile's status (the one naming the fewest others), or -1. An F-1 student gets no option
   *  from a list that has one for CPT or OPT: the pack does not say whether one is under way. */
  function statusOption(options, status) {
    if (!STATUS_KEYS.has(status)) return -1;
    const sets = options.map(statusSet);
    if (status === "f1_student" && sets.some((x) => x && x.some((y) => y === "cpt" || OPT_ALL.includes(y)))) return -1;
    const fits = sets.map((x, i) => [i, x]).filter(([, x]) => x && x.includes(status));
    if (!fits.length) return -1;
    const least = Math.min(...fits.map(([, x]) => x.length)), best = fits.filter(([, x]) => x.length === least);
    return best.length === 1 ? best[0][0] : -1;
  }
  const STATUS_ASK = /^(?:(?:please )?(?:select|indicate|choose|specify|state|identify|provide|confirm) |what is |whats |what s |which of the following (?:best )?(?:describes|applies to|is) |which (?:best )?describes )?(?:your )?(?:current |present )?(?:usa )?(?:(?:work authorization|employment authorization|work|visa|immigration|citizenship|residency|residence|legal|work visa)(?: (?:and|or) (?:work authorization|visa|immigration|citizenship|residency))? status|work authorization|employment authorization|visa type|type of visa)(?: in the usa| usa)?$/;
  const HOLDS = [/^(?:are you|am i) (?:an? )?(.+?)$/, /^(?:are you|am i) (?:on|in|holding|under) (?:an? )?(.+?)$/, /^do you (?:have|hold|possess) (?:an? )?(.+?)$/];
  /** { names } for a yes-or-no question about holding a status, "list" for one that asks to pick the user's own, null otherwise. */
  function statusAsk(flat) {
    const s = flat.replace(/\b(?:currently|presently|now|at this time|at present|right now|today)\b/g, " ").replace(/\s+/g, " ").trim();
    if (/sponsor/.test(s)) return null;
    if (STATUS_ASK.test(s)) return "list";
    for (const re of HOLDS) {
      const m = re.exec(s);
      // "and" asks for both, which no one status says; a kind no profile holds (refugee, TPS, DACA, J-1, TN ...) is not settled by it
      const names = m && !/^(?:on|in|holding|under)\b/.test(m[1]) && !/\band\b|&/.test(m[1]) ? statusSet(m[1]) : null;
      if (names && !names.includes("citizen") && !names.some((x) => x.startsWith("x_"))) return { names };
    }
    return null;
  }
  // a bracket in a sponsorship question that counts an OPT extension (or OPT, STEM OPT, CPT) as sponsorship too: "(including OPT extension)",
  // "(e.g., H-1B, OPT extension)". The profile's "needs sponsorship" still holds; "needs none" holds only for a status with no end date (P.free)
  const OPT_WIDE = new Set([...VISA_ONLY, "opt", "stem", "cpt", "extension", "extensions", "f1", "a", "an"]);
  const WIDE_LEAD = "(?:e\\.?g\\.?|such as|for example|including|includes|this includes)(?:,? but not limited to)?[\\s,:]+";
  /** A list of kinds of visa with one of F-1's own (OPT, STEM OPT, CPT, F-1) among them, and no word that is not on such a list; its words, or null. */
  function wideList(list) {
    const w = list.toLowerCase().replace(/\bf[- ]?1\b/g, "f1").replace(/\bh[- ]?1[- ]?b(?:[- ]?1)?\b/g, "h1b").replace(/\bo[- ]?1\b/g, "o1").replace(/\bl[- ]?1\b/g, "l1").replace(/\be[- ]?3\b/g, "e3").split(/[^a-z0-9]+/).filter(Boolean);
    return w.length > 0 && w.every((x) => OPT_WIDE.has(x)) && w.some((x) => x === "opt" || x === "stem" || x === "cpt" || x === "f1") ? w : null;
  }
  // "authorized to work (e.g., OPT, CPT) without sponsorship" lists permits to work: with "without" or "not" in the sentence the list widens "sponsorship" only
  // right after that word and with H-1B in it, for a person on F-1 (as widens in web/src/lib/form.ts)
  const widens = (rest, before, words, f1) => !!words && (!f1 || !/\b(?:without|not?)\b/i.test(rest) || (/\bsponsorship[\s,;–—-]*$/i.test(before) && words.includes("h1b")));
  function optWide(raw, note, f1) {
    const inner = note.slice(1, -1).trim(), eg = new RegExp(`^${WIDE_LEAD}(.+)$`, "i").exec(inner);
    const words = wideList(eg ? eg[1] : inner), at = raw.indexOf(note), before = raw.slice(0, at);
    // a bare list counts only with H-1B in it: "(OPT)" alone may say who is asked
    return widens(before + raw.slice(at + note.length), before, words, f1) && (!!eg || /\betc\.?$/i.test(inner) || words.includes("h1b"));
  }
  /** The same list at the end of the sentence, with no brackets ("..., including OPT or CPT?"): the sentence without it, or null. */
  function optTail(raw, f1) {
    const m = /\(/.test(raw) ? null : new RegExp(`^(.*\\S)[\\s,;–—-]+${WIDE_LEAD}([^?]+?)\\s*([?.*\\s]*)$`, "i").exec(raw);
    return m && widens(m[1], m[1], wideList(m[2]), f1) ? m[1].replace(/[,;]$/, "") + m[3] : null;
  }
  /** "visa support", "sponsorship or support": other words for sponsorship on a form ("a visa support letter" is not). */
  const asSponsorship = (s) => s.replace(/\bsponsorship\s*(?:or|and|\/)\s*(?:(?:visa|immigration) )?support\b/gi, "sponsorship")
    .replace(/\b(?:visa|immigration)\s+support\s*(?:or|and|\/)\s*(?:(?:visa|immigration) )?sponsorship\b/gi, "visa sponsorship").replace(/\b(?:visa|immigration)\s+support\b(?!\s+(?:letter|document|staff|team))/gi, "visa sponsorship");
  const NOW_WORD = /\b(?:now|currently|current(?! (?:location|status|visa(?! sponsorship)|(?:work|employment|immigration) (?:authorization|eligibility|visa|status))\b)|at this time|at present|presently|right now|today)\b/;
  // "Do you now or will you require ...?" asks about later as well, without the word "future"
  const BOTH_TIMES = /\bfuture\b|\bnow or will you\b|\bnow or later\b/;
  // the time a sponsorship question on F-1 asks about, by its own words. "now" only when a word says now and nothing in the sentence looks past it;
  // "unsure" when both a "now" and a word like "will" or "continue" stand there ("Will you require sponsorship at this time?"). "current employment" is no "now".
  const SAYS_NOW = /\b(?:now|currently|current(?= (?:\w+ )?sponsorship\b)|at this time|at present|presently|right now|today)\b/;
  const SAYS_LATER = /\b(?:future|later|ever|eventually|down the (?:road|line)|long (?:run|term)|any (?:time|point)|anticipat\w*|expect\w*|foresee\w*|going to|now or will you)\b/;
  const MAY_LOOK_ON = /\b(?:will|would|might|may|could|(?:see|seeing) yourself|continu\w*|maintain\w*|keep\w*|extend\w*|renew\w*|retain\w*|remain\w*)\b/;
  const f1When = (flat, seen) => (seen.both || seen.later || SAYS_LATER.test(flat) || !SAYS_NOW.test(flat) ? "later" : MAY_LOOK_ON.test(flat) ? "unsure" : "now");
  function legalWant(label, P, extra = {}) {
    let raw = asSponsorship(String(label == null ? "" : label).replace(/\s+/g, " "));
    if (!LEGAL.test(raw)) return null;
    const ask = /sponsor/i.test(raw) ? "sponsor" : "auth";
    const blank = { ask, answer: null };
    let wide = false;
    const f1 = F1_ALL.includes(String((P || {}).status || ""));
    const tail = ask === "sponsor" ? optTail(raw, f1) : null;
    if (tail !== null) { raw = tail; wide = true; }
    // one title, or several (the step's and the one above the question): every one must be plain
    for (const t of [].concat(extra.section == null ? [] : extra.section)) {
      // (Workday draws the step counter after the title: "Application Questions 1 of 2"; it is taken off first)
      const section = String(t == null ? "" : t).replace(/\(?\s*\d+\s*(?:of|\/)\s*\d+\s*\)?\s*$/i, "").toLowerCase().replace(/[^a-z]+/g, " ").trim();
      if (section && !SECTION_OK.test(section)) return blank;
    }
    const flat = plainWords(raw);
    // a note under the question may turn Yes and No round: any note leaves the answer empty, except a few harmless ones
    const note = String(extra.description || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (flat === null || (note && !HARMLESS_NOTE.test(note))) return blank;
    // a note in brackets may say more than it seems ("not H-1B", "unless you hold a green card", "if you are on OPT"): only
    // only example lists of visa names ("e.g. H-1B, TN", "H-1B, etc.") are taken as saying nothing, and in a sponsorship question
    // one list that counts the OPT extension as sponsorship too ("including OPT extension"), which makes the question wider
    for (const note of raw.match(/\([^)]*\)/g) || []) {
      const inner = note.slice(1, -1).trim();
      if (asideOk(inner)) continue;
      if (!wide && ask === "sponsor" && optWide(raw, note, f1)) { wide = true; continue; }
      return blank;
    }
    // the profile speaks about the United States only; the country of the job is not known here
    // (a job abroad: the profile does not speak for it; "this location" / "the country where this role is based" is the
    // United States only when the pack says the job is there)
    const country = String(extra.country == null ? "" : extra.country).trim().toUpperCase();
    if (country && country !== "US") return blank;
    if ((ELSEWHERE.test(raw) && !USA_WORD.test(raw)) || (THAT_COUNTRY.test(raw) && country !== "US")) return blank;
    // which status the user holds: from the pack's one status word, and only that
    const st = statusAsk(flat);
    if (st) {
      const status = String((P || {}).status || "");
      if (!STATUS_KEYS.has(status)) return { ask: st === "list" ? "status" : "auth", answer: null, missing: true };
      if (st === "list") {
        // a list whose options are not known yet (a Workday drop-down before it opens): the caller picks with statusOption once it sees them
        if (!Array.isArray(extra.options)) return { ask: "status", answer: null, pick: true };
        const i = statusOption(extra.options, status);
        return { ask: "status", answer: i >= 0 ? String(extra.options[i]) : null };
      }
      if (!plainOptions(extra.options)) return blank;
      // an F-1 student asked about CPT or OPT: one may be under way, which the pack does not say
      if (status === "f1_student" && !st.names.includes(status) && st.names.some((x) => x === "cpt" || OPT_ALL.includes(x))) return blank;
      return { ask: "auth", answer: st.names.includes(status) ? "Yes" : "No" };
    }
    if (!plainOptions(extra.options) || /citizen/i.test(raw)) return blank;
    const seen = recognize(flat, extra.company);
    if (!seen || seen.limits) return blank;
    // F-1 (in school, OPT, STEM OPT): sponsorship "now or in the future" is always Yes, and also when the question counts OPT or CPT as sponsorship, whatever
    // time it names. A question about the present alone: with a work permission in hand nothing has to be sponsored today; without one it is the user's.
    // (the same as web/src/lib/form.ts answerSeen; the pack's sponsor already says Yes for these)
    if (f1 && seen.what !== "authorized") {
      const need = seen.what === "need";
      const when = f1When(flat, seen);
      if (when === "later" || wide) return { ask: "sponsor", answer: need ? "Yes" : "No" };
      return { ask: "sponsor", answer: when === "now" && (P || {}).authorized === "Yes" ? (need ? "No" : "Yes") : null };
    }
    const r = (() => {
      // The profile says whether sponsorship is needed "now or in the future". A question about the future alone is not
      // settled by it; a question about now alone is settled only by "never needed" (the profile's No).
      const future = seen.later || /\bfuture\b/.test(flat), nowWord = !seen.later && NOW_WORD.test(flat);
      // (about the future only: sponsorship is settled by the profile, authorization is not)
      if (future && !nowWord && (seen.what === "authorized" || seen.both)) return blank;
      const nowOnly = nowWord && !BOTH_TIMES.test(flat);
      const yn = (v) => (v === "Yes" || v === "No" ? v : null);
      const p = P || {};
      if (seen.what === "authorized") return { ask: "auth", answer: yn(p.authorized) };
      if (seen.what === "need") return { ask: "sponsor", answer: nowOnly ? (p.sponsor === "No" ? "No" : null) : yn(p.sponsor) };
      // "does not need sponsorship" is the opposite of the profile's "needs sponsorship"; "authorized and no sponsorship" also needs the authorization
      if (seen.both && p.authorized !== "Yes") return { ask: "sponsor", answer: null };
      // ("work without sponsorship", "do not need sponsorship": Yes needs the right to work as well. The profile's `free` (a citizen or a
      // green card: no end date) with sponsorship not needed or not answered, or authorized Yes with sponsor No. A profile that says "needs
      // sponsorship" with `free` contradicts itself: no answer, never No. A pack with no `free` is read as false.)
      const free = p.free === true;
      if (free && p.sponsor !== "Yes") return { ask: "sponsor", answer: "Yes" };
      if (p.sponsor === "No") return { ask: "sponsor", answer: p.authorized === "Yes" ? "Yes" : null };
      return { ask: "sponsor", answer: p.sponsor === "Yes" && !nowOnly && !free ? "No" : null };
    })();
    if (!wide || !r || r.answer === null) return r;
    // a bracket that counts the OPT extension as sponsorship: an answer that says "needs sponsorship" stands, one that says "needs none" only for
    // a status with no end date (a citizen or a green card never needs an OPT extension)
    if (seen.what === "authorized") return blank;
    const needs = seen.what === "need" ? r.answer === "Yes" : r.answer === "No";
    return needs || (P || {}).free === true ? r : blank;
  }
  // An agreement, an acknowledgement or a signature is never ticked or typed for the user, whatever the pack says.
  // A question that is plainly about agreeing, permitting, signing or dating is the user's; the words are matched in whole
  // ("Do you agree to work on-site?", "agree to travel 20%" and "digital signal processing" are ordinary questions).
  const AGREEMENT = new RegExp([
    String.raw`\bi (?:agree|accept|acknowledge|certify|consent|attest|declare|confirm|waive|have read|have reviewed|understand and agree)\b`,
    String.raw`^do you (?:agree|accept|consent|acknowledge)\??$`,
    String.raw`\b(?:agree|accept|consent) to (?:the |our |these |this |all |any )?(?:use\b|terms|policy|policies|privacy|conditions|processing|receiv|be contacted|being contacted|arbitration|nda\b|code|data|stor|shar|background|text|sms|email|communicat)`,
    String.raw`terms (?:and|&) conditions|terms of (?:use|service)|privacy (?:policy|notice|statement)|code of conduct|personal data|data (?:retention|processing|protection)`,
    String.raw`\bnda\b|non-disclosure|\barbitration\b|\bwaiv|\bopt[- ]?(?:in|out)\b|\bsubscribe\b|job alerts|newsletter|(?:receive|get) (?:marketing|emails|texts|updates|alerts|newsletters)|marketing emails`,
    String.raw`\backnowledg|\bsignature\b|\bsign (?:here|below)\b|\be-?sign\b|\bdigital(?:ly)? sign(?:ed|ature|ing)?\b|\belectronic(?:ally)? sign|serves as your signature`,
    String.raw`\b(?:permit|allow|authori[sz]e) us\b|give (?:us )?permission|\bpermission to (?:share|store|contact|process|text|email|use)|^(?:may|can|could) we\b`,
    String.raw`\benter your (?:(?:full|legal) )*name below\b|\bname \(?please print\)?|\b(?:attested|submitted|completed) by\b|\bname of (?:the )?person completing\b|^(?:mm ?/ ?dd ?/ ?yyyy|dd ?/ ?mm ?/ ?yyyy)$|^(?:day|month|year)(?: ?/ ?(?:day|month|year))*$`,
    String.raw`\binitials\b|\bprint(?:ed)? (?:your )?name\b|\btype (?:your )?(?:(?:full|legal) )*name\b|\benter your (?:(?:full|legal) )*name to (?:confirm|sign|certify|acknowledge)\b|\bsignatory\b|\binitial here\b|\bplease initial\b|^initial$|^enter (?:the |today'?s )?date\b|\bname and date\b|\b(?:applicant|candidate) certification\b`,
    String.raw`\b(?:today'?s|todays|current) date\b|^date(?: today| submitted| signed| completed| of (?:application|signing|signature))?\s*:?\s*(?:\(.*\))?\s*:?$|^today$|\bdate of application\b|\bdate signed\b|\bdate today\b|\b(?:submission|application|signature) date\b|\bdate submitted\b|\bdate of signing\b`,
    String.raw`(?:information|answers?|statements?) (?:i |you )?(?:have )?provided (?:is|are) (?:true|accurate|truthful)|\binformation is (?:true|accurate|truthful)`,
  ].join("|"), "i");
  // an option that agrees, accepts, consents or certifies is an agreement too ("authorize", not "authorized to work")
  const AGREEING_OPTION = /\b(?:agree|agreed|accept|consent|acknowledg\w*|certify|waive|i have read|have read|authori[sz]e|permit)\b/i;
  const isAgreement = (label, options) => {
    const s = String(label == null ? "" : label).replace(/[‘’‛`´]/g, "'").replace(/[*✱]/g, "").replace(/\s+/g, " ").trim();
    return AGREEMENT.test(s) || (Array.isArray(options) && options.some((o) => AGREEING_OPTION.test(String(o))));
  };

  // A signature or a date the person fills in themselves (not a clause to accept): the panel says "sign and date this yourself"
  // for these and keeps the wording about reading the terms for the real agreements.
  const SIGNING = /\b(?:signature|sign(?:ed)?|initials?|date|mm\/dd\/yyyy|name)\b/i;
  const CLAUSE = /\bi (?:hereby |also |further )?(?:agree|accept|certify|consent|confirm|acknowledge|authori[sz]e|understand|declare|attest)\b|\bterms\b|\bpolic(?:y|ies)\b|\bprivacy\b|\bconsent\b|\bhereby\b/i;
  const isSignature = (label) => {
    const s = String(label == null ? "" : label).replace(/[‘’‛`´]/g, "'").replace(/[*✱]/g, "").replace(/\s+/g, " ").trim();
    if (CLAUSE.test(s)) return false;
    // ("Legal name (type to sign)": the words say what the box is for, whatever the agreement list makes of it)
    return (AGREEMENT.test(s) && SIGNING.test(s)) || /\b(?:to sign|sign here|signature|e-?signature)\b/i.test(s);
  };

  Object.assign(J, { statusSet, statusOption, shown, shownMine, mark, unmark, colourOf, captchaFind, captchaVisible, legalWant, plainOptions, isAgreement, isSignature, sameCompany, setLive: (o) => { live = o; }, ownWrite: () => writing > 0, typing: typingNow, keepFocus, plan, isPlaceholder, flagged: (e) => flagged.has(e), typedAt: () => typedAt,
    userField: () => (typeof document !== "undefined" && isFieldEl(document.activeElement) ? document.activeElement : null), match, bestKind, norm, sameValue, sameText, phoneDigits, isPhone, sleep, waitFor, visible, best, setNative, setText, setSelect, choose, chooseMany, pickCombo, pickLocation, attachFile, fillBox, press });
})();
// for the unit tests in node; a page has no `module`
if (typeof module !== "undefined" && module.exports) module.exports = globalThis.__jh;
