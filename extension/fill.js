// Helpers for putting values into forms built with React (Greenhouse, Ashby) and plain HTML (Lever). They set values
// the way a person's typing would arrive, so the page's own code sees them. Nothing here ever submits a form.
(() => {
  const J = (globalThis.__jh = globalThis.__jh || {});

  const norm = (s) => String(s == null ? "" : s).toLowerCase().replace(/[‘’]/g, "'").replace(/[*✱]/g, "").replace(/\s+/g, " ").trim();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function waitFor(fn, ms = 4000, step = 120) {
    const end = Date.now() + ms;
    for (;;) {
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
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
  }
  const fire = (el, ...types) => types.forEach((t) => el.dispatchEvent(new Event(t, { bubbles: true })));
  const press = (el) => ["pointerdown", "mousedown", "pointerup", "mouseup", "click"].forEach((t) =>
    el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window })));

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

  async function setText(el, v) {
    el.focus();
    setNative(el, v);
    fire(el, "input", "change");
    el.blur();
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
    if (!hit.checked) hit.click();
    return hit.checked;
  }

  function chooseMany(inputs, wants) {
    let any = false;
    for (const w of wants) {
      const hit = best(inputs, w, (i) => labelOf(i) || i.value);
      if (hit) { if (!hit.checked) hit.click(); any = any || hit.checked; }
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

  /** A searchable dropdown: type, wait for its options, click the one that matches. */
  async function pickCombo(input, want, { typed, contains, ms = 3500 } = {}) {
    input.focus();
    press(input);
    setNative(input, typed != null ? typed : want);
    fire(input, "input");
    let hit = null;
    await waitFor(() => {
      const o = optionsNow();
      hit = contains ? o.find((x) => norm(x.innerText).includes(norm(contains))) : best(o, want, (x) => x.innerText);
      return hit;
    }, ms);
    if (!hit) { await clearCombo(input); return false; }
    press(hit);
    await sleep(200);
    input.blur();
    return true;
  }

  /** A place search: type the city, take the first suggestion with the city in it. */
  async function pickLocation(input, want) {
    const city = String(want).split(",")[0].trim();
    return pickCombo(input, want, { typed: city, contains: city, ms: 7000 });
  }

  function attachFile(input, b64, name) {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], name, { type: "application/pdf" }));
    input.files = dt.files;
    fire(input, "input", "change");
    return !!(input.files && input.files.length);
  }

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
      b.click();
      return true;
    }
    const inp = box.querySelector('textarea, input:not([type="hidden"]):not([type="file"]):not([type="radio"]):not([type="checkbox"])');
    if (inp) return setText(inp, q.type === "number" ? v.replace(/[^0-9.]/g, "") : v);
    return false;
  }

  Object.assign(J, { norm, sameValue, phoneDigits, isPhone, sleep, waitFor, visible, best, setNative, setText, setSelect, choose, chooseMany, pickCombo, pickLocation, attachFile, fillBox, press });
})();
