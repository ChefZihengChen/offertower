// Workday (*.myworkdayjobs.com). The Open JobHunt app may have handed over a pack for this job; then:
//   - always: a note in the panel. On the sign-in or sign-up page: "sign up or in yourself" (the extension never reads or
//     writes a password box); on the form when the user has switched filling off: "fill this form yourself, your answers are on the
//     Open JobHunt page". Nothing is filled.
//   - experimental, ON unless the user switched it off on the options page (stored as workdayBeta: false; never stored = on): fill the basic fields from the
//     pack. Workday's form comes in steps; the user signs in and clicks Next and Submit, and each step is filled when
//     it appears:
//       My Information   name, email, phone number, address line, city, postal code
//       My Experience    the resume file, school, degree
//       Questions        "authorized to work" and "need sponsorship", only in their plain wording and only with the
//                        user's own Yes or No from their profile (pack.profile.authorized / .sponsor); a question
//                        worded so that the answer could flip (without sponsorship, not, any employer ...) or anything
//                        else is left to the user and marked. What was filled from the profile is marked yellow.
// It never clicks Next, Submit or an agreement, never answers voluntary self-identification questions, never touches
// a CAPTCHA, and never looks at what is typed in a password box.
(async () => {
  if (globalThis.__jhWorkday) return;
  globalThis.__jhWorkday = true;
  const J = globalThis.__jh;
  // A stop has a reason (see ats.js): only this job's AI ("card"), all AI ("ai"), or the permission was taken away (no scope).
  let why = "revoked";
  const scoped = (m) => { if (m && m.scope === "card") why = "cardPaused"; else if (m && m.scope === "ai") why = "aiStopped"; };
  // The words are in the language of the Open JobHunt page (see i18n.js); LANG is the tag the panel carries, set once they are loaded.
  const I = globalThis.__jhI18n;
  let LANG = "en";
  const T = (k, ...subs) => I.T(k === "revoked" ? why : k, ...subs);
  const send = (m) => new Promise((res) => { try { chrome.runtime.sendMessage(m, (r) => { if (r && r.blocked === "revoked") scoped(r); res(chrome.runtime.lastError ? null : r); }); } catch (e) { res(null); } });
  const beta = await new Promise((res) => { try { chrome.storage.local.get("workdayBeta", (v) => res(!(chrome.runtime && chrome.runtime.lastError) && !(v && v.workdayBeta === false))); } catch (e) { res(false); } });   // (storage cannot be read: off, the user may have switched it off)

  // https://acme.wd5.myworkdayjobs.com/[en-US/]AcmeCareers/job/<place>/<slug>/apply/... -> workday:acme/wd5/AcmeCareers:<slug>,
  // the job_key the pipeline wrote (pipeline/boards.py)
  function keyOf(u) {
    const host = /^([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com$/i.exec(u.hostname);
    if (!host) return null;
    const p = u.pathname.split("/").filter(Boolean).filter((x) => !/^[a-z]{2}-[A-Z]{2}$/.test(x));
    const at = p.indexOf("job");
    if (at < 1 || !p[at + 2]) return null;
    return `workday:${host[1]}/${host[2]}/${p[at - 1]}:${p[at + 2]}`.toLowerCase();
  }
  const key = keyOf(new URL(location.href));
  if (!key) return;
  // The background asks the app whether the user still allows filling before it hands the pack over: the pack, or
  // { blocked: "revoked" } (said for good) or { blocked: "unconfirmed" } (nothing is filled; the panel has a Retry button).
  let fillIt = false;
  let pack = null, panel = null;
  // (listened for from the start: a "revoked" that arrives while the pack is being asked for is not missed)
  let told = false;
  try { chrome.runtime.onMessage.addListener((m) => { if (m && m.type === "revoked") { scoped(m); told = true; } }); } catch (e) { /* no messages from the background */ }
  LANG = await I.load();
  // The boxes the person has acted in (a real key press or click; a click on a dropdown's list outside every box counts for the box
  // acted in before it), from the start on: a box that holds an answer the fill did not put there is theirs when they acted in it
  // (listed under "changed by you"), and the page's own saved answers (no action of theirs) are left as they are.
  const acted = new WeakSet();
  let lastActed = null;
  for (const ev of ["input", "change", "click", "keydown"]) document.addEventListener(ev, (e) => {
    if (!e.isTrusted || J.ownWrite() || !e.target || !e.target.closest) return;
    const own = e.target.closest('[data-automation-id^="formField"], [data-automation-id="formField"], fieldset');
    if (own) lastActed = own;
    if (lastActed) acted.add(lastActed);
  }, true);
  for (;;) {
    let r = null;
    for (let i = 0; i < 10 && !r; i++) { r = await send({ type: "get", key }); if (!r) await J.sleep(600); }
    if (r && r.blocked === "revoked") { (panel || makePanel()).freeze(T("revoked")); return; }
    if (r && r.blocked === "unconfirmed") {
      panel = panel || makePanel();
      await new Promise((res) => panel.retry(T("notConfirmed"), T("retry"), res));
      continue;
    }
    pack = r;
    if (panel) panel.go();                      // (after a Retry that worked: the panel draws again)
    break;
  }
  if (!pack) { if (panel) panel.freeze(T("noForm")); return; }                    // the app did not hand this job over: say nothing
  fillIt = beta && !!pack.profile;
  let P = pack.profile || {};

  const A = (id) => document.querySelector(`[data-automation-id="${id}"]`);
  // only whether the page is the sign-in or sign-up page, never the contents of a box
  const signIn = () => !!document.querySelector('[data-automation-id="signInContent"], [data-automation-id="signInSubmitButton"], [data-automation-id="createAccountSubmitButton"], [data-automation-id="createAccountLink"], [data-automation-id="authBox"], input[type="password"]');
  const boxOf = (el) => (el ? el.closest('[data-automation-id^="formField"], [data-automation-id="formField"], fieldset') || el.parentElement : null);
  panel = panel || makePanel();
  if (fillIt) panel.beta();
  // The user changed what they allow (the app sent "revoke"): nothing more is filled here, and the panel says so for good.
  let stopped = told;
  if (told) panel.freeze(T("revoked"));
  try {
    chrome.runtime.onMessage.addListener((m) => {
      if (!m || m.type !== "revoked" || stopped) return;
      scoped(m);
      stopped = true;
      drop();
      panel.freeze([T("revoked"), note()].filter(Boolean).join(" "));
    });
  } catch (e) { /* no messages from the background: nothing to stop */ }
  let filled = 0;
  let letterIn = false;        // the cover letter's file is in the form
  let attached = false;        // the resume is in the form: a stop says so, and the person removes it themselves (nothing is cleared)
  let lastOk = 0;              // (the first box is asked about for real, however soon after the pack came)
  /** What a stop says besides its main sentence: only partly filled, and the resume that is already in the form. */
  const note = () => [filled > 0 ? T("partlyFilled") : "", ...inForm()].filter(Boolean).join(" ");
  const inForm = () => [attached ? T("resumeAttached") : "", letterIn ? T("coverAttached") : ""];
  /** The panel while paused: with something already in the form it says "only partly filled" (and the resume), never also "not filled". */
  const pauseText = () => (filled > 0
    ? [T("partlyFilled"), T("notConfirmedStopped"), ...inForm()].filter(Boolean).join(" ") : T("notConfirmed"));
  /** On a stop the pack (answers, resume) is dropped from this page's memory. */
  function drop() { pack.pdf = null; pack.cover_pdf = null; pack.cover_text = null; pack.profile = null; P = {}; }
  const HALT = { halt: true };
  /** Still allowed? Asked again before the resume goes in and before a field, at most about every 300 ms (the background asks
   *  the app; the answer is only ok / revoked / unconfirmed). Not ok: nothing more is done, the pack is dropped (throws HALT,
   *  which the step catches). "revoked" is for good; "unconfirmed" pauses with Retry, after which the step runs again from
   *  where it stopped (a box with something in it is never overwritten). */
  async function ok(force) {
    if (stopped) throw HALT;
    if (J.typing()) {
      // the person is typing in a box: nothing is written (and the cursor is not taken) until they stop for about a second; the
      // permission is still asked on the usual rhythm meanwhile
      panel.typing();
      while (J.typing() && !stopped) { await J.sleep(60); await ask(false); }
      if (stopped) throw HALT;
      panel.go();
      showNow();
    }
    return ask(force);
  }
  async function ask(force) {
    if (stopped) throw HALT;
    if (!force && Date.now() - lastOk < 300) return;
    const at = Date.now();                               // (an answer is as old as the moment the question went out)
    const r = await send({ type: "recheck", key });
    if (stopped) throw HALT;
    if (r && r.ok) { lastOk = Math.max(lastOk, at); return; }
    if (r && r.blocked === "revoked") { revokeNow(); throw HALT; }
    pause();
    throw HALT;
  }
  function revokeNow() { drop(); stopped = true; panel.freeze([T("revoked"), note()].filter(Boolean).join(" ")); }
  /** Every pause begins here (the recheck before a field, the confirm on arriving at a step): what each box holds is noted once (the
   *  first pause only, so a second pause does not forget what the person changed after the first), the pack is dropped, and Retry waits. */
  function pause() {
    takeSnapOnce();
    drop();
    waiting = true;
    panel.retry(pauseText(), T("retry"), retryAsk);
  }
  /** Every pause ends here: the pack is back, what the person changed meanwhile is theirs (noteTouched), and the step goes on. */
  function resume(g) {
    Object.assign(pack, g);
    P = pack.profile || {};
    noteTouched();
    snapped = false;
    lastOk = Date.now();
    waiting = false;
    panel.go();
    tick();
  }
  async function retryAsk() {
    const g = await send({ type: "get", key });
    if (stopped) return;
    if (g && g.blocked === "revoked") { stopped = true; panel.freeze([T("revoked"), note()].filter(Boolean).join(" ")); return; }
    if (!g || g.blocked || !g.profile) { panel.retry(pauseText(), T("retry"), retryAsk); return; }
    resume(g);
  }
  // What the person did during a pause: every field's state is noted when it starts and compared when it ends; a field that is
  // different is theirs and is not touched (a radio or checkbox counts by whether it is checked, a list by what it shows).
  const FIELDS = '[data-automation-id="formField"], fieldset';
  const snapW = new WeakMap(), touched = new WeakSet();
  const sigW = (box) => [...box.querySelectorAll("input, textarea")].filter((e) => e.type !== "file" && e.type !== "hidden")
    .map((e) => (e.type === "radio" || e.type === "checkbox" ? (e.checked ? "1" : "0") : e.value)).join("|")
    + "#" + [...box.querySelectorAll("button")].map((b) => b.innerText).join("|");
  let snapped = false;
  function takeSnapOnce() { if (snapped) return; snapped = true; for (const b of document.querySelectorAll(FIELDS)) snapW.set(b, sigW(b)); }
  function noteTouched() { for (const b of document.querySelectorAll(FIELDS)) { const s = snapW.get(b); if (s !== undefined && s !== sigW(b)) touched.add(b); } }
  // from here the shared helpers (fill.js) look at the stop flag, and ask about the permission again while they wait
  J.setLive({ stopped: () => stopped, check: async () => { await ok(); return true; } });
  const todo = new Map();      // label -> { kind, value }, for the panel

  /** A box that holds an answer the fill did not put there, and that the person acted in, is theirs: listed under "changed by you"
   *  with what it holds, not counted, not marked. A box the person never touched (the page's own saved answer) is not listed. */
  function takeOver(ctl, legal, answer) {
    const box = boxOf(ctl);
    if (!box || written.some((w) => w.box === box)) return false;
    // (a legal question that already holds an answer is kept even with no action of the person seen: this script may have been loaded
    // after they gave it, or the page filled it; then it is listed as "already answered, please check", not as theirs)
    const touched = acted.has(box);
    if (!touched && !legal) return false;
    const radios = [...box.querySelectorAll('input[type="radio"]')];
    const isList = !!(ctl.matches && ctl.matches("button"));
    const held = radios.length ? radios.some((r) => r.checked)
      : isList ? !!ctl.textContent.trim() && !J.isPlaceholder(ctl.textContent) : !!String(ctl.value || "").trim();
    if (!held) return false;
    // what the box holds is the very answer the extension would give: kept, and nothing is said (no "you changed this")
    // (a legal question: it is listed yellow like an answer the extension chose itself, "from your profile, please check")
    if (answer != null && holdsAnswer(ctl, box, radios, isList, answer)) { if (legal) mark(ctl, "check"); return true; }
    const label = labelOf(ctl);
    if (!label) return false;
    const e = todo.get(label);
    if (e && (e.kind === "mine" || e.kind === "prefilled")) return true;
    todo.set(label, touched ? { kind: "mine", box } : { kind: "prefilled", box, profile: answer == null ? "" : String(answer), pre: valueOf(box), preAt: Date.now() });
    if (!touched) J.mark(box, "check", T("labelPrefilled"));
    return true;
  }
  // Whole-answer comparison, never letters ("Not sure" is not "No", "Alexander" is not "Alex"): a radio or list by the same matching the
  // fill uses to choose, a text box by its text with case and punctuation put aside, as a whole.
  function holdsAnswer(ctl, box, radios, isList, answer) {
    if (radios.length) {
      const on = radios.filter((r) => r.checked);
      const pick = J.best(radios, answer, (r) => (r.closest("label") || {}).innerText || r.value) || J.best(radios, answer, (r) => r.value);
      return on.length === 1 && on[0] === pick;
    }
    if (isList) {      // one option on show: the same whole option, or the answer followed by a comma ("No, I do not require ...")
      const h = J.norm(ctl.textContent), w = J.norm(answer);
      return !!w && (h === w || h.startsWith(w + ","));
    }
    if (J.isPhone(ctl)) return J.sameValue(ctl, ctl.value, answer);
    return J.sameText(ctl.value, answer);
  }
  async function text(id, v, opts) {
    const el = A(id);
    if (stopped || !el || !v) return;
    if (el.value) { takeOver(el, false, v); return; }        // never overwrite what is there
    await ok();
    if (el.value) { takeOver(el, false, v); return; }        // (typed while the app was being asked)
    if (await J.setText(el, v, opts)) { filled++; wrote(el); }
    else todo.set(labelOf(el), { kind: "failed" });
  }
  /** Workday's dropdown: a button that opens a list of [role=option]. */
  async function dropdown(btn, want, kind) {
    if (!btn || !want) return false;
    await ok();
    if (takeOver(btn, false, want)) return null;             // (answered by the person before, or while the app was being asked)
    J.press(btn);
    let hit = null;
    // degree, school and major (kind): the strict matcher, one option fits or nothing is chosen; other lists: Yes/No wording
    // a Yes/No answer is given only to a list that has nothing but Yes and No in it: an option with more to say may mean more
    // a list of statuses: the one option that names the pack's status (J.statusOption), or none
    const pick = (opts) => (kind === "status" ? (opts.length ? opts[J.statusOption(opts.map((o) => o.innerText), want)] || null : null)
      : kind ? J.bestKind(kind, opts, want, (o) => o.innerText)
      : J.plainOptions(opts.map((o) => o.innerText)) ? J.best(opts, want, (o) => o.innerText) : null);
    await J.waitFor(() => (hit = pick([...document.querySelectorAll('[role="option"]')].filter(J.visible))), 3000);
    if (touched.has(boxOf(btn))) return null;                // the person took this list over during a pause
    if (takeOver(btn, false, want)) return null;             // (chose from the list themselves while it was open)
    if (!hit) { J.press(btn); return false; }
    J.press(hit);
    justWrote = { box: boxOf(btn), base: valueOf(boxOf(btn)), at: Date.now() };       // (what the click itself left, before the page and the person get a moment)
    await J.sleep(150);
    return true;
  }
  function labelOf(el) {
    const box = boxOf(el);
    const l = box && box.querySelector("label, legend");
    return ((l && l.innerText) || el.getAttribute("aria-label") || el.name || "").replace(/\s+/g, " ").replace(/[*✱]/g, "").trim().slice(0, 80);
  }
  const WORDS = { need: "labelNeed", failed: "labelNeed", check: "labelCheck", voluntary: "labelYours", consent: "labelYours" };
  function mark(el, kind) {
    const box = boxOf(el);
    if (!box || box.hasAttribute("data-jh")) return;
    J.mark(box, kind, T(WORDS[kind]));
    todo.set(labelOf(el), { kind, box, ...(kind === "check" ? { value: J.shown(box), sig: sigW(box) } : {}), ...(kind === "consent" ? { sign: J.isSignature(labelOf(el)) } : {}) });
  }
  // (the page may replace a question's whole node: it is found again by its label, never kept as an old node)
  function reBox(label, v) {
    if (v.box && v.box.isConnected) return v.box;
    for (const b of document.querySelectorAll(FIELDS)) {
      const l = b.querySelector("label, legend");
      if (l && l.innerText.replace(/\s+/g, " ").replace(/[*✱]/g, "").trim().slice(0, 80) === label) { v.box = b; return b; }
    }
    return v.box;
  }
  const showNow = () => panel.show(filled, todo, J.captchaVisible());
  // What a box holds, read so that formatting does not count (case, spaces, brackets, hyphens; a phone number by its digits).
  const valueOf = (box) => {
    if (!box) return "";
    const ph = [...box.querySelectorAll("input")].find((i) => J.isPhone(i));
    if (ph) return J.phoneDigits(ph.value);
    return String(J.shown(box) || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  };
  // Every box the fill wrote, with what it held right after. A trusted action (a real key press or click, anywhere on the page: a
  // dropdown's list sits outside the question's box) after that moment, and a value that is really different now, makes the box the
  // person's. The page's own writes, re-renders and reformatting never count: no trusted action, or the same value.
  const written = [];
  let lastTrusted = 0, scanTimer = 0;
  let justWrote = null;
  const wrote = (el, label) => {
    const box = boxOf(el);
    if (!box) return;
    const j = justWrote && justWrote.box === box ? justWrote : null;
    written.push({ label: label || labelOf(el), box, base: j ? j.base : valueOf(box), at: j ? j.at : Date.now() });
  };
  // an answer is on the box (not empty, not a "Select One")
  const heldNow = (box) => { const s = J.shown(box); return !!s && !J.isPlaceholder(s); };
  function rescan() {
    let changed = false;
    // a voluntary question (Gender ...) the person has answered since it was listed as theirs to answer: it is theirs, not ours
    for (const [l, e] of todo) {
      if (e.kind === "voluntary" && e.box && e.box.isConnected && acted.has(e.box) && heldNow(e.box)) { e.kind = "mine"; J.unmark(e.box); changed = true; void l; }
      // an answer that was already on the form ("please check") and that the person has changed since: theirs, nothing left to check
      else if (e.kind === "prefilled" && lastTrusted >= e.preAt && valueOf(reBox(l, e)) !== e.pre) { e.kind = "mine"; J.unmark(e.box); changed = true; }
    }
    for (const w of written) {
      const e = todo.get(w.label);
      reBox(w.label, w);
      if (e && w.box) e.box = w.box;
      if (w.mine) continue;
      if (e && e.kind !== "check") continue;
      if (!(lastTrusted > w.at)) { w.base = valueOf(w.box); continue; }
      if (valueOf(w.box) === w.base) continue;
      w.mine = true; changed = true; filled--;
      J.unmark(w.box);
      if (e) e.kind = "mine"; else todo.set(w.label, { kind: "mine", box: w.box });
    }
    return changed;
  }
  for (const ev of ["input", "change", "click", "keydown"]) document.addEventListener(ev, (e) => {
    if (!e.isTrusted || J.ownWrite() || stopped) return;
    lastTrusted = Date.now();
    clearTimeout(scanTimer);
    scanTimer = setTimeout(() => { if (!stopped) { rescan(); showNow(); } }, 300);
  }, true);
  /** A required question that is still empty: the person's to answer (a clause to accept, a file and a checkbox are not asked about here). */
  function emptyRequired(box, ctl, radios, label) {
    if (ctl.type === "checkbox" || ctl.type === "file") return false;
    if (!(/\*/.test(label) || ctl.getAttribute("aria-required") === "true" || ctl.required)) return false;
    if (radios.length) return !radios.some((r) => r.checked);
    if (ctl.matches('button[aria-haspopup="listbox"]')) { const t = ctl.textContent.trim(); return !t || J.isPlaceholder(t); }
    return !String(ctl.value || "").trim();
  }

  async function myInformation() {
    await text("legalNameSection_firstName", P.first);
    await text("legalNameSection_lastName", P.last);
    await text("email", P.email);
    await text("phone-number", P.phone, { national: true });      // (its country code is a dropdown of its own: the box holds the national number)
    await text("addressSection_addressLine1", P.address1);
    await text("addressSection_city", P.city);
    await text("addressSection_postalCode", P.postal);
  }
  async function myExperience() {
    // (a box for a cover letter carries the same automation id: the resume goes to the one that is not)
    const file = [...document.querySelectorAll('[data-automation-id="file-upload-input-ref"]')].find((e) => !forLetter(e));
    if (file && pack.pdf && !(file.files && file.files.length)) {
      await ok(true);                                        // asked again just before the file goes in
      if (stopped || !pack.pdf) throw HALT;
      try { if (J.attachFile(file, pack.pdf, pack.file_name || "Resume.pdf")) { filled++; attached = true; } } catch (e) { todo.set(T("tagResume"), { kind: "failed" }); }
    } else if (file && !pack.pdf) mark(file, "need");
    // school and major are a text box or a list, depending on the company; a list is matched strictly, and when no single
    // option fits the field stays empty and is marked for the user
    const school = A("school");
    if (school && school.matches("button")) await pickList(school, P.school, "school");
    else await text("school", P.school);
    await pickList(A("degree"), P.degree, "degree");
    await pickList(A("fieldOfStudy") || A("major"), P.major, "major");   // P.major: only when the pack carries one
  }
  /** Is this file or text box one for a cover letter and nothing else, by its own label (or, with none, the heading right above it)? */
  function forLetter(el) {
    const s = labelOf(el) || nearHeading(boxOf(el) || el);
    return /cover\s*letter/i.test(s) && !/resume|\bcv\b/i.test(s);
  }
  const lettered = new WeakSet();      // boxes already tried: a letter that did not go in is not tried again at every change of the page
  /** The cover letter, when this step has a box for one: the PDF into a file box, the words into a text box. A failure is said about that box only. */
  async function coverLetter() {
    for (const el of document.querySelectorAll('input[type="file"], textarea')) {
      if (stopped || waiting) return;
      if (lettered.has(el) || !forLetter(el) || touched.has(boxOf(el))) continue;
      const isFile = el.type === "file", has = () => (isFile ? !!(el.files && el.files.length) : !!el.value);
      if (has()) { lettered.add(el); continue; }                       // the person's own, or already in
      const missing = () => mark(el, /\*/.test(((boxOf(el) || el).querySelector("label, legend") || {}).innerText || "") || el.required || el.getAttribute("aria-required") === "true" ? "need" : "voluntary");
      if (!(isFile ? pack.cover_pdf : pack.cover_text)) { lettered.add(el); missing(); continue; }
      await ok(true);
      if (has()) { lettered.add(el); continue; }
      let ok1 = false;
      try { ok1 = isFile ? J.attachFile(el, pack.cover_pdf, pack.cover_name || "Cover_Letter.pdf") : await J.setText(el, pack.cover_text); } catch (e) { ok1 = false; }
      lettered.add(el);
      if (!ok1) { missing(); continue; }
      filled++;
      if (isFile) letterIn = true; else { mark(el, "check"); wrote(el); }
    }
  }
  async function pickList(btn, want, kind) {
    if (stopped || !btn || !want || btn.getAttribute("data-jh-done") || touched.has(boxOf(btn))) return;
    const got = await dropdown(btn, want, kind);
    if (got === null || stopped || waiting) return;          // (stopped while it waited: it did not fail, so it is not marked)
    if (got) { filled++; btn.setAttribute("data-jh-done", "1"); wrote(btn); } else mark(btn, "failed");
  }
  const VOLUNTARY = /gender|race|ethnicity|veteran|military|disabilit|hispanic|latino|lgbt|sexual orientation|transgender/i;
  /** The text of the closest heading (h2, h3, h4) in front of the box, climbing out of its wrappers; "" when there is none. */
  function nearHeading(box) {
    const H = "h2, h3, h4, h5, [role='heading']";
    for (let n = box, i = 0; n && n !== document.body && i < 8; n = n.parentElement, i++) {
      for (let s = n.previousElementSibling; s; s = s.previousElementSibling) {
        if (s.matches(H)) return s.innerText || "";
        const inner = [...s.querySelectorAll(H)].pop();
        if (inner) return inner.innerText || "";
      }
    }
    return "";
  }

  async function questions() {
    for (const box of document.querySelectorAll('[data-automation-id="formField"], fieldset')) {
      if (stopped) return;
      if (box.hasAttribute("data-jh") || box.querySelector("[data-jh-done]") || touched.has(box)) continue;
      const label = ((box.querySelector("label, legend") || {}).innerText || "").replace(/\s+/g, " ");
      const ctl = box.querySelector('button[aria-haspopup="listbox"], input[type="radio"], input:not([type="hidden"]), textarea');
      if (!ctl) continue;
      const radios = [...box.querySelectorAll('input[type="radio"]')];
      const options = radios.length ? radios.map((r) => ((r.closest("label") || {}).innerText || r.value || "").trim()) : undefined;
      // a lone checkbox is a tick-to-confirm: never ours
      const lone = ctl.matches('input[type="checkbox"]') && box.querySelectorAll('input[type="checkbox"]').length === 1;
      // theirs, whatever the pack says: a clause to accept or a signature is "terms: read and decide"; a self-identification question is "voluntary"
      if (J.isAgreement(label, options) || lone) { mark(ctl, "consent"); continue; }
      if (VOLUNTARY.test(label)) {
        // one the person already answered themselves (a real action in it, an answer on it): theirs, listed under "changed by you"
        if (acted.has(box) && heldNow(box) && label.trim()) todo.set(labelOf(ctl), { kind: "mine", box });
        else mark(ctl, "voluntary");
        continue;
      }
      // a note under the question (helper text, or what the field points to with aria-describedby) may turn the meaning round
      const notes = [...box.querySelectorAll('p, small, [data-automation-id*="elp"], [data-automation-id*="int"], [class*="elp"], [class*="int"]')]
        .filter((n) => !n.closest("label, legend, button, [role=listbox]")).map((n) => n.innerText);
      for (const id of (ctl.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean)) { const n = document.getElementById(id); if (n) notes.push(n.innerText); }
      const description = notes.map((s) => (s || "").trim()).filter(Boolean).join(" ");
      // only the user's own Yes or No, only in the question's plain wording (J.legalWant): any other wording, or no
      // answer in the profile, means the question is theirs
      // the heading of the step the question is on (Workday's page header); when it cannot be read, nothing is passed
      // (the page header first, else the first h2; and the nearest smaller heading above the question: all must be plain ones)
      const head = document.querySelector('[data-automation-id="pageHeader"]') || document.querySelector("h2");
      const q = J.legalWant(label, P, { options, description, section: [head ? head.innerText : "", nearHeading(box)], company: pack.company, country: pack.country });   // (no pack.country: "this location" stays the user's)
      if (q === null) {                                   // not one of ours (the other steps' fields, or other questions)
        if (emptyRequired(box, ctl, radios, label)) mark(ctl, "need");   // but a required one left empty is the person's to answer: red and listed
        continue;
      }
      // a radio or list that already holds an answer (the person's, or the page's) is kept and listed as such, also when the profile
      // cannot settle the question (more than Yes / No on offer): never "answer this yourself" over an answer that is there
      if (radios.some((r) => r.checked) || (ctl.matches('button[aria-haspopup="listbox"]') && !J.isPlaceholder(ctl.textContent) && ctl.textContent.trim())) { takeOver(radios.find((r) => r.checked) || ctl, true, q.answer); continue; }
      // (a list of statuses not opened yet: the option is picked once the list shows it, by the pack's status word alone)
      const pickStatus = q.pick === true && ctl.matches('button[aria-haspopup="listbox"]');
      if (q.answer === null && !pickStatus) { mark(ctl, "need"); const en = todo.get(labelOf(ctl)); if (en) { if (q.missing) en.status = true; else en.legal = true; } continue; }       // (a legal question the profile cannot settle: the web page's legal hint; no status in the profile: where to add it)
      // a radio, list or button list that already holds a value the extension did not put there is the person's (or the page's saved answer): never overwritten
      if (radios.some((r) => r.checked) || (ctl.matches('button[aria-haspopup="listbox"]') && !J.isPlaceholder(ctl.textContent) && ctl.textContent.trim())) { takeOver(radios.find((r) => r.checked) || ctl, true, q.answer); continue; }
      await ok();
      if (takeOver(radios.find((r) => r.checked) || ctl, true, q.answer)) continue;       // (answered while the app was being asked)
      let done1 = false;
      if (radios.length) done1 = J.choose(radios, q.answer);
      else if (pickStatus) { done1 = await dropdown(ctl, P.status, "status"); if (done1 === null || stopped || waiting) continue; }
      else if (ctl.matches('button[aria-haspopup="listbox"]')) { done1 = await dropdown(ctl, q.answer); if (done1 === null || stopped || waiting) continue; }
      // counted only when the page now shows it; what was filled from the profile is marked yellow for the user to check
      if (done1 && J.shown(box)) { filled++; ctl.setAttribute("data-jh-done", "1"); mark(ctl, "check"); wrote(ctl); } else mark(ctl, "failed");
    }
  }

  // each step is filled when it appears; the user moves between them
  const done = new Set();
  // Every step is asked about again before anything is filled (the get above asked for the first one).
  const headOf = () => { const h = document.querySelector('[data-automation-id="pageHeader"]') || document.querySelector("h2"); return h ? h.innerText : ""; };
  let askedFor = headOf(), waiting = false;
  async function stillAllowed() {
    if (!fillIt || signIn() || headOf() === askedFor) return true;
    const r = await send({ type: "confirm", key });
    if (r && r.ok) { askedFor = headOf(); return true; }
    if (r && r.blocked === "revoked") { waiting = true; revokeNow(); return false; }
    pause();
    return false;
  }
  async function step() {
    if (stopped || waiting) return;
    if (!(await stillAllowed())) return;
    if (signIn()) { panel.account(); return; }
    if (!fillIt) { panel.manual(J.captchaVisible()); return; }
    const steps = [["legalNameSection_firstName", myInformation], ["file-upload-input-ref", myExperience], ["school", myExperience]];
    try {
      for (const [id, fn] of steps) if (A(id) && !done.has(fn)) { done.add(fn); try { await fn(); } catch (e) { done.delete(fn); throw e; } }
      await coverLetter();
      await questions();
    } catch (e) {
      if (e === HALT) return;          // stopped or paused (see ok): the panel already says which
      throw e;
    }
    if (stopped) return;
    // what the person changed during a pause is theirs, even a box that was filled before the pause
    for (const b of document.querySelectorAll(FIELDS)) {
      if (!touched.has(b)) continue;
      const l = b.querySelector("label, legend");
      const label = l ? l.innerText.replace(/\s+/g, " ").replace(/[*✱]/g, "").trim().slice(0, 80) : "";
      const w = written.find((x) => x.box === b);
      if (w && w.mine) continue;
      if (w) { w.mine = true; filled--; J.unmark(b); }          // (it was filled before the pause: no longer counted)
      const e = todo.get(label);
      if (e) { e.kind = "mine"; e.box = b; } else if (label) todo.set(label, { kind: "mine", box: b });   // (a list not yet reached is listed too)
    }
    rescan();
    showNow();
  }
  let busy = false;
  const tick = async () => { if (busy) return; busy = true; try { await step(); } finally { busy = false; } };
  await tick();
  new MutationObserver(() => { clearTimeout(globalThis.__jhWdT); globalThis.__jhWdT = setTimeout(tick, 400); })
    .observe(document.body, { childList: true, subtree: true });

  function makePanel() {
    const host = document.createElement("div");
    host.style.cssText = "all:initial;position:fixed;top:16px;right:16px;z-index:2147483647;";
    const root = host.attachShadow({ mode: "open" });
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    root.innerHTML = `<style>.c{font:14px/1.45 -apple-system,BlinkMacSystemFont,"PingFang SC","Segoe UI",sans-serif;color:#0f172a;background:#fff;width:300px;
      border:1px solid #cbd5e1;border-radius:12px;box-shadow:0 8px 30px rgba(15,23,42,.18);padding:10px 12px}.h{font-weight:600;margin-bottom:4px}
      .x{font-size:12px;color:#b45309}ul{margin:6px 0;padding-left:16px}.f{font-size:12px;color:#475569}.g{margin:8px 0 2px;font-weight:600;font-size:13px}
      .v{color:#475569}</style>
      <div class="c" lang="${LANG}"><div class="h">Open JobHunt <span class="x"></span></div><div class="b"></div></div>`;
    document.documentElement.appendChild(host);
    const body = root.querySelector(".b");
    // The panel is in one state: "filling" | "paused" | "stopped". Every redraw looks at it first: while paused the Retry button and its
    // sentence stay, whatever else wants to draw; nothing draws once stopped.
    let mode = "filling";
    let frozen = false;
    const set = (html) => { if (!frozen && mode === "filling" && body.innerHTML !== html) body.innerHTML = html; };
    const captcha = (c) => (c ? `<p class="g">${esc(T("captchaLabel"))}: ${esc(T("captchaTag"))}</p><p class="f">${esc(T("captchaNote"))}</p>` : "");
    return {
      beta() { root.querySelector(".x").textContent = T("wdBeta"); },
      go() { if (!frozen) mode = "filling"; },
      // the person is typing: the panel says the extension waits (nothing else draws until go())
      typing() { if (frozen || mode !== "filling") return; mode = "typing"; body.innerHTML = `<p>${esc(T("typing"))}</p>`; },
      freeze(t) { frozen = true; mode = "stopped"; body.innerHTML = `<p>${esc(t)}</p>`; },
      // a sentence and a Retry button: the app could not be asked, so nothing is filled until the user tries again
      retry(t, label, fn) { if (frozen) return; mode = "paused"; body.innerHTML = `<p>${esc(t)}</p><button data-retry style="font:inherit;cursor:pointer;margin-top:6px;padding:6px 12px;border:0;border-radius:8px;background:#1d4ed8;color:#fff">${esc(label)}</button>`; body.querySelector("[data-retry]").onclick = () => fn(); },
      account() { set(`<p>${esc(T("wdAccount"))}</p>`); },
      manual(c) { set(`<p>${esc(T("wdManual"))}</p>${captcha(c)}`); },
      show(n, items, c) {
        const rows = [...items];
        const of = (...kinds) => rows.filter(([, v]) => kinds.includes(v.kind));
        // (the question's own words, and the form's values, are English text of the company's page: marked lang="en")
        const list = (r, f) => `<ul>${r.map(([l, v]) => `<li>${I.rich(`${l === T("tagResume") ? l : I.en(l)}: ${f(v)}`, esc)}</li>`).join("")}</ul>`;
        const red = of("need", "failed"), yellow = of("check"), pre = of("prefilled"), grey = of("voluntary", "consent"), mine = of("mine");
        set(`<p>${esc(T("filledN", n))}${esc(T("sentenceEnd"))}</p>`
          + (red.length ? `<p class="g">${esc(T("leftN", red.length))}</p>${list(red, (v) => (v.kind === "failed" ? T("tagFailed") : v.status ? T("tagStatusMissing") : v.legal ? T("tagLegal") : T("tagNeed")))}` : "")
          + captcha(c)
          + (yellow.length ? `<p class="g">${esc(T("checkN", yellow.length))}</p>${list(yellow, (v) => I.en(v.value || ""))}` : "")
          + (pre.length ? `<p class="g">${esc(T("preN", pre.length))}</p>${list(pre, (v) => { const f = J.shown(v.box); return !f ? T("tagPrefilled") : v.profile ? T("preRow", I.en(f), I.en(v.profile)) : T("preForm", I.en(f)); })}` : "")
          + (grey.length ? `<p class="g">${esc(T("yoursN", grey.length))}</p>${list(grey, (v) => (v.kind === "consent" ? T(v.sign ? "tagSign" : "tagConsent") : T("tagWdVoluntary")))}` : "")
          + (mine.length ? `<p class="g">${esc(T("mineN", mine.length))}</p>${list(mine, (v) => { const now = J.shownMine(v.box, T("tickedWord"), T("unTickedWord")); return now ? T("tagMineIs", now === T("tickedWord") || now === T("unTickedWord") ? now : I.en(now)) : T("tagMine"); })}` : "")
          + `<p class="f">${esc(T("wdSteps"))}</p>`);
      },
    };
  }
})();
