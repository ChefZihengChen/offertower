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

  Object.assign(J, { match, bestKind, norm, sameValue, phoneDigits, isPhone, sleep, waitFor, visible, best, setNative, setText, setSelect, choose, chooseMany, pickCombo, pickLocation, attachFile, fillBox, press });
})();
// for the unit tests in node; a page has no `module`
if (typeof module !== "undefined" && module.exports) module.exports = globalThis.__jh;
