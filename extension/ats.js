// On a Greenhouse, Ashby or Lever application page: if the Open JobHunt app handed over a pack for this job, fill the form,
// mark what the user must answer or decide himself, and record the application once the system's success page shows.
// It never clicks Submit, never ticks an agreement, never answers voluntary self-identification questions.
(async () => {
  if (globalThis.__jhRan) return;
  globalThis.__jhRan = true;
  const J = globalThis.__jh;
  const VERSION = chrome.runtime.getManifest().version;
  const SUCCESS = /successfully submitted|application (?:has been |was )?(?:received|submitted)|thanks? (?:you )?for (?:applying|your application)|we(?:'ve| have) received your application|application submitted/i;
  // the "next one" link goes back to the Open JobHunt app on this computer, never anywhere else (nor javascript:)
  const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}\//;
  // Words shown to the user: extension/_locales/<language>/messages.json, in the browser's own language (English when
  // it is neither English nor Chinese). T("filledN", 3) -> "Filled 3 fields" / "已填好 3 项".
  const T = (k, ...subs) => { try { return chrome.i18n.getMessage(k, subs.map(String)) || k; } catch (e) { return k; } };
  const send = (m) => new Promise((res) => { try { chrome.runtime.sendMessage(m, (r) => res(chrome.runtime.lastError ? null : r)); } catch (e) { res(null); } });

  const BOX = ".ashby-application-form-field-entry, [class*='fieldEntry'], .application-question, .field-wrapper, fieldset, li";
  const container = (el) => (el ? el.closest(BOX) || el.parentElement : null);
  function boxByLabel(label) {
    const w = J.norm(label);
    if (!w) return null;
    const labs = [...document.querySelectorAll("label, legend, .application-label, [class*='label']")];
    const l = labs.find((x) => J.norm(x.innerText) === w) || labs.find((x) => J.norm(x.innerText).startsWith(w));
    if (!l) return null;
    const el = l.htmlFor && document.getElementById(l.htmlFor);
    return { el: null, box: container(el || l) };
  }
  const byName = (n) => document.querySelector(`[name="${CSS.escape(n)}"]`);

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
      find(q) {
        const el = document.getElementById(q.id) || byName(q.id) || document.querySelector(`input[name$="_${CSS.escape(q.id)}"]`);
        return el ? { el, box: container(el) } : boxByLabel(q.label);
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

  const host = location.hostname;
  const ats = /greenhouse\.io$/.test(host) ? "greenhouse" : /ashbyhq\.com$/.test(host) ? "ashby" : /lever\.co$/.test(host) ? "lever" : null;
  if (!ats) return;
  const A = ATS[ats];
  const key = (A.key(new URL(location.href)) || "").toLowerCase();

  // the pack can arrive a moment after the tab opens
  let pack = null;
  if (key) for (let i = 0; i < 10 && !pack; i++) { pack = await send({ type: "get", key }); if (!pack) await J.sleep(600); }
  const urlSays = () => /\/(confirmation|thanks)(\/|$)/.test(location.pathname);
  if (!pack) {
    // a confirmation page that dropped the job from its address: the job last filled may be recorded as applied, and
    // nothing more. Any page of these systems can show "thank you for applying" (another employer's posting can), so
    // the background gives back only the key and the next link, never the answers or the resume, only for the same
    // board, and this page is never filled with it (security review: a pack must not reach another employer's form).
    if (!(urlSays() && SUCCESS.test(document.body ? document.body.innerText : ""))) return;
    const last = await send({ type: "last" });
    const u = new URL(location.href), p0 = u.pathname.split("/").filter(Boolean)[0] || "";
    const board = (ats === "greenhouse" && p0 === "embed" ? u.searchParams.get("for") || "" : p0).toLowerCase();
    if (!last || typeof last.key !== "string" || last.key.split(":")[1] !== board) return;
    const ui = banner(last);
    if (last.applied) { ui.done(true, last.next_url); return; }
    const r = await send({ type: "applied", key: last.key, how: "confirmation" });
    ui.done(!!(r && r.ok), (r && r.next) || last.next_url);
    return;
  }

  const ui = banner(pack);
  const succeeded = async (how) => {
    const r = await send({ type: "applied", key: pack.key, how });
    ui.done(!!(r && r.ok), (r && r.next) || pack.next_url);
  };
  if (pack.applied) { ui.done(true, pack.next_url); return; }
  if (urlSays() && SUCCESS.test(document.body.innerText)) { await succeeded("page"); return; }

  if (!(await J.waitFor(A.ready, 12000, 250))) { ui.say(T("noForm")); return; }
  const t0 = Date.now();
  ui.say(T("filling"));
  await J.sleep(600);

  const qs = pack.questions || [];
  const todo = [];
  const failed = [];
  let filled = 0;
  let resumeOk = false;

  // the resume first: Ashby and Lever read it and may fill fields themselves, which ours then correct
  const rq = qs.find((q) => q.kind === "resume");
  if (rq) {
    const f = A.find(rq);
    const input = f && (f.el && f.el.type === "file" ? f.el : f.box && f.box.querySelector('input[type="file"]'));
    if (input && pack.pdf) {
      try { resumeOk = J.attachFile(input, pack.pdf, pack.file_name || "Resume.pdf"); } catch (e) { resumeOk = false; }
      await J.sleep(2500);
    }
    if (!resumeOk) todo.push({ q: rq, f, kind: "resume" });
  }

  for (const q of qs) {
    if (q.kind === "resume" || q.kind === "skip") continue;
    const f = A.find(q);
    if (q.kind === "user" || q.kind === "consent") {
      const voluntary = q.section === "EEO" || q.section === "Demographic";
      todo.push({ q, f, kind: q.kind === "consent" ? "consent" : voluntary ? "voluntary" : "need" });
      continue;
    }
    if (!q.value) continue;
    let ok = false;
    try { ok = f ? await fillOne(q, f) : false; } catch (e) { ok = false; }
    if (ok) filled++;
    else { failed.push(q.id); todo.push({ q, f, kind: "failed" }); }
    await J.sleep(80);
  }
  if (ats === "greenhouse") await greenhouseCountry(qs);
  consentsOnPage(todo);

  for (const t of todo) mark(t);
  ui.result(filled, resumeOk, todo);
  send({ type: "filled", key: pack.key, data: { ats, filled, failed, left: todo.filter((t) => t.kind === "need" || t.kind === "failed" || t.kind === "resume").length, resume: resumeOk, ms: Date.now() - t0 } });

  // after the user's own Submit: watch for the success page or message
  const baseline = SUCCESS.test(document.body.innerText);
  let submitted = 0;
  document.addEventListener("click", (e) => {
    const b = e.target && e.target.closest && e.target.closest('button, input[type="submit"], [role="button"]');
    if (b && /submit|apply/i.test(b.innerText || b.value || "")) submitted = Date.now();
  }, true);
  let reported = false;
  const watch = setInterval(async () => {
    if (reported || !submitted || Date.now() - submitted > 120000) return;
    const text = document.body.innerText;
    const formGone = !A.ready();
    if (urlSays() || (SUCCESS.test(text) && (!baseline || formGone))) {
      reported = true;
      clearInterval(watch);
      await succeeded(urlSays() ? "page" : "message");
    }
  }, 1000);

  // ---------------------------------------------------------------------------------------------------------------
  async function fillOne(q, f) {
    const { el, box } = f;
    if (el) {
      if (el.type === "file") return false;
      if (el.getAttribute("role") === "combobox") return q.type === "location" ? J.pickLocation(el, q.value) : J.pickCombo(el, q.value);
      if (el.tagName === "SELECT") return J.setSelect(el, q.value);
      if (el.type === "radio" || el.type === "checkbox" || el.type === "hidden") return box ? J.fillBox(box, q) : false;
      if (q.type === "location") return (await J.pickLocation(el, q.value)) || J.setText(el, q.value);
      return J.setText(el, q.value);
    }
    if (!box) return false;
    if (q.type === "location") {
      const inp = box.querySelector('input:not([type="hidden"])');
      return inp ? (await J.pickLocation(inp, q.value)) || J.setText(inp, q.value) : false;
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

  function mark(t) {
    const b = t.f && (t.f.box || container(t.f.el));
    if (!b) return;
    t.box = b;
    const soft = t.kind === "voluntary" || t.kind === "consent";
    b.setAttribute("data-jh", t.kind);
    b.style.setProperty("outline", soft ? "2px dashed #94a3b8" : "2px solid #e11d48", "important");
    b.style.setProperty("outline-offset", "6px", "important");
    b.style.setProperty("border-radius", "6px");
  }

  function banner(p) {
    const hostEl = document.createElement("div");
    hostEl.style.cssText = "all:initial;position:fixed;top:16px;right:16px;z-index:2147483647;";
    const root = hostEl.attachShadow({ mode: "open" });
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    root.innerHTML = `<style>
      .c{font:14px/1.45 -apple-system,BlinkMacSystemFont,"PingFang SC","Segoe UI",sans-serif;color:#0f172a;background:#fff;width:320px;
         border:1px solid #cbd5e1;border-radius:12px;box-shadow:0 8px 30px rgba(15,23,42,.18);overflow:hidden}
      .h{display:flex;align-items:center;gap:8px;padding:10px 12px;background:#1d4ed8;color:#fff;font-weight:600}
      .h span{flex:1} .h button{all:unset;cursor:pointer;padding:0 4px;font-size:16px;color:#fff}
      .b{padding:10px 12px;max-height:60vh;overflow:auto} .m{margin:0 0 6px}
      ul{list-style:none;margin:6px 0;padding:0} li{display:flex;gap:6px;align-items:baseline;padding:5px 0;border-top:1px solid #f1f5f9;cursor:pointer}
      li:hover .l{text-decoration:underline} .d{width:8px;height:8px;border-radius:50%;flex:none;transform:translateY(-1px)}
      .r{background:#e11d48}.g{background:#94a3b8} .l{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .t{font-size:12px;color:#64748b;flex:none} .f{font-size:12px;color:#475569;margin-top:6px}
      .ok{color:#047857;font-weight:600} a.n{display:inline-block;margin-top:8px;background:#1d4ed8;color:#fff;text-decoration:none;padding:7px 14px;border-radius:8px}
      .min .b{display:none}
    </style><div class="c"><div class="h"><span>Open JobHunt</span><button title="${esc(T("collapse"))}">–</button></div><div class="b"><p class="m">${esc(T("preparing"))}</p></div></div>`;
    document.documentElement.appendChild(hostEl);
    // pages that render the whole document (Greenhouse) can drop nodes they did not make: put it back
    setInterval(() => { if (!hostEl.isConnected) (document.body || document.documentElement).appendChild(hostEl); }, 800);
    const card = root.querySelector(".c"), body = root.querySelector(".b");
    root.querySelector(".h button").onclick = () => card.classList.toggle("min");
    const TAG = { need: ["r", T("tagNeed")], failed: ["r", T("tagFailed")], resume: ["r", T("tagResume")], voluntary: ["g", T("tagVoluntary")], voluntaryReq: ["g", T("tagVoluntaryReq")], consent: ["g", T("tagConsent")] };
    return {
      say(t) { body.innerHTML = `<p class="m">${esc(t)}</p>`; },
      result(n, resume, items) {
        items.forEach((x) => { if (x.kind === "voluntary" && x.q.required) x.kind = "voluntaryReq"; });
        const order = ["resume", "need", "failed", "voluntaryReq", "consent", "voluntary"];
        items.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
        const red = items.filter((x) => TAG[x.kind][0] === "r").length;
        body.innerHTML = `<p class="m"><b>${esc(T("filledN", n))}</b>${resume ? esc(T("resumeUploaded")) : ""}${esc(T("sentenceEnd"))}</p>`
          + (items.length ? `<p class="m">${red ? esc(T("leftN", red)) : esc(T("leftYours"))}</p><ul>${items.map((x, i) =>
            `<li data-i="${i}"><span class="d ${TAG[x.kind][0]}"></span><span class="l">${esc(x.q.label)}</span><span class="t">${esc(TAG[x.kind][1])}</span></li>`).join("")}</ul>` : "")
          + `<p class="f">${esc(T("checkThenSubmit"))}</p>`;
        body.querySelectorAll("li").forEach((li) => li.onclick = () => {
          const x = items[Number(li.dataset.i)];
          if (x.box) { x.box.scrollIntoView({ behavior: "smooth", block: "center" }); const f = x.box.querySelector("input, textarea, select, button"); if (f) setTimeout(() => f.focus({ preventScroll: true }), 400); }
        });
      },
      done(ok, next) {
        card.classList.remove("min");
        body.innerHTML = ok
          ? `<p class="m ok">${esc(T("recorded"))}</p>${LOCAL.test(String(next || "")) ? `<a class="n" href="${esc(next)}" target="${window.top === window ? "_self" : "_blank"}">${esc(T("nextOne"))}</a>` : ""}`
          : `<p class="m">${esc(T("notRecorded"))}</p>`;
      },
    };
  }
})();
