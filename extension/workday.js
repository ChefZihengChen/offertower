// Experimental, off unless the user turns it on (options page, stored as workdayBeta): on a Workday application
// (*.myworkdayjobs.com), fill the basic fields from the pack the Open JobHunt app handed over. Workday's form comes in
// steps; the user signs in and clicks Next and Submit, and each step is filled when it appears:
//   My Information   name, email, phone number, address line, city, postal code
//   My Experience    the resume file, school, degree
//   Questions        "authorized to work" and "need sponsorship", only with the user's own Yes or No from their
//                    profile (pack.profile.authorized / .sponsor); anything else is left to the user and marked
// It never clicks Next, Submit or an agreement, and never answers voluntary self-identification questions.
(async () => {
  if (globalThis.__jhWorkday) return;
  globalThis.__jhWorkday = true;
  const J = globalThis.__jh;
  const T = (k, ...subs) => { try { return chrome.i18n.getMessage(k, subs.map(String)) || k; } catch (e) { return k; } };
  const send = (m) => new Promise((res) => { try { chrome.runtime.sendMessage(m, (r) => res(chrome.runtime.lastError ? null : r)); } catch (e) { res(null); } });
  const on = await new Promise((res) => { try { chrome.storage.local.get("workdayBeta", (v) => res(!!(v && v.workdayBeta))); } catch (e) { res(false); } });
  if (!on) return;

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
  let pack = null;
  for (let i = 0; i < 10 && !pack; i++) { pack = await send({ type: "get", key }); if (!pack) await J.sleep(600); }
  if (!pack || !pack.profile) return;
  const P = pack.profile;

  const A = (id) => document.querySelector(`[data-automation-id="${id}"]`);
  const boxOf = (el) => (el ? el.closest('[data-automation-id^="formField"], [data-automation-id="formField"], fieldset') || el.parentElement : null);
  const panel = makePanel();
  let filled = 0;
  const todo = new Map();      // label -> kind, for the panel

  async function text(id, v) {
    const el = A(id);
    if (!el || !v || el.value) return;            // never overwrite what is there
    if (await J.setText(el, v)) filled++;
    else todo.set(labelOf(el), "failed");
  }
  /** Workday's dropdown: a button that opens a list of [role=option]. */
  async function dropdown(btn, want, kind) {
    if (!btn || !want) return false;
    J.press(btn);
    let hit = null;
    // degree, school and major (kind): the strict matcher, one option fits or nothing is chosen; other lists: Yes/No wording
    const pick = (opts) => (kind ? J.bestKind(kind, opts, want, (o) => o.innerText) : J.best(opts, want, (o) => o.innerText));
    await J.waitFor(() => (hit = pick([...document.querySelectorAll('[role="option"]')].filter(J.visible))), 3000);
    if (!hit) { J.press(btn); return false; }
    J.press(hit);
    await J.sleep(150);
    return true;
  }
  function labelOf(el) {
    const box = boxOf(el);
    const l = box && box.querySelector("label, legend");
    return ((l && l.innerText) || el.getAttribute("aria-label") || el.name || "").replace(/\s+/g, " ").replace(/[*✱]/g, "").trim().slice(0, 80);
  }
  function mark(el, kind) {
    const box = boxOf(el);
    if (!box || box.hasAttribute("data-jh")) return;
    box.setAttribute("data-jh", kind);
    box.style.setProperty("outline", kind === "voluntary" ? "2px dashed #94a3b8" : "2px solid #e11d48", "important");
    box.style.setProperty("outline-offset", "6px", "important");
    todo.set(labelOf(el), kind);
  }

  async function myInformation() {
    await text("legalNameSection_firstName", P.first);
    await text("legalNameSection_lastName", P.last);
    await text("email", P.email);
    await text("phone-number", P.phone);
    await text("addressSection_addressLine1", P.address1);
    await text("addressSection_city", P.city);
    await text("addressSection_postalCode", P.postal);
  }
  async function myExperience() {
    const file = A("file-upload-input-ref");
    if (file && pack.pdf && !(file.files && file.files.length)) {
      try { if (J.attachFile(file, pack.pdf, pack.file_name || "Resume.pdf")) filled++; } catch (e) { todo.set(T("tagResume"), "failed"); }
    } else if (file && !pack.pdf) mark(file, "need");
    // school and major are a text box or a list, depending on the company; a list is matched strictly, and when no single
    // option fits the field stays empty and is marked for the user
    const school = A("school");
    if (school && school.matches("button")) await pickList(school, P.school, "school");
    else await text("school", P.school);
    await pickList(A("degree"), P.degree, "degree");
    await pickList(A("fieldOfStudy") || A("major"), P.major, "major");   // P.major: only when the pack carries one
  }
  async function pickList(btn, want, kind) {
    if (!btn || !want || btn.getAttribute("data-jh-done")) return;
    if (await dropdown(btn, want, kind)) { filled++; btn.setAttribute("data-jh-done", "1"); } else mark(btn, "failed");
  }
  const AUTH = /legally authori[sz]ed to work|authori[sz]ed to work in the (?:u\.?s|united states)|eligible to work in the (?:u\.?s|united states)/i;
  const SPONSOR = /sponsorship|sponsor (?:a|an|your|for)|visa status \(e\.g\. h-?1b\)/i;
  const VOLUNTARY = /gender|race|ethnicity|veteran|disabilit|hispanic|latino/i;
  async function questions() {
    for (const box of document.querySelectorAll('[data-automation-id="formField"], fieldset')) {
      if (box.hasAttribute("data-jh") || box.querySelector("[data-jh-done]")) continue;
      const label = ((box.querySelector("label, legend") || {}).innerText || "").replace(/\s+/g, " ");
      const ctl = box.querySelector('button[aria-haspopup="listbox"], input[type="radio"], input:not([type="hidden"]), textarea');
      if (!ctl) continue;
      if (VOLUNTARY.test(label)) { mark(ctl, "voluntary"); continue; }
      // only the user's own Yes or No: no answer in the profile means the question is theirs
      const want = SPONSOR.test(label) ? P.sponsor : AUTH.test(label) ? P.authorized : null;
      if (want === null) continue;                        // not one of ours (the other steps' fields, or other questions)
      if (want !== "Yes" && want !== "No") { mark(ctl, "need"); continue; }
      let ok = false;
      const radios = [...box.querySelectorAll('input[type="radio"]')];
      if (radios.length) ok = J.choose(radios, want);
      else if (ctl.matches('button[aria-haspopup="listbox"]')) ok = await dropdown(ctl, want);
      if (ok) { filled++; ctl.setAttribute("data-jh-done", "1"); } else mark(ctl, "failed");
    }
  }

  // each step is filled when it appears; the user moves between them
  const done = new Set();
  async function step() {
    const steps = [["legalNameSection_firstName", myInformation], ["file-upload-input-ref", myExperience], ["school", myExperience]];
    for (const [id, fn] of steps) if (A(id) && !done.has(fn)) { done.add(fn); await fn(); }
    await questions();
    panel.show(filled, todo);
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
      .x{font-size:12px;color:#b45309}ul{margin:6px 0;padding-left:16px}.f{font-size:12px;color:#475569}</style>
      <div class="c"><div class="h">Open JobHunt <span class="x">${esc(T("wdBeta"))}</span></div><div class="b"></div></div>`;
    document.documentElement.appendChild(host);
    const body = root.querySelector(".b");
    return {
      show(n, items) {
        const tag = { need: T("tagNeed"), failed: T("tagFailed"), voluntary: T("tagVoluntary") };
        body.innerHTML = `<p>${esc(T("filledN", n))}${esc(T("sentenceEnd"))}</p>`
          + (items.size ? `<ul>${[...items].map(([l, k]) => `<li>${esc(l)}: ${esc(tag[k] || k)}</li>`).join("")}</ul>` : "")
          + `<p class="f">${esc(T("wdSteps"))}</p>`;
      },
    };
  }
})();
