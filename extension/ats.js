// On a Greenhouse, Ashby or Lever application page: if the Open JobHunt app handed over a pack for this job, fill the form,
// mark what the user must answer, check or decide, and record the application once the system's success page shows.
//   red     needs the user (a question only they can answer, a field that did not fill, the resume, a CAPTCHA)
//   yellow  filled from the user's profile (work authorization, sponsorship, the voluntary questions): please check
//   grey    the user's choice (agreements, voluntary questions with no matching option)
// It never clicks Submit, never ticks an agreement, never touches a CAPTCHA. Voluntary self-identification questions are
// answered only when the app's pack carries the user's own answer (check: "voluntary"), and every such answer is marked.
(async () => {
  if (globalThis.__jhRan) return;
  globalThis.__jhRan = true;
  const J = globalThis.__jh;
  const VERSION = chrome.runtime.getManifest().version;
  const SUCCESS = /successfully submitted|application (?:has been |was )?(?:received|submitted)|thanks? (?:you )?for (?:applying|your application)|we(?:'ve| have) received your application|application submitted/i;
  // On the system's own confirmation address (see urlSays) these say it too: "Thank you for your interest in joining our team ... We will review your
  // application" (Greenhouse's newer confirmation page). Never taken on their own: a posting may thank you for your interest before you apply.
  const CONFIRMED = /thanks? (?:you )?for your interest|we will review your application|we(?:'ll| will) (?:be in touch|review your application|get back to you)|your application (?:has been |was )?(?:sent|received|submitted)/i;
  const confirmedText = () => { const t = document.body ? document.body.innerText : ""; return SUCCESS.test(t) || CONFIRMED.test(t); };
  // the "next one" link goes back to the Open JobHunt app on this computer, never anywhere else (nor javascript:)
  const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}\//;
  // Words shown to the user: extension/_locales/<language>/messages.json, in the language of the Open JobHunt page
  // (see i18n.js: that page's language, else the browser's, else English). T("filledN", 3) -> "Filled 3 fields" / "已填好 3 项".
  // A stop has a reason: only this job's AI ("card"), all AI ("ai"), or the permission was taken away (no scope: "revoked").
  // The background says which one with { scope } on its answer or on the "revoked" message; T("revoked") then gives that reason's words.
  let why = "revoked";
  const scoped = (m) => { if (m && m.scope === "card") why = "cardPaused"; else if (m && m.scope === "ai") why = "aiStopped"; };
  // (the language is the Open JobHunt page's, see i18n.js; LANG is the tag the panel carries, set once the words are loaded)
  const I = globalThis.__jhI18n;
  let LANG = "en";
  const T = (k, ...subs) => I.T(k === "revoked" ? why : k, ...subs);
  const send = (m) => new Promise((res) => { try { chrome.runtime.sendMessage(m, (r) => { if (r && r.blocked === "revoked") scoped(r); res(chrome.runtime.lastError ? null : r); }); } catch (e) { res(null); } });

  // (Greenhouse's newer forms put a dropdown's label and control in .select__container, and the voluntary questions have no .field-wrapper
  // around them: without it the box would be the search input's own small wrapper, which shows nothing)
  const BOX = ".ashby-application-form-field-entry, [class*='fieldEntry'], .application-question, .field-wrapper, fieldset, li";
  const container = (el) => (el ? el.closest(BOX) || el.closest(".select__container") || el.parentElement : null);
  function boxByLabel(label) {
    const w = J.norm(label);
    if (!w) return null;
    // two boxes with this very title (two sections of one form): which one is meant cannot be told from the title
    if (titleBoxes(label).length > 1) return null;
    const labs = [...document.querySelectorAll("label, legend, .application-label, [class*='label']")];
    const l = labs.find((x) => J.norm(x.innerText) === w) || labs.find((x) => J.norm(x.innerText).startsWith(w));
    if (!l) return null;
    const el = l.htmlFor && document.getElementById(l.htmlFor);
    return { el: null, box: container(el || l) };
  }
  const byName = (n) => document.querySelector(`[name="${CSS.escape(n)}"]`);
  const YESNO = ".ashby-application-form-input-yesno, [data-option]";
  /** Ashby's question by its id; null when the page has no such question. */
  function byId(q) {
    const id = CSS.escape(q.id);
    const entry = document.querySelector(`[data-field-path="${id}"], [data-field-entry-id$="_${id}"]`);
    if (entry) {
      if (entry.querySelector(YESNO)) return { el: null, box: entry };         // Yes / No buttons (the checkbox beside them is hidden and not the answer)
      const el = document.getElementById(q.id) || entry.querySelector("textarea, select, input:not([type='hidden'])");
      return { el, box: entry };
    }
    const el = document.getElementById(q.id) || byName(q.id) || document.querySelector(`input[name$="_${id}"], input[id*="_${id}-labeled-"]`);
    if (!el) return null;
    const box = container(el);
    return { el: el.matches('input[type="checkbox"]') && box && box.querySelector(YESNO) ? null : el, box };
  }
  /** Every question box whose title is exactly this one, in page order. */
  function titleBoxes(label) {
    const w = J.norm(label);
    const out = [];
    for (const l of document.querySelectorAll("label, legend, .application-label, [class*='label']")) {
      if (J.norm(l.innerText) !== w) continue;
      const el = l.htmlFor && document.getElementById(l.htmlFor);
      const b = (el && container(el)) || container(l);
      if (b && !out.includes(b)) out.push(b);
    }
    return out;
  }

  const ATS = {
    greenhouse: {
      key(u) {
        const p = u.pathname.split("/").filter(Boolean);
        if (p[0] === "embed") {
          const b = u.searchParams.get("for"), t = u.searchParams.get("token");
          return b && t ? `greenhouse:${b}:${t}` : null;
        }
        return p[1] === "jobs" && p[2] ? `greenhouse:${p[0]}:${p[2]}` : null;
      },
      ready: () => document.querySelector("#first_name, #application_form, #application-form"),
      find(q) {
        const el = document.getElementById(q.id === "location" ? "candidate-location" : q.id) || byName(q.id);
        if (el) return { el, box: container(el) };
        const multi = q.id.endsWith("[]") && document.querySelector(`input[name="${CSS.escape(q.id)}"], input[id^="${CSS.escape(q.id.slice(0, -2))}"]`);
        return multi ? { el: null, box: container(multi) } : boxByLabel(q.label);
      },
    },
    ashby: {
      key(u) {
        const p = u.pathname.split("/").filter(Boolean);
        return p.length >= 2 ? `ashby:${p[0]}:${p[1]}` : null;
      },
      ready: () => document.querySelector("#_systemfield_name, .ashby-application-form-field-entry"),
      // By the question's id first: the entry's data-field-path / data-field-entry-id (ends with the id), the input's id or
      // name, a radio's or checkbox's name or id (FORM_QUESTION, FORM_QUESTION-labeled-radio-N). Only then by the title,
      // and when several questions share a title, in the order they come, and only when the counts agree.
      find(q, qs) {
        const hit = byId(q);
        if (hit) return hit;
        const w = J.norm(q.label);
        const sameTitle = (qs || [q]).filter((x) => J.norm(x.label) === w);
        if (sameTitle.length <= 1) return boxByLabel(q.label);
        const free = sameTitle.filter((x) => !byId(x));
        const taken = new Set(sameTitle.map((x) => byId(x)).filter(Boolean).map((x) => x.box));
        const boxes = titleBoxes(q.label).filter((b) => !taken.has(b));
        if (boxes.length !== free.length) return null;           // cannot tell which is which: none is filled
        // by order only when the pack's order is not a guess: a legal answer in the wrong section is worse than an empty one
        if (free.length > 1 && q.check === "legal") return null;
        return { el: null, box: boxes[free.indexOf(q)] };
      },
    },
    lever: {
      key(u) {
        const p = u.pathname.split("/").filter(Boolean);
        return p.length >= 2 ? `lever:${p[0]}:${p[1]}` : null;
      },
      ready: () => document.querySelector('#application-form, form [name="name"]'),
      find(q) {
        const special = { location: "location-input", resume: "resume-upload-input" }[q.id];
        const el = (special && document.getElementById(special)) || byName(q.id);
        return el ? { el, box: el.closest(".application-question, li") || el.parentElement } : boxByLabel(q.label);
      },
    },
  };

  // the word on each kind of mark
  const WORD = { answered: "labelAnswered", need: "labelNeed", failed: "labelNeed", resume: "labelNeed", cover: "labelNeed", coverFree: "labelYours", voluntaryReq: "labelNeed", check: "labelCheck", voluntary: "labelYours", consent: "labelYours" };
  const host = location.hostname;
  const ats = /greenhouse\.io$/.test(host) ? "greenhouse" : /ashbyhq\.com$/.test(host) ? "ashby" : /lever\.co$/.test(host) ? "lever" : null;
  if (!ats) return;
  const A = ATS[ats];
  // Every real key press or click from the moment this script is loaded (before there is a pack: the app may not have been running,
  // the person may have filled boxes by hand before the pack came), kept only as "when" and "which element", in memory, never stored or
  // sent. Which question box an action belongs to is worked out later (ownerOf), once the questions are known. An action that is
  // the browser's own reaction to one of our writes (a click on a radio makes it fire input / change) is not the person's.
  const acts = [];
  for (const ev of ["input", "change", "click", "keydown"]) document.addEventListener(ev, (e) => {
    if (!e.isTrusted || J.ownWrite() || J.flagged(e)) return;
    if (acts.length >= 500) acts.shift();
    acts.push({ at: Date.now(), el: e.target, owner: undefined });
  }, true);
  const key = (A.key(new URL(location.href)) || "").toLowerCase();
  const isTop = window === window.top;

  // the pack can arrive a moment after the tab opens
  // The background asks the app whether the user still allows filling before it hands the pack over: it gives the pack, or
  // { blocked: "revoked" } (not allowed any more: said for good) or { blocked: "unconfirmed" } (the app could not be asked:
  // nothing is filled, the panel has a Retry button).
  // (the "revoked" notice is listened for from the start: one that arrives while the pack is being asked for is not missed)
  let told = false;
  try { chrome.runtime.onMessage.addListener((m) => { if (m && m.type === "revoked") { scoped(m); told = true; } }); } catch (e) { /* no messages from the background */ }
  LANG = await I.load();
  let pack = null, early = null;     // early: the panel shown before there is a pack
  if (key) for (;;) {
    let r = null;
    for (let i = 0; i < 10 && !r; i++) { r = await send({ type: "get", key }); if (!r) await J.sleep(600); }
    if (r && r.blocked === "revoked") { (early || banner({ profileUrl: null })).freeze(T("revoked"), ""); return; }
    if (r && r.blocked === "unconfirmed") {
      early = early || banner({ profileUrl: null });
      await new Promise((res) => early.retry(T("notConfirmed"), T("retry"), res));
      early.say(T("preparing"), null);
      continue;
    }
    pack = r;
    if (!pack && early) early.say(T("noForm"), null);
    break;
  }
  const urlSays = () => /\/(confirmation|thanks)(\/|$)/.test(location.pathname);
  // the confirmation page draws its words a moment after it loads: looked for during a few seconds
  const confirmedSoon = () => (urlSays() ? J.waitFor(confirmedText, 6000, 250).then(Boolean) : Promise.resolve(false));
  if (!pack) {
    // a confirmation page that dropped the job from its address: the job last filled may be recorded as applied, and
    // nothing more. Any page of these systems can show "thank you for applying" (another employer's posting can), so
    // the background gives back only the key and the next link, never the answers or the resume, only for the same
    // board, and this page is never filled with it (security review: a pack must not reach another employer's form).
    if (!(await confirmedSoon())) return;
    const last = await send({ type: "last" });
    const u = new URL(location.href), p0 = u.pathname.split("/").filter(Boolean)[0] || "";
    const board = (ats === "greenhouse" && p0 === "embed" ? u.searchParams.get("for") || "" : p0).toLowerCase();
    if (!last || typeof last.key !== "string" || last.key.split(":")[1] !== board) return;
    const ui = banner({});
    if (last.applied) { ui.done(true, last.next_url); return; }
    const r = await send({ type: "applied", key: last.key, how: "confirmation" });
    ui.done(!!(r && r.ok), (r && r.next) || last.next_url);
    return;
  }

  // In a batch (several forms opened at once) the background may ask for the fill only when the user switches to this
  // tab: browsers slow a tab that is not shown so much that a long form takes minutes.
  const inBatch = !!pack.batch;
  const batchInfo = async () => (inBatch ? send({ type: "batch-info", key: pack.key }) : null);
  const tell = (state) => { if (inBatch && isTop) send({ type: "batch-progress", key: pack.key, state }); };
  const profileUrl = LOCAL.test(String(pack.profile_url || "")) ? pack.profile_url : null;
  const ui = early || banner({ profileUrl });
  ui.profile(profileUrl);
  // The user changed what they allow (the app sent "revoke"): from then on this form is not filled, not reported and not
  // recorded as applied; the panel says so, and says it for good.
  let stopped = false;
  let progress = 0, complete = false;     // how much was put in before the stop: "only partly filled" is said only when it is true
  let letterIn = false;                   // the cover letter's file is in the form (said on a stop, like the resume)
  let attached = false;                   // the resume is in the form: a stop says so, and the person removes it themselves (nothing is cleared)
  let qs = [];                            // the questions of the pack in memory (dropped on a stop, asked for again after a Retry)
  const jobKey = pack.key;
  let lastOk = Date.now();
  let paused = false;
  const ahead = { n: 0, last: 0, bad: null, lat: 0 };      // the permission question asked early (see stillOk)
  /** What a stop says besides its main sentence: only partly filled, and the resume that is already in the form. */
  const note = () => [progress > 0 && !complete ? T("partlyFilled") : "", ...inForm()].filter(Boolean).join(" ");
  const inForm = () => [attached ? T("resumeAttached") : "", letterIn ? T("coverAttached") : ""];
  /** The panel while paused: with something already in the form it says "only partly filled" (and the resume), never also "not filled". */
  const pauseText = () => (progress > 0 && !complete
    ? [T("partlyFilled"), T("notConfirmedStopped"), ...inForm()].filter(Boolean).join(" ") : T("notConfirmed"));
  /** On a stop the pack (answers, resume) is dropped from this page's memory. */
  function drop() { pack.pdf = null; pack.cover_pdf = null; pack.profile = null; pack.questions = []; qs = []; }
  function halt() { stopped = true; clearInterval(globalThis.__jhHb); drop(); ui.freeze(T("revoked"), note()); }
  try {
    chrome.runtime.onMessage.addListener((m) => {
      if (!m || m.type !== "revoked" || stopped) return;
      scoped(m);
      halt();
    });
  } catch (e) { /* no messages from the background: nothing to stop */ }
  if (told) { stopped = true; drop(); ui.freeze(T("revoked"), ""); return; }     // told while the pack was on its way: not even one box is filled
  /** Is filling still allowed? Asked again before the resume is attached and before a field, at most about every 300 ms (the
   *  background asks the app; the answer is only ok / revoked / unconfirmed, never the pack). Not ok: stop at once and drop the
   *  pack; "revoked" is for good; "unconfirmed" pauses with a Retry button, and after it works the fill goes on from where it
   *  stopped (the pack is asked for again), without overwriting what the person typed meanwhile. */
  /** The permission question asked early, while the page works, so the app's time is not waited for: a new one goes out about every
   *  300 ms minus the time the app takes to answer (up to three on their way), so a field is never written on an answer older than
   *  300 ms. A timer calls this about every 100 ms while the form is being filled, and every check does too. */
  function pump() {
    if (stopped || paused || ahead.n >= 3 || Date.now() - ahead.last < Math.max(80, 260 - ahead.lat)) return;
    ahead.n++; const t = ahead.last = Date.now();
    ask().then((a) => {
      ahead.n--; ahead.lat = Date.now() - t;
      if (stopped || paused) return;
      if (a && a.ok) lastOk = Math.max(lastOk, t); else ahead.bad = { r: a || { blocked: "unconfirmed" }, at: t };
    });
  }
  /** One question to the app (through the background, which gives up after 2 s itself); the page does not wait longer than 4 s: no answer is "unconfirmed". */
  const ask = () => Promise.race([send({ type: "recheck", key: jobKey }), J.sleep(4000).then(() => ({ blocked: "unconfirmed" }))]);
  async function stillOk(force) {
    for (;;) {
      if (stopped) return false;
      let r = null, at = 0;
      if (ahead.bad) { r = ahead.bad.r; ahead.bad = null; }              // an answer that came while the page worked, and was not ok
      // (an answer counts for 300 ms from the moment its question went out; when the app takes longer than that to answer, for as long as the
      // app's own answer time plus 100 ms: no answer could be younger than that when it arrives)
      else if (!force && Date.now() - lastOk < Math.min(2000, Math.max(300, ahead.lat + 100))) {
        pump();
        return true;
      } else {
        // No answer younger than 300 ms (the app is slow, or the page was busy): ask now and take this answer, however long it takes
        // (an answer older than 300 ms by the time it is back is still the newest there is, so the page always goes on); the
        // limit of three questions on their way counts this one too
        while (ahead.n >= 3 && !stopped) await J.sleep(15);
        if (stopped) return false;
        at = ahead.last = Date.now(); ahead.n++;
        r = await ask();
        ahead.n--; ahead.lat = Date.now() - at;
        if (stopped) return false;
        // a no that was asked after this one went out is newer than this yes
        if (r && r.ok && ahead.bad && ahead.bad.at > at) { r = ahead.bad.r; ahead.bad = null; }
        else if (r && r.ok) ahead.bad = null;
      }
      if (r && r.ok) { lastOk = Math.max(lastOk, at || Date.now()); return true; }
      paused = true;
      if (!snap) takeSnap();                   // (only at the first pause, before the pack is dropped: the later pauses have no questions left to look at)
      drop();
      if (r && r.blocked === "revoked") { halt(); return false; }
      await new Promise((res) => ui.retry(pauseText(), T("retry"), res));
      if (stopped) return false;
      const g = await send({ type: "get", key: jobKey });
      if (g && g.blocked === "revoked") { halt(); return false; }
      if (g && g.blocked) continue;                       // still not sure: the pause comes again
      if (!g || !g.questions) { halt(); return false; }   // the pack is gone
      Object.assign(pack, g);
      qs = pack.questions || [];
      noteTouched();                                      // which fields the person changed during the pause
      lastOk = Date.now(); ahead.bad = null; paused = false;
      ui.say(T("filling"), null);
      return true;
    }
  }
  /** A wait that asks about the permission on the usual rhythm (every 300 ms) instead of sleeping through it. False when stopped. */
  async function settle(ms) {
    // (by the clock, not by slices: the questions take time too, and the wait must not grow by their sum)
    const end = Date.now() + ms;
    while (!stopped && Date.now() < end) {
      await J.sleep(Math.min(60, Math.max(0, end - Date.now())));      // (short slices: the next ask is sent early and its answer is not waited for)
      if (!(await stillOk(false))) return false;
    }
    return !stopped;
  }
  // What the person did during a pause: every field's state is noted when it starts and compared when it ends. A field that is
  // different is theirs (a select, a radio, a checkbox, a combobox, Ashby's Yes / No buttons, a text box): it is not touched,
  // not counted and not marked. A radio or checkbox counts by whether it is checked, never by its value attribute.
  let snap = null;
  const userSet = new Set();
  function sigBox(root, classes) {
    const ctl = [...root.querySelectorAll("input, select, textarea")].filter((e) => e.type !== "file" && e.type !== "hidden")
      .map((e) => (e.type === "radio" || e.type === "checkbox" ? (e.checked ? "1" : "0") : e.value)).join("|");
    const btn = [...root.querySelectorAll("button[aria-pressed], [data-option], [aria-checked]")].map((b) => `${b.getAttribute("aria-pressed")}/${b.getAttribute("aria-checked")}${classes ? "/" + b.className : ""}`).join("|");
    return `${ctl}#${btn}#${J.shown(root) || ""}`;
  }
  function fieldSig(q) {
    const f = q && A.find(q, qs);
    const root = f && (f.box || (f.el && container(f.el)));
    return root ? sigBox(root, true) : null;
  }
  // What a box holds, read so that formatting does not count (case, spaces, brackets, hyphens; a phone number by its digits).
  const valueOf = (box) => {
    if (!box) return "";
    const ph = [...box.querySelectorAll("input")].find((i) => J.isPhone(i));
    if (ph) return J.phoneDigits(ph.value);
    return String(J.shown(box) || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  };
  // Every question the fill wrote, with what its box held right after. A trusted action (a real key press or click, anywhere on the
  // page: a dropdown's list may sit outside the question's box) after that moment, and a value that is really different now, makes
  // the box the person's. The page's own writes, re-renders and reformatting never count: no trusted action, or the same value.
  const written = [];
  let lastTrusted = 0;
  // (the page may replace a question's whole node: such a box is found again by the question's own id, never kept as an old node)
  function boxNow(x) {
    if (x.box && x.box.isConnected) return x.box;
    const f = x.q && x.q.id && qs.length ? A.find(x.q, qs) : null;
    const b = f && (f.box || (f.el && container(f.el)));
    if (b) { x.f = f; x.box = b; }
    return x.box;
  }
  // Which question box each kept action (see `acts` near the top) belongs to: the box it happened in, or, for a click on a dropdown's
  // list that sits outside every box (a portal), the box of the action before it. Worked out when asked, once the questions are
  // known. The fill uses it to know that the person answered a box before the fill reached it (or while it was in the middle of it),
  // so that a change the page made by itself (the resume read late, a reformat) is never taken for theirs.
  let boxList = null, boxListAt = 0;
  const fieldBox = (q) => { try { const f = A.find(q, qs); return f && (f.box || (f.el && container(f.el))); } catch (e) { return null; } };
  function resolveActs() {
    if (!qs.length || !acts.some((a) => a.owner === undefined)) return;
    if (!boxList || Date.now() - boxListAt > 300) { boxList = qs.map(fieldBox).filter(Boolean); boxListAt = Date.now(); }
    let prev = null;
    for (const a of acts) {
      if (a.owner === undefined) a.owner = boxList.filter((b) => b.contains(a.el)).pop() || prev || null;
      prev = a.owner;
    }
  }
  for (const ev of ["input", "change", "click", "keydown"]) document.addEventListener(ev, (e) => {
    if (!e.isTrusted || J.ownWrite() || J.flagged(e)) return;      // (the browser's own events from one of our writes, and keys that landed in a search box holding our cursor, are not the person's actions on it)
    lastTrusted = Date.now();
    if (complete) rescanLater();
  }, true);
  /** The person acted in this box (since that moment). */
  const actedIn = (box, since = 0) => { if (!box) return false; resolveActs(); return acts.some((a) => a.at >= since && a.owner === box); };
  let scanTimer = 0;
  const rescanLater = () => { clearTimeout(scanTimer); scanTimer = setTimeout(() => { if (stopped) return; const a = redScan(); if (rescan() || a) ui.update(filled); else ui.update(filled, true); }, 300); };
  // A red one (a question the extension left to the person, or could not fill) that the person has filled in since turns green ("filled by you"); emptied
  // again, it is red again. Looked at after their key presses and clicks and once a second (a dropdown's choice or a file may show a moment later).
  const REDS = ["need", "failed", "voluntaryReq", "resume", "cover"];
  // What the box held when it was marked red (its own help text, "(.pdf, .docx up to 10MB)", a default the page put there): green only for something
  // else, after a key press or click of the person's in it. Emptied (back to what it held then), red again.
  const filesIn = (b) => [...b.querySelectorAll('input[type="file"]')].reduce((n, i) => n + ((i.files && i.files.length) || 0), 0);
  const holds = (t, b) => (t.red === "resume" || t.red === "cover" ? `${filesIn(b)}|${b.innerText || ""}` : J.shown(b));
  function hasAnswer(t, b) {
    if (t.base0 === undefined) { t.base0 = holds(t, b); t.at0 = Date.now(); }
    const now = holds(t, b);
    if (now === t.base0) return false;
    if (t.kind !== "answered" && !actedIn(b, t.at0)) return false;
    // a file in the box, or a file name the box did not show before (the page may show the chosen file as text): its help text's ".pdf" is not one
    if (t.red === "resume" || t.red === "cover") {
      if (filesIn(b) > 0) return true;
      const names = (x) => (String(x).match(/[A-Za-z0-9][^\s()/\\,:;"'<>|*]*\.(?:pdf|docx?|txt|rtf|odt|pages)\b/gi) || []).map((f) => f.toLowerCase());
      const before = new Set(names(String(t.base0).split("|").slice(1).join("|")));
      return names(b.innerText || "").some((f) => !before.has(f));
    }
    return !!now && !J.isPlaceholder(now);
  }
  function redScan() {
    if (!complete || stopped) return false;
    let changed = false;
    for (const t of todo) {
      const k = t.red || t.kind;
      if (!REDS.includes(k) || !t.box || t.lost) continue;
      if (!t.box.isConnected) { boxNow(t); if (t.box && t.box.isConnected) mark(t); else continue; }
      t.red = k;
      if (t.base0 === undefined) continue;          // (marked before the fill was complete: its starting point is noted with the marks)
      const on = hasAnswer(t, t.box);
      if (on && t.kind !== "answered") { t.kind = "answered"; J.mark(t.box, "answered", T("labelAnswered")); changed = true; }
      else if (!on && t.kind === "answered") { t.kind = k; mark(t); changed = true; }
    }
    return changed;
  }
  /** Look at every written box again. True when one more is the person's now. */
  function rescan() {
    let changed = false;
    for (const w of written) {
      if (w.t && w.t.kind !== "check" && w.t.kind !== "mine") continue;
      boxNow(w);
      if (w.t && w.box) { w.t.box = w.box; w.t.f = w.f; }
      if (w.mine) continue;
      if (!(lastTrusted > w.at)) { w.base = valueOf(w.box); continue; }       // nothing the person did since: whatever it holds is ours
      if (valueOf(w.box) === w.base) continue;
      w.mine = true; changed = true;
      if (w.t) toMine(w.t);
      else { const row = { q: w.q, f: w.f, kind: "mine", qi: w.qi, box: w.box }; todo.push(row); w.t = row; filled--; counted.delete(w.qi); J.unmark(w.box); }
    }
    // an answer that was already on the form ("please check") and that the person has changed since: theirs, nothing left to check. It was
    // never counted as filled, so the count stays.
    for (const t of todo) {
      if (t.kind !== "prefilled") continue;
      const b = boxNow(t) || fieldBox(t.q);
      if (!b || !(lastTrusted >= t.preAt) || valueOf(b) === t.pre) continue;
      J.unmark(b); t.box = b; t.kind = "mine"; changed = true;
    }
    return changed;
  }
  const counted = new Set();       // the questions that were filled and are not in the list below (no check on them): a change by the person takes one off the count
  /** A box the person changed is theirs: not counted as filled, no mark of ours. After the panel is drawn it is redrawn. */
  function toMine(t) {
    J.unmark(t.box || (t.f && (t.f.box || (t.f.el && container(t.f.el)))));
    t.kind = "mine";
    filled--;
  }
  function takeSnap() { snap = qs.map((q) => fieldSig(q)); }
  function noteTouched() {
    if (!snap) return;
    snap.forEach((s, i) => { if (s !== null && fieldSig(qs[i]) !== s) userSet.add(i); });
    snap = null;
  }
  const succeeded = async (how) => {
    if (stopped) return;
    const r = await send({ type: "applied", key: pack.key, how });
    ui.done(!!(r && r.ok), (r && r.next) || pack.next_url, await batchInfo());
  };
  if (pack.applied) { ui.done(true, pack.next_url, await batchInfo()); return; }
  // the system's confirmation page for this very job (its address carries the job): recorded as applied, never taken for a form that is missing.
  // Greenhouse's confirmation address (/embed/job_app/confirmation?for=...&token=..., /<board>/jobs/<id>/confirmation) is reached only by sending the form.
  if (urlSays() && ((await confirmedSoon()) || (ats === "greenhouse" && A.key(new URL(location.href))))) { await succeeded("page"); return; }

  if (pack.batch && pack.batch.defer && document.visibilityState !== "visible") {
    await new Promise((res) => document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") res(); }));
    // shown at last, maybe long after the pack was handed over: ask again whether the user still allows it
    for (;;) {
      if (stopped) return;
      const r = await send({ type: "confirm", key: pack.key });
      if (r && r.ok) break;
      if (r && r.blocked === "revoked") { stopped = true; ui.freeze(T("revoked"), ""); return; }
      await new Promise((res) => ui.retry(T("notConfirmed"), T("retry"), res));
      ui.say(T("preparing"), null);
    }
  }
  // while this form is being filled the background hears from it now and then, so a form that never finishes times out
  if (inBatch && isTop) globalThis.__jhHb = setInterval(() => send({ type: "batch-tick", key: pack.key }), 8000);
  if (stopped) return;
  tell("filling");
  const where0 = await batchInfo();      // in a batch: which form this is and the way to the next one, in every state
  if (!(await J.waitFor(A.ready, 12000, 250))) { if (!stopped) { ui.say(T("noForm"), where0); tell("no_form"); } clearInterval(globalThis.__jhHb); return; }
  if (stopped) return;
  const t0 = Date.now();
  // from here the shared helpers (fill.js) look at the stop flag, and ask about the permission again while they wait
  // cur: the question being written right now; mine(): a real action in its box since the write began (see fill.js)
  let cur = null;
  /** The person is typing in a box: nothing is written until they have stopped for about a second (the permission is asked on the usual
   *  rhythm meanwhile). False when stopped. */
  async function calm() {
    if (!J.typing()) return true;
    ui.say(T("typing"), null);
    while (J.typing() && !stopped) {
      await J.sleep(60);
      if (!(await stillOk(false))) return false;
    }
    if (stopped) return false;
    ui.say(T("filling"), where0);
    return true;
  }
  J.setLive({ stopped: () => stopped, check: () => stillOk(false), calm,
    mine: () => !!cur && (cur.yielded || (cur.yielded = actedIn(cur.box, cur.start))) });
  ui.say(T("filling"), where0);
  qs = pack.questions || [];                 // (before the first wait: a pause during it notes what the boxes hold from these questions)
  // What every box holds the moment the pack is here, before anything is written or waited for. A box that has been acted on by the
  // person since (a real key press or click in it) and holds something else by the time the fill gets to it is theirs: left alone.
  const startAt = Date.now();
  // (what the person did before this moment is marked, not told by the clock: a click in the same millisecond is still before it)
  for (const a of acts) a.early = true;
  // Is this box the person's already, before the fill writes it?
  //  - they acted in it after the pack came, and it holds something else than at the start; or
  //  - they acted in it BEFORE the pack came (the app was not reachable, or the form was opened first), and it holds a value that is
  //    not what the pack would put there (a page that filled itself shows no action of theirs and is handled as before); or
  //  - it is a legal question that already holds a chosen value other than ours: the person's answer, even when this script was loaded
  //    after they gave it (so no action of theirs was seen).
  // "Does the box already hold what the extension would put there?" is never a comparison of letters ("Not sure" and "Prefer not to say"
  // contain "no", "Female" contains "male", "Alexander" starts with "Alex"):
  //  - a choice (radios, checkboxes, a select, Yes / No buttons): the option the fill's own matching would choose, compared with the
  //    one(s) selected now, as a whole option (so "No, I do not require sponsorship" is the very option for "No", "Not sure" is not);
  //  - a search box (combobox): what it shows must be that same option (the same matching, on the shown text);
  //  - a text box: the same text once case, spaces and punctuation are put aside, as a whole; a phone number by its digits.
  const norm1 = (s) => String(s == null ? "" : s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  function holdsOurs(q, box) {
    const p = J.plan(box, q);
    if (p) return p.picks.length > 0 && p.picks.length === p.now.length && p.picks.every((x) => p.now.includes(x));
    if (box.querySelector('[role="combobox"], input[aria-autocomplete="list"]')) {
      // the list may be closed, so only what is on show can be compared: the same whole option, or the profile's word followed by a
      // comma ("No" and "No, I do not require sponsorship"). "Female" is not "Male", "Asian Indian" is not "Asian": when unsure, theirs.
      const flat = (s) => String(s).toLowerCase().replace(/\s+/g, " ").trim();
      const have = J.shown(box).split(/;\s*/).map(flat).filter(Boolean);
      const want = (Array.isArray(q.value) ? q.value : String(q.value == null ? "" : q.value).split(/;\s*/)).map(flat).filter(Boolean);
      const same = (h, w) => norm1(h) === norm1(w) || h.startsWith(w + ",");
      return have.length > 0 && have.length === want.length && have.every((h) => want.some((w) => same(h, w))) && want.every((w) => have.some((h) => same(h, w)));
    }
    const ph = [...box.querySelectorAll("input")].find((i) => J.isPhone(i));
    if (ph) return J.sameValue(ph, ph.value, q.value);
    return J.sameText(J.shown(box), q.value);
  }
  // a search box with half a word in it and nothing chosen: the person stopped in the middle (it holds text, shows no choice)
  const halfTyped = (box) => { const c = box && box.querySelector('[role="combobox"], input[aria-autocomplete="list"]'); return !!c && String(c.value).trim() !== "" && !J.shown(box); };
  /** "mine" (they changed it), "prefilled" (a legal question that already holds another answer, with no action of theirs seen), or null. */
  function theirs(q, box, init) {
    const got = valueOf(box);
    if (actedIn(box, startAt) && init !== null && got !== init) return "mine";
    const raw = J.shown(box);
    if (!raw || J.isPlaceholder(raw)) return null;                 // nothing chosen yet ("Please select", "--", empty)
    if (holdsOurs(q, box)) return null;
    resolveActs();
    if (acts.some((a) => a.early && a.owner === box)) return "mine";
    return q.check === "legal" ? "prefilled" : null;
  }
  const initial = qs.map((q) => (q && q.value ? valueOf(fieldBox(q)) : null));
  const pumpTimer = setInterval(() => { if (stopped || complete) clearInterval(pumpTimer); else pump(); }, 100);
  if (!(await settle(600))) return;

  qs = pack.questions || [];
  const nQ = qs.length;
  const todo = [];
  const failed = [];
  let filled = 0;
  let resumeOk = false, coverOk = false;

  // the resume first: Ashby and Lever read it and may fill fields themselves, which ours then correct
  const rq = qs.find((q) => q.kind === "resume");
  if (rq) {
    const f = A.find(rq);
    const input = f && (f.el && f.el.type === "file" ? f.el : f.box && f.box.querySelector('input[type="file"]'));
    if (input && pack.pdf && !(input.files && input.files.length)) {
      // asked again just before the file goes in (and the stop flag looked at once more: the question takes a moment)
      if (!(await stillOk(true)) || stopped || !pack.pdf) return;
      try { resumeOk = J.attachFile(input, pack.pdf, pack.file_name || "Resume.pdf"); } catch (e) { resumeOk = false; }
      if (resumeOk) { progress++; attached = true; }
      if (!(await settle(2500))) return;               // (the page reads the resume meanwhile; the permission is asked on the usual rhythm)
    }
    if (stopped) return;
    if (!resumeOk) todo.push({ q: rq, f, kind: "resume" });
  }

  // the cover letter's PDF, into its own file box only (a box that may be the resume's, or holds two file inputs, is left alone). Whatever happens to
  // it is said about this box: the resume's row and mark do not change. One the person has put in themselves stays.
  const cq = qs.find((q) => q.kind === "cover");
  if (cq) {
    const f = A.find(cq, qs), rf = rq && A.find(rq);
    const files = f && f.box ? f.box.querySelectorAll('input[type="file"]') : [];
    const input = f && (f.el && f.el.type === "file" ? f.el : files.length === 1 ? files[0] : null);
    const resumes = input && rf && (rf.el === input || (rf.box && !(f.el && f.el.type === "file") && rf.box.contains(input)));
    const own = !!input && !resumes && !!(input.files && input.files.length);
    if (input && !resumes && !own && pack.cover_pdf) {
      if (!(await stillOk(true)) || stopped || !pack.cover_pdf) return;
      if (!(input.files && input.files.length)) {
        try { coverOk = J.attachFile(input, pack.cover_pdf, pack.cover_name || "Cover_Letter.pdf"); } catch (e) { coverOk = false; }
      }
      if (coverOk) { progress++; letterIn = true; }
      if (!(await settle(800))) return;
    }
    if (stopped) return;
    if (!coverOk && !own) todo.push({ q: cq, f: resumes ? null : f, kind: cq.required ? "cover" : "coverFree" });
  }

  // The order of the questions. A search box (a combobox, a place box) has to hold the cursor while it is written: when the person has
  // typed during the fill and their cursor is still in their box, it is left to the end (deferred); the same when the person's keys
  // came while it held our cursor (the search was stopped and is tried again, at most three times). A box that needs no cursor is
  // filled in its place as usual, so with nobody typing the order and the time do not change.
  const order = Array.from({ length: nQ }, (_, i) => i);
  const deferred = new Set(), tries = new Map();
  let lostKeys = false;
  const needsCursor = (q, f) => !!f && ((f.el && f.el.getAttribute && f.el.getAttribute("role") === "combobox") || q.type === "location"
    || !!((f.box || (f.el && container(f.el))) && (f.box || container(f.el)).querySelector('[role="combobox"], input[aria-autocomplete="list"]')));
  /** At the end, a search box waits until the person has left their box or has stopped typing for 5 s. False when stopped. */
  async function freeCursor(box) {
    let said = false;
    for (;;) {
      const u = J.userField();
      if (stopped || !u || (box && box.contains(u)) || Date.now() - J.typedAt() >= 5000) break;
      if (!said) { ui.say(T("typing"), null); said = true; }
      await J.sleep(60);
      if (!(await stillOk(false))) return false;
    }
    if (stopped) return false;
    if (said) ui.say(T("filling"), where0);
    return true;
  }
  J.setLive({ stopped: () => stopped, check: () => stillOk(false), calm, notice: (k) => { if (k === "keyLost") lostKeys = true; },
    mine: () => !!cur && (cur.yielded || (cur.yielded = actedIn(cur.box, cur.start))) });
  for (let k = 0; k < order.length; k++) {
    if (stopped) return;
    const qi = order[k];
    const q = qs[qi];
    if (!q) break;
    if (q.kind === "resume" || q.kind === "cover" || q.kind === "skip") continue;
    const f = A.find(q, qs);
    // an agreement or a signature is the user's, even when the pack carries a value for it (a second safeguard)
    // (the words of the question, the words of its options, or a question that is one lone VISIBLE checkbox: a question
    // with Yes / No buttons has a hidden checkbox beside them, which does not count)
    const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
    const lone = !!(f && f.el && f.el.matches && f.el.matches('input[type="checkbox"]') && seen(f.el)
      && !(f.box || container(f.el)).querySelector(YESNO)
      && [...(f.box || container(f.el)).querySelectorAll('input[type="checkbox"]')].filter(seen).length === 1);
    const agreement = J.isAgreement(q.label, Array.isArray(q.options) ? q.options.map((o) => (o && o.label) || o) : undefined) || lone;
    if (q.kind === "user" || q.kind === "consent" || agreement) {
      // a voluntary question with no option that fits the profile stays the user's; when the form requires it, that is
      // a red one (the form cannot be sent without it), otherwise a grey one
      const voluntary = q.section === "EEO" || q.section === "Demographic";
      todo.push({ q, f, kind: q.kind === "consent" || agreement ? "consent" : voluntary ? (q.required ? "voluntaryReq" : "voluntary") : "need" });
      continue;
    }
    if (!q.value) { if (q.check) { failed.push(q.id); todo.push({ q, f, kind: "failed" }); } continue; }
    // the person is typing: wait for them first (their box is theirs, and the cursor is not taken)
    if (!(await calm())) return;
    // still allowed? (at most about every 300 ms; not ok: this page stops here and the pack is dropped)
    if (!(await stillOk(false))) return;
    // after a pause, what the person changed meanwhile stays (see noteTouched)
    if (userSet.has(qi)) continue;
    const here = f && (f.box || (f.el && container(f.el)));
    // answered by the person before the fill got here (it holds something else than at the start, and they acted in it): theirs
    // a search box the person typed half a word into and left: not cleared, nothing chosen for them, listed as theirs to finish
    if (here && actedIn(here, 0) && halfTyped(here)) { todo.push({ q, f, kind: "need", qi }); continue; }
    const th = here ? theirs(q, here, initial[qi]) : null;
    if (th === "mine") { userSet.add(qi); continue; }
    if (th === "prefilled") { todo.push({ q, f, kind: "prefilled", qi, pre: valueOf(here), preAt: Date.now() }); continue; }
    // a text box that already holds the same thing in another form (a phone number with other brackets, an e-mail in other case, a web
    // address with or without https or the last slash): not rewritten, not listed; it counts as filled
    if (here && !J.plan(here, q) && !here.querySelector('[role="combobox"], input[aria-autocomplete="list"]') && J.shown(here)
      && J.shown(here) !== String(q.value) && holdsOurs(q, here)) { filled++; progress++; counted.add(qi); continue; }
    if (needsCursor(q, f)) {
      const user = J.userField();
      if (!deferred.has(qi) && J.typedAt() > startAt && user && !(here && here.contains(user))) { deferred.add(qi); order.push(qi); continue; }
      if (deferred.has(qi) && !(await freeCursor(here))) return;
    }
    let ok = false;
    cur = { box: here, start: Date.now(), yielded: false };
    const backFocus = J.keepFocus();          // (the cursor stays where the person has it, selection included)
    try { ok = f ? await fillOne(q, f) : false; } catch (e) { ok = false; }
    backFocus();
    const took = cur.yielded || actedIn(cur.box, cur.start); cur = null;      // (also an action in the last moments, after the last step looked)
    if (took) userSet.add(qi);          // (the person acted in this very box while its steps were running)
    if (userSet.has(qi)) continue;      // (a pause in the middle of this very field: the person took it over)
    // the search was stopped because the person's keys came while it held the cursor: tried again at the end (three times at most)
    if (ok === null && (tries.get(qi) || 0) < 3) { tries.set(qi, (tries.get(qi) || 0) + 1); deferred.add(qi); order.push(qi); continue; }
    if (ok === null) ok = false;
    let w = null;
    if (ok) {
      filled++; progress++;
      const row = q.check ? { q, f, kind: "check", qi } : null;
      if (row) todo.push(row); else counted.add(qi);
      const box = f && (f.box || (f.el && container(f.el)));
      if (box) { w = { qi, q, f, box, base: valueOf(box), at: Date.now(), t: row }; written.push(w); }      // (what the write itself left)
    } else { failed.push(q.id); todo.push({ q, f, kind: "failed" }); }
    await J.sleep(80);
    // what the box holds once the page has settled after the write, unless the person has acted since (then what they left is theirs)
    if (w && !(lastTrusted > w.at)) { w.base = valueOf(w.box); w.at = Date.now(); }
  }
  if (stopped) return;
  if (ats === "greenhouse") await greenhouseCountry(qs);
  if (stopped) return;
  consentsOnPage(todo);
  // a key the person pressed while a search box held the extension's cursor that could not be put back in their box: said, red
  if (lostKeys) todo.push({ q: { label: T("keyLost") }, f: {}, kind: "need", lost: true });

  // what the profile's answers came to on the page: read back now, shown in the panel only. An answer the page does not
  // show is not filled: it goes with the red ones. These values are never sent anywhere.
  for (const t of todo) {
    if (t.kind !== "check") continue;
    t.value = J.shown(t.f && (t.f.box || container(t.f.el)));
    if (!t.value) { t.kind = "failed"; filled--; failed.push(t.q.id); }
  }
  // a box the person changed while the fill was paused is theirs, even one the fill had written before the pause: not counted as
  // filled, no mark of ours, the panel says "you changed this" and what the form holds now
  rescan();                         // (a box the person changed while the fill was still going on is theirs too, not "from your profile")
  for (const qi of userSet) {
    const q = qs[qi];
    if (written.some((w) => w.qi === qi && w.mine)) continue;
    for (const w of written) if (w.qi === qi) w.mine = true;
    if (!q || q.kind === "resume" || q.kind === "cover" || q.kind === "skip" || q.kind === "user" || q.kind === "consent") continue;
    const f = A.find(q, qs), t = todo.find((x) => x.qi === qi);
    if (t && t.kind === "check") { toMine(t); }
    else if (!t && f) { const row = { q, f, kind: "mine", qi }; todo.push(row); row.box = f.box || (f.el && container(f.el)); if (halfTyped(row.box)) row.kind = "need"; if (counted.has(qi)) { filled--; counted.delete(qi); } }
  }
  if (stopped) return;
  complete = true;
  J.setLive(null);
  for (const t of todo) mark(t);
  for (const t of todo) if (REDS.includes(t.kind) && t.box) { t.red = t.kind; t.base0 = holds(t, t.box); t.at0 = Date.now(); }
  const RED = ["resume", "cover", "need", "failed", "voluntaryReq"];
  const left = todo.filter((t) => RED.includes(t.kind)).length;
  const check = todo.filter((t) => t.kind === "check").length;
  await ui.result(filled, resumeOk, todo, coverOk);
  clearInterval(globalThis.__jhHb);

  // a CAPTCHA a person can see (also one that pops up after Submit): only looked for, never touched
  let captcha = J.captchaFind();
  const look = () => {
    if (stopped) return;
    const c = J.captchaFind();
    if ((c && c.kind) === (captcha && captcha.kind)) return;
    captcha = c;
    ui.captcha(c);
    send({ type: "captcha", key: pack.key, on: !!c });
  };
  ui.captcha(captcha);
  setInterval(() => { look(); if (!stopped && redScan()) ui.update(filled); }, 1000);
  new MutationObserver(() => look()).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class"] });

  if (!stopped) send({ type: "filled", key: pack.key, data: { ats, filled, failed, left, check, captcha: !!captcha, resume: resumeOk, ms: Date.now() - t0 } });

  // after the user's own Submit: watch for the success page or message
  const baseline = SUCCESS.test(document.body.innerText);
  const baseText = document.body.innerText;
  let submitted = 0;
  document.addEventListener("click", (e) => {
    const b = e.target && e.target.closest && e.target.closest('button, input[type="submit"], [role="button"]');
    // (a Yes / No button has no type, so the browser calls it "submit", but it sends nothing: it is not the user's Submit)
    if (b && !b.closest(YESNO) && !b.hasAttribute("data-option") && !b.hasAttribute("aria-pressed") && /submit|apply/i.test(b.innerText || b.value || "")) submitted = Date.now();
  }, true);
  let reported = false;
  const watch = setInterval(async () => {
    if (stopped || reported || !submitted || Date.now() - submitted > 120000) return;
    const text = document.body.innerText;
    const formGone = !A.ready();
    if (urlSays() || (SUCCESS.test(text) && (!baseline || formGone)) || (formGone && CONFIRMED.test(text) && !CONFIRMED.test(baseText))) {
      reported = true;
      clearInterval(watch);
      await succeeded(urlSays() ? "page" : "message");
    }
  }, 1000);

  // ---------------------------------------------------------------------------------------------------------------
  // a place box: the suggestion first, the typed text when there is none; null (the search was stopped for the person's keys: later) stays null
  async function place(inp, q) { const r = await J.pickLocation(inp, q.value); return r === null ? null : r || J.setText(inp, q.value); }
  async function fillOne(q, f) {
    const { el, box } = f;
    if (el) {
      if (el.type === "file") return false;
      if (el.getAttribute("role") === "combobox") return q.type === "location" ? J.pickLocation(el, q.value) : J.pickCombo(el, q.value);
      if (el.tagName === "SELECT") return J.setSelect(el, q.value);
      if (el.type === "radio" || el.type === "checkbox" || el.type === "hidden") return box ? J.fillBox(box, q) : false;
      if (q.type === "location") return place(el, q);
      return J.setText(el, q.value);
    }
    if (!box) return false;
    if (q.type === "location") {
      const inp = box.querySelector('input:not([type="hidden"])');
      return inp ? place(inp, q) : false;
    }
    return J.fillBox(box, q);
  }

  // Greenhouse asks for the phone's country in its own dropdown, which is not one of the form's questions
  async function greenhouseCountry(qs) {
    const c = document.getElementById("country");
    const phone = qs.find((q) => q.id === "phone");
    if (!c || !phone || !phone.value || (phone.value.trim().startsWith("+") && !phone.value.trim().startsWith("+1"))) return;
    const ctl = c.closest("[class*='control']");
    if (ctl && ctl.querySelector("[class*='single-value']")) return;
    const box = document.getElementById("phone");
    const before = box ? box.value : "";
    await J.pickCombo(c, "United States");
    // picking the country can clear the number in the phone box: put it back
    if (box && before && !box.value) await J.setText(box, phone.value);
  }

  // agreements the form's questions did not list (Ashby's text-message consent): the user's to decide
  function consentsOnPage(todo) {
    const seen = new Set(todo.map((t) => t.f && (t.f.box || t.f.el)).filter(Boolean));
    const groups = new Map();
    for (const i of document.querySelectorAll('input[type="checkbox"], input[type="radio"]')) {
      if (i.checked || !J.visible(i.closest("label") || i) || i.closest("[data-jh]")) continue;
      const box = container(i);
      if (!box || seen.has(box) || groups.has(i.name || box)) continue;
      const text = J.norm(box.innerText).slice(0, 400);
      if (/consent|i agree|acknowledg|terms (and|&) conditions|privacy policy/.test(text) && !/gender|race|veteran|disabilit/.test(text)) groups.set(i.name || box, box);
    }
    for (const box of [...groups.values()].slice(0, 3)) {
      const label = box.innerText.replace(/\s+/g, " ").trim().slice(0, 80);
      todo.push({ q: { label, required: false }, f: { box }, kind: "consent" });
    }
  }

  // an answer written (a text box or a long answer) rather than chosen: the page's own box says so, else the question's type
  // (function declarations, not consts: the page's work above runs before these lines are reached)
  function isText(t) {
    const TEXTY = ["text", "textarea", "number", "date", "url", "email", "tel"];
    const el = t.f && t.f.el;
    if (el && el.tagName === "TEXTAREA") return true;
    if (el && el.tagName === "INPUT") return !/^(radio|checkbox)$/.test(el.type) && el.getAttribute("role") !== "combobox";
    if (el) return false;
    return TEXTY.includes(t.q.type);
  }
  // the long text shown in the panel is cut
  function cut(s, n = 40) { const v = String(s || ""); return v.length > n ? v.slice(0, n).trimEnd() + "…" : v; }
  // the three kinds of mark on the page, each with a word on it (fill.js draws them)
  function mark(t) {
    const b = t.f && (t.f.box || container(t.f.el));
    if (!b) return;
    t.box = b;
    if (t.kind === "mine") return;
    if (t.kind === "prefilled") { J.mark(b, "check", T("labelPrefilled")); return; }
    // (an optional letter that is not in: the person's choice, drawn like the other grey ones)
    J.mark(b, t.kind === "coverFree" ? "voluntary" : t.kind, T(t.kind === "check" && t.q.check === "ai" ? (isText(t) ? "labelAiText" : "labelAi") : t.kind === "check" && t.q.check === "memory" ? "labelMemory" : t.kind === "check" && t.q.check === "facts" ? "labelFacts" : t.kind === "check" && t.q.check === "posting" ? "labelPosting" : WORD[t.kind]));
  }

  function banner(opts) {
    let profileUrl = opts.profileUrl;
    const hostEl = document.createElement("div");
    hostEl.style.cssText = "all:initial;position:fixed;top:16px;right:16px;z-index:2147483647;";
    const root = hostEl.attachShadow({ mode: "open" });
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    root.innerHTML = `<style>
      .c{font:14px/1.45 -apple-system,BlinkMacSystemFont,"PingFang SC","Segoe UI",sans-serif;color:#0f172a;background:#fff;width:340px;
         border:1px solid #cbd5e1;border-radius:12px;box-shadow:0 8px 30px rgba(15,23,42,.18);overflow:hidden;
         display:flex;flex-direction:column;max-height:calc(100vh - 32px)}
      .h{display:flex;align-items:center;gap:8px;padding:10px 12px;background:#1d4ed8;color:#fff;font-weight:600;flex:none}
      .h span{flex:1} .h button{all:unset;cursor:pointer;padding:0 4px;font-size:16px;color:#fff}
      .b{padding:10px 12px;flex:1 1 auto;min-height:0;overflow:auto}
      .ft{flex:none;padding:6px 12px 10px;border-top:1px solid #e2e8f0;background:#fff} .ft:empty{display:none} .ft .f{margin:0} .m{margin:0 0 6px} .gh{margin:10px 0 2px;font-weight:600;font-size:13px}
      ul{list-style:none;margin:2px 0 6px;padding:0} li{display:flex;gap:6px;align-items:baseline;padding:5px 0;border-top:1px solid #f1f5f9;cursor:pointer}
      li:hover .l{text-decoration:underline}
      li.w{flex-wrap:wrap} li.w .l{white-space:normal;flex:1 1 calc(100% - 26px);overflow:visible} li.w .t{box-sizing:border-box;flex:1 1 calc(100% - 22px);max-width:calc(100% - 22px);margin-left:22px;text-align:left;overflow-wrap:anywhere}
      .d{width:16px;height:16px;border-radius:50%;flex:none;align-self:flex-start;margin-top:2px;box-sizing:border-box;font-size:11px;line-height:16px;text-align:center;color:#fff;font-weight:700}
      .r{background:#e11d48}.y{background:#b45309}.a{background:#047857}.g{border:2px solid #94a3b8;background:#fff} .l{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .ai{font-size:10px;color:#b45309;border:1px solid #b45309;border-radius:4px;padding:0 4px;flex:none;position:relative;top:-2px}
      .t{font-size:12px;color:#64748b;flex:none;max-width:45%;text-align:right} .y~.t{color:#0f172a;font-weight:600} .f{font-size:12px;color:#475569;margin-top:6px}
      .ok{color:#047857;font-weight:600} a.n,button.n{all:unset;box-sizing:border-box;cursor:pointer;display:inline-block;margin-top:8px;background:#1d4ed8;color:#fff;font:inherit;text-decoration:none;padding:7px 14px;border-radius:8px}
      a.s{color:#1d4ed8;cursor:pointer;display:inline-block;margin-top:8px;font-size:13px} a.p{color:#1d4ed8}
      .min .b,.min .ft{display:none}
    </style><div class="c" lang="${LANG}"><div class="h"><span class="ti">Open JobHunt</span><button title="${esc(T("collapse"))}">–</button></div><div class="b"><p class="m">${esc(T("preparing"))}</p></div><div class="ft"></div></div>`;
    document.documentElement.appendChild(hostEl);
    // pages that render the whole document (Greenhouse) can drop nodes they did not make: put it back
    setInterval(() => { if (!hostEl.isConnected) (document.body || document.documentElement).appendChild(hostEl); }, 800);
    // .b scrolls (the questions); .ft stays at the bottom of the panel: the reminder and the way to the next form
    const card = root.querySelector(".c"), body = root.querySelector(".b"), foot = root.querySelector(".ft"), title = root.querySelector(".ti");
    // no position is shown unless the background gave both numbers
    const position = (b) => {
      const ok = b && Number.isInteger(b.pos) && Number.isInteger(b.total) && b.pos >= 1 && b.total >= b.pos;
      title.textContent = ok ? `Open JobHunt · ${T("batchPos", b.pos, b.total)}` : "Open JobHunt";
    };
    // the way out when there is no next form: back to the app's list (only an address on this computer)
    const backLink = (b) => (b && LOCAL.test(String(b.back || "")) ? `<a class="s" href="${esc(b.back)}" target="_self">${esc(T("backToList"))}</a>` : "");
    const skipLink = (b) => (b ? (b.next ? `<a class="s" data-next>${esc(T("skipToNext"))}</a>` : backLink(b)) : "");
    const wireNext = () => {
      const n = foot.querySelector("[data-next]");
      if (!n) return;
      n.onclick = async () => {
        const r = await send({ type: "batch-next", key: pack.key });
        if (r && r.ok) return;
        // nothing to go to any more (the others were submitted or closed meanwhile): turn into the way back
        const nb = await batchInfo();
        // (one click does it: it goes to the list at once, and the link stays for the case that the trip is blocked)
        if (nb && !nb.next) {
          const back = LOCAL.test(String(nb.back || "")) ? nb.back : null;
          n.outerHTML = backLink(nb); position(nb);
          if (back) { if (isTop) location.assign(back); else window.open(back, "_blank", "noopener"); }
        }
      };
    };
    root.querySelector(".h button").onclick = () => card.classList.toggle("min");
    const TAG = { answered: T("tagAnswered"), need: T("tagNeed"), failed: T("tagFailed"), resume: T("tagResume"), cover: T("tagCover"), coverFree: T("tagCoverFree"), voluntary: T("tagVoluntary"), voluntaryReq: T("tagVoluntaryReq"), consent: T("tagConsent") };
    let st = null;     // what the result looked like, so a CAPTCHA that shows up later can be added to it
    const where = (x) => {
      const el = x.box || x.el;
      if (!el) return;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      const f = x.box && x.box.querySelector("input, textarea, select, button");
      if (f) setTimeout(() => f.focus({ preventScroll: true }), 400);
    };
    const row = (x) => `<li data-i="${x.i}"${x.rank === 0 || x.wide ? ' class="w"' : ""}><span class="d ${x.c}">${x.c === "r" ? "!" : x.kind === "prefilled" ? "?" : x.c === "y" || x.c === "a" ? "✓" : ""}</span><span class="l"${x.kind === "captcha" ? "" : ' lang="en"'} title="${esc(x.label)}">${esc(x.label)}</span>${x.ai ? `<span class="ai">${esc(T(x.aiText ? "tagAiText" : "tagAi"))}</span>` : ""}<span class="t" title="${esc(I.plain(x.tag))}">${I.rich(x.kind === "check" ? I.en(cut(x.tag)) : x.tag, esc)}</span></li>`;
    function draw() {
      const rows = [];
      const add = (list) => list.map((x) => { const r = { ...x, i: rows.length }; rows.push(r); return r; });
      const mineTag = (x) => { const v = J.shownMine(x.box || (x.f && (x.f.box || x.f.el)), T("tickedWord"), T("unTickedWord")) || (x.f && x.f.el && x.f.el.value) || ""; return v ? T("tagMineIs", v === T("tickedWord") || v === T("unTickedWord") ? cut(v) : I.en(cut(v))) : T("tagMine"); };
      // "On the form: X · Your profile: Y" (only the form's value when the profile has no answer for this question)
      const prefTag = (x) => { const v = J.shown(x.box || (x.f && (x.f.box || x.f.el))) || ""; const p = x.q && x.q.value != null ? String(x.q.value) : "";
        return !v ? T("tagPrefilled") : p ? T("preRow", I.en(cut(v, 60)), I.en(cut(p, 60))) : T("preForm", I.en(cut(v, 60))); };
      const items = st.items.map((x) => ({ c: x.kind === "mine" ? "m" : J.colourOf(x.kind), kind: x.kind, label: x.q.label || "", wide: x.q.hint === "legal" || x.q.hint === "f1_work" || /sponsor|authori[sz]|\bvisa\b|work in the|legally/i.test(x.q.label || ""), box: x.box, ai: x.kind !== "mine" && x.q.check === "ai", aiText: x.q.check === "ai" && isText(x), rank: x.q.check === "legal" ? 0 : x.q.check === "ai" ? 1 : 2, tag: x.kind === "mine" ? mineTag(x) : x.kind === "prefilled" ? prefTag(x) : x.kind === "check" ? x.value || "" : x.kind === "consent" && J.isSignature(x.q.label || "") ? T("tagSign")
        // (the web page's own words for a question it could not tell is about the person; the pack names it with hint: "someone_else")
        : x.kind === "need" && x.q.hint === "someone_else" ? T("tagSomeoneElse") : x.kind === "need" && x.q.hint === "legal" ? T("tagLegal") : x.kind === "need" && x.q.hint === "status_missing" ? T("tagStatusMissing") : (x.kind === "need" || x.kind === "failed") && x.q.hint === "f1_work" ? T("tagF1Work") : TAG[x.kind] }));
      const order = ["resume", "cover", "need", "failed", "voluntaryReq"];
      const red = add(items.filter((x) => x.c === "r").sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)));
      if (st.captcha) red.push(...add([{ c: "r", kind: "captcha", label: T("captchaLabel"), tag: T("captchaTag"), el: st.captcha.el }]));
      const yellow = add(items.filter((x) => x.c === "y" && x.kind !== "prefilled").sort((a, b) => a.rank - b.rank));
      const pre = add(items.filter((x) => x.kind === "prefilled"));      // (already on the form, not chosen by the extension: a group of their own)
      const grey = add(items.filter((x) => x.c === "g"));
      const done = add(items.filter((x) => x.c === "a"));      // red ones the person has filled in since
      const mine = add(items.filter((x) => x.c === "m"));
      const b = st.batch;
      position(b);
      body.innerHTML = `<p class="m"><b>${esc(T("filledN", st.n))}</b>${st.resume ? esc(T("resumeUploaded")) : ""}${st.cover ? esc(T("coverUploaded")) : ""}${esc(T("sentenceEnd"))}</p>`
        + (red.length ? `<p class="gh">${esc(T("leftN", red.length))}</p><ul>${red.map(row).join("")}</ul>${st.captcha ? `<p class="f">${esc(T("captchaNote"))}</p>` : ""}` : "")
        + (yellow.length ? `<p class="gh">${esc(T("checkN", yellow.length))}</p><ul>${yellow.map(row).join("")}</ul>${yellow.some((x) => !x.ai) ? `<p class="f">${
          profileUrl ? `<a class="p" href="${esc(profileUrl)}" target="_blank" rel="noopener">${esc(T("fixProfile"))}</a>` : esc(T("fixProfile"))}</p>` : ""}` : "")
        + (pre.length ? `<p class="gh">${esc(T("preN", pre.length))}</p><ul>${pre.map(row).join("")}</ul>` : "")
        + (grey.length ? `<p class="gh">${esc(T("yoursN", grey.length))}</p><ul>${grey.map(row).join("")}</ul>` : "")
        + (done.length ? `<p class="gh">${esc(T("answeredN", done.length))}</p><ul>${done.map(row).join("")}</ul>` : "")
        + (mine.length ? `<p class="gh">${esc(T("mineN", mine.length))}</p><ul>${mine.map(row).join("")}</ul>` : "");
      foot.innerHTML = `<p class="f">${esc(T("checkThenSubmit"))}</p>${skipLink(b)}`;
      body.querySelectorAll("li").forEach((li) => li.onclick = () => where(rows[Number(li.dataset.i)]));
      wireNext();
    }
    // The panel is in one state: "filling" | "paused" | "stopped" | "done" | "sent". Every redraw looks at it first: while paused the Retry
    // button and its sentence stay, whatever else wants to draw (a box the person changed, a CAPTCHA); nothing draws once stopped.
    let mode = "filling";
    let frozen = false;      // after "revoke" the panel shows one sentence and nothing else is drawn
    return {
      // a sentence; in a batch also where this form is and the way to the next one (batch: what batch-info says)
      say(t, batch) { if (frozen) return; mode = "filling"; position(batch); body.innerHTML = `<p class="m">${esc(t)}</p>`; foot.innerHTML = skipLink(batch); wireNext(); },
      profile(u) { profileUrl = u; },
      // a sentence and a Retry button (the app could not be asked: nothing is filled until the user tries again)
      retry(t, label, fn) { if (frozen) return; mode = "paused"; position(null); card.classList.remove("min"); body.innerHTML = `<p class="m">${esc(t)}</p><button class="n" data-retry>${esc(label)}</button>`; foot.innerHTML = ""; body.querySelector("[data-retry]").onclick = () => fn(); },
      freeze(t, more) { frozen = true; mode = "stopped"; position(null); card.classList.remove("min"); body.innerHTML = `<p class="m">${esc(t)}</p>${more ? `<p class="m">${esc(more)}</p>` : ""}`; foot.innerHTML = ""; },
      async result(n, resume, items, cover) { st = { n, resume, cover: !!cover, items, captcha: null, batch: await batchInfo() }; if (!frozen) { mode = "done"; draw(); } },
      captcha(c) { if (!st || frozen) { return; } st.captcha = c; if (mode === "done") draw(); },
      // the count changed (a box the person took over after the fill)
      update(n) { if (!st || frozen || mode !== "done") return; st.n = n; draw(); },
      done(ok, next, batch) {
        if (frozen) return;
        // sent: the panel keeps saying so (and its "next" button); a box changing on the page after that redraws nothing
        mode = "sent";
        card.classList.remove("min");
        if (batch) position(batch);
        let html, tail = "";
        if (!ok) html = `<p class="m">${esc(T("notRecorded"))}</p>`;
        else if (batch) {
          html = `<p class="m ok">${esc(T("recorded"))}</p>`;
          if (batch.next) tail = `<button class="n" data-next>${esc(T("nextNamed", batch.next.company || ""))}</button>`;
          else {
            html += `<p class="m">${esc(T("batchEnd"))}${batch.left ? " " + esc(T("batchLeft", batch.left)) : ""}${batch.queued > 0 ? " " + esc(T("batchQueued", batch.queued)) : ""}</p>`;
            tail = LOCAL.test(String(batch.back || "")) ? `<a class="n" href="${esc(batch.back)}" target="_self">${esc(T("backToList"))}</a>` : "";
          }
        } else {
          html = `<p class="m ok">${esc(T("recorded"))}</p>`;
          tail = LOCAL.test(String(next || "")) ? `<a class="n" href="${esc(next)}" target="${window.top === window ? "_self" : "_blank"}">${esc(T("nextOne"))}</a>` : "";
        }
        body.innerHTML = html;
        foot.innerHTML = tail;
        wireNext();
      },
    };
  }
})();
