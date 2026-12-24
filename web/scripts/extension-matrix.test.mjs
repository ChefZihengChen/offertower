// The matrix: four systems (Greenhouse, Ashby, Lever, Workday) x four moments (before the extension has reached the box, while it
// is still filling, while it is paused, after it has finished) x the kinds of box (text, dropdown, combobox, radio, checkbox, Yes / No buttons). In each cell the
// person changes ONE box with a real key press or click, and the test checks: what they chose is still in the form, the panel names
// the box under "changed by you" with the value the form holds now (and no longer calls it ours), the count of filled fields is one
// lower than an untouched run, and while paused the Retry button is still there. Made-up forms, headless Chromium, no network.
// (Workday has no combobox, checkbox or Yes / No buttons of its own: its dropdown is a button that opens a list outside the box.)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const ROOT = path.join(import.meta.dirname, "..", "..");
import { i18nStub, DICT } from "./fixtures/i18n-stub.mjs";
const SCRIPTS = ["i18n.js", "fill.js", "ats.js"].map((f) => fs.readFileSync(path.join(ROOT, "extension", f), "utf8"));
const MSG = JSON.parse(fs.readFileSync(path.join(ROOT, "extension", "_locales", "en", "messages.json"), "utf8"));

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { /* not installed */ }
let browser = null;
if (chromium) { try { browser = await chromium.launch({ headless: true, args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "--use-mock-keychain", "--password-store=basic"] }); } catch { browser = null; } }
const skip = browser ? false : "Playwright with Chromium is not installed";
test.after(() => browser?.close());

// ---- the three form systems that share ats.js -------------------------------------------------------------------------------
const SYSTEMS = {
  greenhouse: { url: "https://job-boards.greenhouse.io/acme/jobs/123", form: 'id="application_form"', box: (id, inner) => `<div class="field-wrapper">${inner}</div>` },
  ashby: { url: "https://jobs.ashbyhq.com/acme/123", form: "", box: (id, inner) => `<div class="ashby-application-form-field-entry" data-field-path="${id}">${inner}</div>` },
  lever: { url: "https://jobs.lever.co/acme/abc", form: 'id="application-form"', box: (id, inner) => `<li class="application-question">${inner}</li>` },
};
const CONTROLS = {
  txt: { label: "Preferred name", html: '<label for="txt">Preferred name</label><input id="txt" name="txt" type="text">', q: { value: "Sam" }, mine: "Zed" },
  sel: { label: "Pick one", html: '<label for="sel">Pick one</label><select id="sel" name="sel"><option value="">--</option><option>Alpha</option><option>Beta</option><option>Gamma</option></select>', q: { value: "Alpha", type: "select", check: "legal" }, mine: "Gamma" },
  cmb: { label: "Combo", html: '<label for="cmb">Combo</label><div class="select__control"><input id="cmb" name="cmb" role="combobox" aria-autocomplete="list"><div class="select__single-value"></div></div>', q: { value: "Alpha", type: "select", check: "legal" }, mine: "Beta" },
  rad: { label: "Radio", html: '<span class="label">Radio</span><label><input type="radio" name="rad" value="y"> Yes</label><label><input type="radio" name="rad" value="n"> No</label>', q: { value: "Yes", type: "select", check: "legal" }, mine: "No" },
  chk: { label: "Colors", html: '<span class="label">Colors</span><label><input type="checkbox" name="chk" value="1"> Red</label><label><input type="checkbox" name="chk" value="2"> Blue</label>', q: { value: "Red", type: "multi", check: "voluntary" }, mine: "Blue" },
  btn: { label: "Remote work", html: '<label for="btn">Remote work</label><div class="ashby-application-form-input-yesno"><button type="button" data-option="yes" aria-pressed="false">Yes</button><button type="button" data-option="no" aria-pressed="false">No</button><input type="checkbox" id="btn" name="btn" tabindex="-1" style="position:absolute;opacity:0;width:0;height:0"></div>', q: { value: "Yes", type: "select", check: "legal" }, mine: "No", only: ["ashby"] },
};
const FILLERS = Array.from({ length: 12 }, (_, i) => `f${i}`);
const PAGE_SCRIPT = `
  const PORTAL = document.createElement("div"); document.body.appendChild(PORTAL);
  const cmb = document.getElementById("cmb");
  if (cmb) {
    cmb.addEventListener("input", () => {
      PORTAL.innerHTML = "";
      if (!cmb.value) return;
      for (const o of ["Alpha", "Beta", "Gamma"].filter((x) => x.toLowerCase().startsWith(cmb.value.toLowerCase().slice(0, 2)))) {
        const d = document.createElement("div"); d.setAttribute("role", "option"); d.textContent = o; d.style.cssText = "padding:4px;border:1px solid #ccc";
        d.addEventListener("click", () => { cmb.parentElement.querySelector(".select__single-value").textContent = o; cmb.value = ""; PORTAL.innerHTML = ""; });
        PORTAL.appendChild(d);
      }
    });
  }
  for (const b of document.querySelectorAll("[data-option]")) b.addEventListener("click", () => { for (const o of b.parentElement.querySelectorAll("[data-option]")) o.setAttribute("aria-pressed", String(o === b)); });
`;
function formHtml(sys, ids) {
  const S = SYSTEMS[sys];
  const boxes = ids.filter((id) => !CONTROLS[id]?.only || CONTROLS[id].only.includes(sys)).map((id) => S.box(id, CONTROLS[id].html)).join("\n");
  const fill = FILLERS.map((id) => S.box(id, `<label for="${id}">Filler ${id}</label><input id="${id}" name="${id}" type="text">`)).join("\n");
  const wrap = sys === "lever" ? `<ul>${boxes}${fill}</ul>` : `${boxes}${fill}`;
  return `<!doctype html><html><body><form ${S.form}>${wrap}</form><script>${PAGE_SCRIPT}</script></body></html>`;
}
const IDS = ["txt", "sel", "cmb", "rad", "chk", "btn"];
const usable = (sys, id) => !CONTROLS[id].only || CONTROLS[id].only.includes(sys);
const packFor = (sys) => ({
  key: sys === "greenhouse" ? "greenhouse:acme:123" : sys === "ashby" ? "ashby:acme:123" : "lever:acme:abc", card_id: 1, token: "t", company: "Acme", apply_url: SYSTEMS[sys].url,
  questions: [...IDS.filter((id) => usable(sys, id)).map((id) => ({ id, label: CONTROLS[id].label, kind: "profile", required: false, ...CONTROLS[id].q })),
    ...FILLERS.map((id) => ({ id, label: `Filler ${id}`, kind: "profile", value: `v-${id}`, required: false }))],
});

// block: the first "get" is answered "could not confirm" (the panel has Retry); late: the pack arrives 2.5 s after the page was made;
// lateScript: the extension's scripts are put in only when the test says so (after the person has already answered)
async function open(sys, { pause = false, hold = false, block = false, late = false, lateScript = false, html = null, pack = null } = {}) {
  const url = SYSTEMS[sys].url;
  const page = await browser.newPage();
  await page.route("**/*", (r) => (r.request().url() === url ? r.fulfill({ contentType: "text/html", body: html ?? formHtml(sys, IDS) }) : r.abort()));
  await page.addInitScript(([pack, messages, pause, hold, block, late]) => {
    window.__sent = [];
    window.__paused = pause;
    const born = Date.now();
    const i18n = { getMessage: (k, subs = []) => (messages[k] ? messages[k].message.replace(/\$(\d)/g, (_, i) => subs[i - 1] ?? "") : "") };
    const runtime = { lastError: null, getManifest: () => ({ version: "test" }), onMessage: { addListener() {} },
      sendMessage(m, cb) {
        window.__sent.push(m);
        if (m.type === "recheck" && window.__paused) { window.__paused = false; return cb({ blocked: "unconfirmed" }); }   // the first question after the start: no answer
        // "hold": the app answers the permission question late (2.5 s after the page was made), so the person has time to
        // answer a box before the extension has written anything at all (the pack itself is there at once)
        if (hold && m.type === "recheck") { setTimeout(() => cb({ ok: true }), Math.max(0, born + 2500 - Date.now())); return; }
        if (m.type === "get" && block && !window.__blocked) { window.__blocked = true; return cb({ blocked: "unconfirmed" }); }
        if (m.type === "get" && late) { setTimeout(() => cb(structuredClone(pack)), Math.max(0, born + 2500 - Date.now())); return; }
        cb(m.type === "get" ? structuredClone(pack) : m.type === "last" ? null : { ok: true });
      } };
    Object.defineProperty(window, "chrome", { value: { runtime, i18n }, configurable: true });
  }, [pack ?? packFor(sys), MSG, pause, hold, block, late]);
  await page.addInitScript(i18nStub, { dict: DICT, lang: "en" });
  await page.goto(url);
  if (!lateScript) await inject(page);
  return page;
}
const inject = async (page) => { for (const s of SCRIPTS) await page.addScriptTag({ content: s }); };
const filledMsg = (page) => page.waitForFunction(() => window.__sent.some((m) => m.type === "filled"), null, { timeout: 40000 });
const shadow = (page) => page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot)?.shadowRoot.textContent.replace(/\s+/g, " ") ?? "");
// the panel as groups: [{ head, rows: [{ text, dot }] }] (a group is a heading and the list under it)
const groups = (page) => page.evaluate(() => { const sh = [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot; const out = []; let cur = null;
  for (const el of sh.querySelectorAll("p.gh, li")) { if (el.tagName === "P") { cur = { head: el.textContent.replace(/\s+/g, " ").trim(), rows: [] }; out.push(cur); } else if (cur) cur.rows.push({ text: el.textContent.replace(/\s+/g, " ").trim(), dot: el.querySelector(".d")?.className ?? "", sign: el.querySelector(".d")?.textContent ?? "" }); }
  return out; });
const mark = (page, sel) => page.evaluate((sel) => { const b = document.querySelector(sel); const x = b && (b.closest("[data-jh]") || b); return x ? { kind: x.getAttribute("data-jh"), label: x.getAttribute("data-jh-label") } : null; }, sel);
const rows = (page) => page.evaluate(() => [...[...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelectorAll("li")].map((li) => li.textContent.replace(/\s+/g, " ").trim()));
const countOf = async (page) => Number(/Fields filled: (\d+)/.exec(await shadow(page))[1]);
const hasRetry = (page) => page.evaluate(() => !![...document.querySelectorAll("div")].find((d) => d.shadowRoot)?.shadowRoot.querySelector("[data-retry]"));
const waitRetry = (page) => page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.querySelector("[data-retry]")), null, { timeout: 15000 });
const clickRetry = (page) => page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelector("[data-retry]").click());

/** The person changes one box: a real click or key press. */
async function edit(page, id) {
  if (id === "txt") { await page.click("#txt", { clickCount: 3 }); await page.keyboard.type("Zed"); }
  else if (id === "sel") { await page.focus("#sel"); await page.keyboard.type("G"); }
  else if (id === "cmb") { await page.click("#cmb"); await page.keyboard.type("Be"); await page.click('[role="option"]:has-text("Beta")'); }
  else if (id === "rad") await page.click('input[name="rad"][value="n"]');
  else if (id === "chk") await page.click('input[name="chk"][value="2"]');
  else if (id === "btn") await page.click('[data-option="no"]');
}
/** What the form holds for the box now. */
const holds = (page, id) => page.evaluate((id) => {
  if (id === "txt") return document.getElementById("txt").value;
  if (id === "sel") return document.getElementById("sel").selectedOptions[0].text;
  if (id === "cmb") return document.getElementById("cmb").parentElement.querySelector(".select__single-value").textContent;
  if (id === "rad") return document.querySelector('input[name="rad"]:checked')?.parentElement.textContent.trim() ?? "";
  if (id === "chk") return [...document.querySelectorAll('input[name="chk"]:checked')].map((c) => c.parentElement.textContent.trim()).join("; ");
  if (id === "btn") return document.querySelector('[data-option][aria-pressed="true"]')?.textContent ?? "";
  return "";
}, id);
const filledValue = { txt: "Sam", sel: "Alpha", cmb: "Alpha", rad: "Yes", chk: "Red", btn: "Yes" };

for (const sys of Object.keys(SYSTEMS)) {
  test(`matrix ${sys}: a baseline fill with nobody touching anything`, { skip }, async () => {
    const page = await open(sys);
    await filledMsg(page);
    await page.waitForFunction(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot)?.shadowRoot.querySelectorAll("li").length > 0, null, { timeout: 5000 });
    for (const id of IDS.filter((i) => usable(sys, i))) assert.ok((await holds(page, id)).includes(filledValue[id]), `${sys} ${id}: filled`);
    const n = await countOf(page);
    assert.ok(n >= 12, `${sys}: ${n} filled`);
    globalThis[`__base_${sys}`] = n;
    await page.close();
  });

  for (const id of IDS.filter((i) => usable(sys, i))) for (const phase of ["after", "while", "paused", "before", "retry", "late", "reloaded"].filter((p) => p !== "reloaded" || CONTROLS[id].q.check === "legal")) {
    test(`matrix ${sys} / ${id} / ${phase}: a change by the person is theirs, kept, listed with the current value, counted off; Retry stays while paused`, { skip, timeout: 120000 }, async () => {
      const base = globalThis[`__base_${sys}`] ?? (() => { throw new Error("run the baseline first"); })();
      const page = await open(sys, { pause: phase === "paused", hold: phase === "before", block: phase === "retry", late: phase === "late", lateScript: phase === "reloaded" });
      if (phase === "retry") {
        // the app could not be asked when the page opened: the panel has Retry; the person fills the box by hand, then presses Retry
        await waitRetry(page);
        await edit(page, id);
        await clickRetry(page);
      } else if (phase === "late") {
        // the pack comes late (the person opened the form first and came from the web page afterwards): they answered before it came
        await edit(page, id);
      } else if (phase === "reloaded") {
        // the extension's scripts are loaded after the person answered (it was just updated, or the pack is handed over again after the
        // permission was taken back and given again): a legal / chosen answer already in the form is theirs, not overwritten
        await edit(page, id);
        await inject(page);
      } else if (phase === "before") {
        // the person answers the box before the extension has reached it (nothing written yet): the extension must leave it alone
        assert.equal(await page.evaluate(() => window.__sent.some((m) => m.type === "filled")), false);
        await edit(page, id);
      } else if (phase === "after") {
        await filledMsg(page);
        await page.waitForFunction(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot)?.shadowRoot.querySelectorAll("li").length > 0, null, { timeout: 5000 });
        await edit(page, id);
      } else if (phase === "while") {
        // while the extension is still filling: the box has just been filled (and the fillers after it are still being typed)
        await page.waitForFunction(([id, v]) => {
          const g = { txt: () => document.getElementById("txt").value, sel: () => document.getElementById("sel").selectedOptions[0].text, cmb: () => document.getElementById("cmb").parentElement.querySelector(".select__single-value").textContent,
            rad: () => document.querySelector('input[name="rad"]:checked') ? "Yes" : "", chk: () => document.querySelector('input[name="chk"]:checked') ? "Red" : "", btn: () => document.querySelector('[data-option][aria-pressed="true"]')?.textContent ?? "" };
          return g[id]() === v;
        }, [id, filledValue[id]], { timeout: 20000, polling: 20 });
        await page.waitForTimeout(200);
        assert.equal(await page.evaluate(() => window.__sent.some((m) => m.type === "filled")), false, "still filling when the person changes it");
        await edit(page, id);
      } else {
        await waitRetry(page);
        await edit(page, id);
        await page.waitForTimeout(900);
        assert.equal(await hasRetry(page), true, "the Retry button is still there after the person changed a box");
        assert.match(await shadow(page), /only partly filled|Could not confirm/, "the pause sentence is still there");
        await clickRetry(page);
      }
      await filledMsg(page);
      const want = CONTROLS[id].mine;
      if (phase === "reloaded") {
        // no action of the person was seen (the scripts were loaded after it): the answer is kept and listed as "already answered, please check"
        assert.ok((await holds(page, id)).includes(want), `${sys} ${id}: the answer on the form is still there (${await holds(page, id)})`);
        const r = (await rows(page)).filter((x) => x.includes(CONTROLS[id].label));
        assert.equal(r.length, 1, `listed once: ${r}`);
        assert.match(r[0], /On the form: .+ · Your profile: /);
        assert.match(await shadow(page), /Already on the form, please check: \d+/);
        assert.doesNotMatch(r[0], /You changed this/);
        // the person looks at it and changes it: theirs from then on, nothing left to check, no mark, and the count is not touched
        const n = await countOf(page);
        if (id === "sel") { await page.focus("#sel"); await page.keyboard.type("A"); }
        else if (id === "cmb") { await page.click("#cmb"); await page.keyboard.type("Al"); await page.click('[role="option"]:has-text("Alpha")'); }
        else await page.click({ rad: 'input[name="rad"][value="y"]', btn: '[data-option="yes"]' }[id]);
        assert.ok((await holds(page, id)).includes(filledValue[id]), `${sys} ${id}: the form holds the new answer (${await holds(page, id)})`);
        await page.waitForFunction((label) => [...[...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelectorAll("li")]
          .some((li) => li.textContent.includes(label) && li.textContent.includes("You changed this")), CONTROLS[id].label, { timeout: 6000 })
          .catch(async (e) => { throw new Error(`${e.message}\npanel: ${await shadow(page)}`); });
        assert.equal((await rows(page)).filter((x) => x.includes(CONTROLS[id].label)).length, 1, "still listed once");
        assert.doesNotMatch(await shadow(page), /Already on the form, please check/);
        assert.equal(await countOf(page), n, "it was never counted as filled");
        assert.equal(await page.evaluate((sel) => !!document.querySelector(sel).closest("[data-jh]"), { sel: "#sel", cmb: "#cmb", rad: 'input[name="rad"]', btn: "[data-option]" }[id]), false, "no mark left on the box");
        await page.close();
        return;
      }
      await page.waitForFunction(([label, want]) => [...[...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelectorAll("li")]
        .some((li) => li.textContent.includes(label) && li.textContent.includes("You changed this") && li.textContent.toLowerCase().includes(want.toLowerCase())), [CONTROLS[id].label, want], { timeout: 6000 })
        .catch(async (e) => { throw new Error(`${e.message}\npanel: ${await shadow(page)}\nrows: ${JSON.stringify(await rows(page))}\nholds: ${await holds(page, id)}`); });
      assert.ok((await holds(page, id)).includes(want), `${sys} ${id} ${phase}: what the person chose is still in the form (${await holds(page, id)})`);
      const row = (await rows(page)).filter((r) => r.includes(CONTROLS[id].label));
      assert.equal(row.length, 1, `listed once: ${row}`);
      assert.doesNotMatch(row[0], /AI|From your profile/i);
      assert.match(row[0], new RegExp(`You changed this: (Red; )?${want}$`), `the row says the exact word the form holds (not "ticked"): ${row[0]}`);
      assert.equal(await countOf(page), base - 1, `${sys} ${id} ${phase}: counted off (base ${base}; rows ${JSON.stringify(await rows(page))})`);
      assert.equal(await hasRetry(page), false, "no Retry once it is done");
      const marked = await page.evaluate((id) => !!(document.getElementById(id) || document.querySelector(`[name="${id}"]`))?.closest("[data-jh]"), id);
      assert.equal(marked, false, "no mark of ours on the box");
      await page.close();
    });
  }
}

// The person's click and their Retry can fall in the same millisecond (a fast computer): the click still came first, so the answer is theirs.
// The page's clock stands still from before the click until the pack is in.
for (const sys of Object.keys(SYSTEMS)) for (const id of IDS.filter((i) => usable(sys, i) && i !== "cmb")) {
  test(`same millisecond ${sys} / ${id}: an answer given in the very millisecond the fill starts is the person's`, { skip, timeout: 60000 }, async () => {
    const page = await open(sys, { block: true });
    await waitRetry(page);
    await page.evaluate(() => { const real = Date.now, t = Date.now(); Date.now = () => t; window.__clockOn = () => { Date.now = real; }; });
    await edit(page, id);
    await clickRetry(page);
    await page.evaluate(() => window.__clockOn());
    await filledMsg(page);
    await page.waitForFunction((label) => [...[...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelectorAll("li")].some((li) => li.textContent.includes(label)), CONTROLS[id].label, { timeout: 6000 });
    assert.ok((await holds(page, id)).includes(CONTROLS[id].mine), `${sys} ${id}: what the person chose is still in the form (${await holds(page, id)})`);
    const row = (await rows(page)).filter((r) => r.includes(CONTROLS[id].label));
    assert.equal(row.length, 1, `listed once: ${row}`);
    assert.match(row[0], /You changed this/);
    await page.close();
  });
}

// ---- the person types while the extension fills ------------------------------------------------------------------------------
// The person types into a box that comes late in the form (key by key at 90 and 180 ms, a paste followed by more keys, a Chinese input
// method's composition). Their text must land whole in the box they are in (the fill waits while they type, and never takes the cursor
// away), no other box gets a stray letter, the panel says it is waiting, and the whole form is still filled in the end.
const TYPED = { keys90: ["Typed by hand ok", 90], keys180: ["Slow hand", 180], paste: ["Pasted words", 0], ime: ["你好吗", 0] };
async function typeInto(page, kind) {
  const [text, delay] = TYPED[kind];
  await page.click("#f11");
  if (kind === "paste") { await page.keyboard.insertText("Pasted words"); await page.waitForTimeout(700); await page.keyboard.type(" and keys", { delay: 60 }); return "Pasted words and keys"; }
  if (kind === "ime") {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.imeSetComposition", { text: "你好", selectionStart: 2, selectionEnd: 2 });
    await page.waitForTimeout(1500);
    await cdp.send("Input.imeSetComposition", { text: "你好吗", selectionStart: 3, selectionEnd: 3 });
    await page.waitForTimeout(400);
    await cdp.send("Input.insertText", { text: "你好吗" });
    return text;
  }
  await page.keyboard.type(text, { delay });
  return text;
}
for (const sys of Object.keys(SYSTEMS)) for (const kind of Object.keys(TYPED)) {
  test(`typing ${sys} / ${kind}: the person's text lands whole in their box, no other box gets a stray letter, the panel says it waits, the form is filled in the end`, { skip, timeout: 120000 }, async () => {
    const page = await open(sys);
    let sawWaiting = false;
    const poll = setInterval(() => { shadow(page).then((t) => { if (/You are typing, so the extension waits\. It goes on a few seconds after you stop, or when you click elsewhere\./.test(t)) sawWaiting = true; }).catch(() => {}); }, 80);
    let typed;
    try { typed = await typeInto(page, kind); await filledMsg(page); } finally { clearInterval(poll); }
    assert.equal(await page.inputValue("#f11"), typed, "everything the person typed is in the box they were in");
    for (let i = 0; i < 11; i++) assert.equal(await page.inputValue(`#f${i}`), `v-f${i}`, `f${i}: nothing extra, nothing missing`);
    assert.equal(await page.inputValue("#txt"), "Sam");
    assert.ok(sawWaiting, "the panel said the extension is waiting while the person typed");
    const row = (await rows(page)).filter((r) => r.includes("Filler f11"));
    assert.equal(row.length, 1, `listed once: ${row}`);
    assert.match(row[0], /You changed this/);
    const base = globalThis[`__base_${sys}`];
    if (base) assert.equal(await countOf(page), base - 1, "counted off");
    await page.close();
  });
}

// ---- a legal question the person (or the page) already answered with something that is not the profile's answer -----------------
// The profile says No. The form holds "Not sure", "I do not know", "Prefer not to say", "Not applicable" or "None of the above" (all
// of them contain letters of "no"), chosen by the person (with a real action: "You changed this") or already there with no action of
// the person seen ("Already answered on the form, please check"): kept either way, never turned into No. A placeholder ("Please
// select", "Select", "Choose", "--", also with the value 0) is empty and is filled as usual. An answer that IS what the extension would
// choose ("No, I do not require sponsorship") is just filled. Text is compared whole ("Alexander" is not "Alex"), "Female" is not "Male".
const EXTRA = ["Not sure", "I do not know", "Prefer not to say", "Not applicable", "None of the above"];
function legalForm(sys, ctl, { opts = ["Yes", "No", ...EXTRA], placeholder = "Please select", placeholderValue = "", optDelay = 0 } = {}) {
  const S = SYSTEMS[sys];
  const inner = ctl === "sel" ? `<label for="lg">Sponsorship</label><select id="lg" name="lg"><option value="${placeholderValue}">${placeholder}</option>${opts.map((o) => `<option>${o}</option>`).join("")}</select>`
    : ctl === "rad" ? `<span class="label">Sponsorship</span>${opts.map((o) => `<label><input type="radio" name="lg" value="${o}"> ${o}</label>`).join("")}`
    : '<label for="lg">Sponsorship</label><div class="select__control"><input id="lg" name="lg" role="combobox" aria-autocomplete="list"><div class="select__single-value"></div></div>';
  const boxes = [S.box("lg", inner), S.box("nm", '<label for="nm">Preferred name</label><input id="nm" name="nm" type="text">'),
    ...["f0", "f1"].map((id) => S.box(id, `<label for="${id}">Filler ${id}</label><input id="${id}" name="${id}" type="text">`))].join("\n");
  const script = `
    const PORTAL = document.createElement("div"); document.body.appendChild(PORTAL);
    const OPTS = ${JSON.stringify(opts)}, lg = document.getElementById("lg");
    if (lg && lg.getAttribute("role") === "combobox") lg.addEventListener("input", () => {
      PORTAL.innerHTML = ""; const v = lg.value.toLowerCase(); if (!v) return;
      setTimeout(() => {      // (a slow search: the suggestions come ${optDelay} ms later, and only for what the box still says)
        if (lg.value.toLowerCase() !== v) return;
        PORTAL.innerHTML = "";
        for (const o of OPTS.filter((x) => x.toLowerCase().includes(v))) {
          const d = document.createElement("div"); d.setAttribute("role", "option"); d.textContent = o; d.style.cssText = "padding:4px;border:1px solid #ccc";
          d.addEventListener("click", () => { lg.parentElement.querySelector(".select__single-value").textContent = o; lg.value = ""; PORTAL.innerHTML = ""; });
          PORTAL.appendChild(d);
        }
      }, ${optDelay});
    });`;
  const wrap = sys === "lever" ? `<ul>${boxes}</ul>` : boxes;
  return `<!doctype html><html><body><form ${S.form}>${wrap}</form><script>${script}</script></body></html>`;
}
const legalPack = (sys, want = "No", check = "legal") => {
  const p = packFor(sys);
  p.questions = [{ id: "lg", label: "Sponsorship", kind: "profile", value: want, type: "select", check, required: false },
    { id: "nm", label: "Preferred name", kind: "profile", value: "Alex", required: false },
    ...["f0", "f1"].map((id) => ({ id, label: `Filler ${id}`, kind: "profile", value: `v-${id}`, required: false }))];
  return p;
};
const lgPick = async (page, ctl, txt) => {
  if (ctl === "sel") { await page.focus("#lg"); await page.keyboard.type(txt.slice(0, 6)); }
  else if (ctl === "rad") await page.click(`input[name="lg"][value="${txt}"]`);
  else { await page.click("#lg"); await page.keyboard.type(txt.slice(0, 5)); await page.click(`[role="option"]:text-is("${txt}")`); }
};
const lgSet = (page, ctl, txt) => page.evaluate(([ctl, txt]) => {      // the page's own answer: no key press, no click
  if (ctl === "sel") document.getElementById("lg").value = txt;
  else if (ctl === "rad") document.querySelector(`input[name="lg"][value="${txt}"]`).checked = true;
  else document.querySelector(".select__single-value").textContent = txt;
}, [ctl, txt]);
const lgHolds = (page, ctl) => page.evaluate((ctl) => {
  if (ctl === "sel") return document.getElementById("lg").selectedOptions[0].text;
  if (ctl === "rad") return document.querySelector('input[name="lg"]:checked')?.value ?? "";
  return document.querySelector(".select__single-value").textContent;
}, ctl);
const lgRows = async (page) => (await rows(page)).filter((r) => r.includes("Sponsorship"));
for (const sys of Object.keys(SYSTEMS)) for (const ctl of ["sel", "cmb", "rad"]) {
  for (const txt of EXTRA) {
    test(`legal ${sys} / ${ctl} / the person chose "${txt}" before the pack came: kept, listed as "You changed this", never turned into No`, { skip, timeout: 90000 }, async () => {
      const page = await open(sys, { late: true, html: legalForm(sys, ctl), pack: legalPack(sys) });
      await lgPick(page, ctl, txt);
      await filledMsg(page);
      assert.equal(await lgHolds(page, ctl), txt, "what the person chose is still there");
      const r = await lgRows(page);
      assert.equal(r.length, 1, `listed once: ${r}`);
      assert.match(r[0], new RegExp(`You changed this: ${txt}$`));
      await page.close();
    });
    test(`legal ${sys} / ${ctl} / "${txt}" already on the form with no action of the person seen: kept, listed as "Already answered on the form, please check"`, { skip, timeout: 90000 }, async () => {
      const page = await open(sys, { lateScript: true, html: legalForm(sys, ctl), pack: legalPack(sys) });
      await lgSet(page, ctl, txt);
      await inject(page);
      await filledMsg(page);
      assert.equal(await lgHolds(page, ctl), txt, "the answer on the form is still there");
      const r = await lgRows(page);
      assert.equal(r.length, 1, `listed once: ${r}`);
      assert.match(r[0], new RegExp(`On the form: ${txt} · Your profile: No$`), "the form's value and the profile's, in one row");
      assert.match(await shadow(page), /Already on the form, please check: 1/, "a group of its own");
      assert.doesNotMatch(r[0], /You changed this/);
      await page.close();
    });
  }
  test(`legal ${sys} / ${ctl} / an answer that is the very option the extension would choose ("No, I do not require sponsorship") is just filled, nothing is said about it being theirs`, { skip, timeout: 90000 }, async () => {
    const opts = ["Yes, I will require sponsorship", "No, I do not require sponsorship"];
    const page = await open(sys, { lateScript: true, html: legalForm(sys, ctl, { opts }), pack: legalPack(sys) });
    await lgSet(page, ctl, opts[1]);
    await inject(page);
    await filledMsg(page);
    assert.equal(await lgHolds(page, ctl), opts[1]);
    for (const r of await lgRows(page)) assert.doesNotMatch(r, /You changed this|Already answered/);
    await page.close();
  });
  test(`legal ${sys} / ${ctl} / nothing chosen yet (a "Please select" with the value 0 too) is empty: filled as usual`, { skip, timeout: 90000 }, async () => {
    const page = await open(sys, { html: legalForm(sys, ctl, { placeholderValue: "0" }), pack: legalPack(sys) });
    await filledMsg(page);
    assert.equal(await lgHolds(page, ctl), "No");
    for (const r of await lgRows(page)) assert.doesNotMatch(r, /You changed this|Already answered/);
    await page.close();
  });
}
for (const sys of Object.keys(SYSTEMS)) {
  for (const ph of ["Select", "Choose", "--"]) test(`legal ${sys} / "${ph}" as the first item is a placeholder, not an answer: the question is filled`, { skip, timeout: 90000 }, async () => {
    const page = await open(sys, { html: legalForm(sys, "sel", { placeholder: ph, placeholderValue: "0" }), pack: legalPack(sys) });
    await filledMsg(page);
    assert.equal(await lgHolds(page, "sel"), "No");
    for (const r of await lgRows(page)) assert.doesNotMatch(r, /You changed this|Already answered/);
    await page.close();
  });
  test(`voluntary ${sys}: the person chose Female before the pack came, the profile says Male: kept (Female is not Male)`, { skip, timeout: 90000 }, async () => {
    const page = await open(sys, { late: true, html: legalForm(sys, "sel", { opts: ["Male", "Female", "I do not wish to answer"] }), pack: legalPack(sys, "Male", "voluntary") });
    await lgPick(page, "sel", "Female");
    await filledMsg(page);
    assert.equal(await lgHolds(page, "sel"), "Female");
    const r = await lgRows(page);
    assert.equal(r.length, 1, `listed once: ${r}`);
    assert.match(r[0], /You changed this: Female$/);
    await page.close();
  });
  test(`text ${sys}: the person typed Alexander before the pack came, the profile says Alex: kept, listed as theirs`, { skip, timeout: 90000 }, async () => {
    const page = await open(sys, { late: true, html: legalForm(sys, "sel"), pack: legalPack(sys) });
    await page.click("#nm"); await page.keyboard.type("Alexander");
    await filledMsg(page);
    assert.equal(await page.inputValue("#nm"), "Alexander");
    const r = (await rows(page)).filter((x) => x.includes("Preferred name"));
    assert.equal(r.length, 1, `listed once: ${r}`);
    assert.match(r[0], /You changed this: Alexander$/);
    await page.close();
  });
  // an option that only contains the profile's word is another answer; shown as a whole option (also a search box, whose list is closed)
  for (const ctl of ["sel", "cmb", "rad"]) for (const [want, chose] of [["Male", "Female"], ["Asian", "Asian Indian"], ["White", "Non-White"], ["Veteran", "Not a veteran"]]) {
    test(`voluntary ${sys} / ${ctl}: the person chose "${chose}" before the pack came, the profile says "${want}": kept, listed as theirs`, { skip, timeout: 90000 }, async () => {
      const page = await open(sys, { late: true, html: legalForm(sys, ctl, { opts: [want, chose, "I do not wish to answer"] }), pack: legalPack(sys, want, "voluntary") });
      await lgPick(page, ctl, chose);
      await filledMsg(page);
      assert.equal(await lgHolds(page, ctl), chose);
      const r = await lgRows(page);
      assert.equal(r.length, 1, `listed once: ${r}`);
      assert.match(r[0], new RegExp(`You changed this: ${chose}$`));
      await page.close();
    });
  }
  // the same thing in another form is the same: not rewritten, not listed
  for (const [what, typed, value] of [["phone", "(555) 123-4567", "+1 555 123 4567"], ["phone with the country code", "+1 (555) 123-4567", "5551234567"],
    ["e-mail", "ALEX@Example.com", "alex@example.com"], ["web address", "https://example.com/in/alex/", "example.com/in/alex"], ["web address (scheme)", "example.com/in/alex", "https://www.example.com/in/alex/"]]) {
    test(`text ${sys}: the person typed the same ${what} in another form before the pack came: not rewritten, not listed`, { skip, timeout: 90000 }, async () => {
      const pack = legalPack(sys); pack.questions[1].value = value;
      const page = await open(sys, { late: true, html: legalForm(sys, "sel"), pack });
      await page.click("#nm"); await page.keyboard.type(typed);
      await filledMsg(page);
      assert.equal(await page.inputValue("#nm"), typed, "what the person typed is as they left it");
      assert.equal((await rows(page)).filter((x) => x.includes("Preferred name")).length, 0, "not listed");
      await page.close();
    });
  }
  test(`text ${sys}: a different phone number the person typed stays theirs (digits compared, not a part of them)`, { skip, timeout: 90000 }, async () => {
    const pack = legalPack(sys); pack.questions[1].value = "555 123 4567";
    const page = await open(sys, { late: true, html: legalForm(sys, "sel"), pack });
    await page.click("#nm"); await page.keyboard.type("(555) 123-9999");
    await filledMsg(page);
    assert.equal(await page.inputValue("#nm"), "(555) 123-9999");
    assert.equal((await rows(page)).filter((x) => x.includes("Preferred name")).length, 1);
    await page.close();
  });
  for (const mode of ["late", "hold"]) test(`combobox ${sys} / ${mode}: half a word the person typed and did not choose stays in the box and is listed for them to finish; nothing is chosen`, { skip, timeout: 90000 }, async () => {
    const page = await open(sys, { late: mode === "late", hold: mode === "hold", html: legalForm(sys, "cmb"), pack: legalPack(sys) });
    await page.click("#lg"); await page.keyboard.type("zz");
    await filledMsg(page);
    assert.equal(await page.inputValue("#lg"), "zz", "the half word is still there");
    assert.equal(await lgHolds(page, "cmb"), "", "nothing was chosen for them");
    const r = await lgRows(page);
    assert.equal(r.length, 1, `listed once: ${r}`);
    assert.doesNotMatch(r[0], /You changed this|Already answered/);
    assert.equal(await page.evaluate(() => [...[...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelectorAll(".d.r")].length > 0), true, "listed with the ones that are theirs to do (red)");
    await page.close();
  });
}

// ---- panel wording and grouping
for (const sys of Object.keys(SYSTEMS)) {
  test(`panel ${sys}: a legal question that already holds the very answer of the profile is listed like one the extension chose ("please check"), not among the ones already on the form`, { skip, timeout: 90000 }, async () => {
    const page = await open(sys, { lateScript: true, html: legalForm(sys, "sel"), pack: legalPack(sys) });
    await lgSet(page, "sel", "No");
    await inject(page);
    await filledMsg(page);
    const r = await lgRows(page);
    assert.equal(r.length, 1, `listed once: ${r}`);
    assert.doesNotMatch(r[0], /On the form:|You changed this/);
    assert.doesNotMatch(await shadow(page), /Already on the form, please check/);
    assert.equal(await page.evaluate(() => [...[...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelectorAll("li")].find((l) => l.textContent.includes("Sponsorship")).querySelector(".d").className.includes("y")), true, "yellow");
    await page.close();
  });
  // groups and colours, not only words: where the row is, in which group, in which colour, once only, and what the page's box wears
  for (const ctl of ["sel", "rad", "cmb"]) {
    test(`groups ${sys} / ${ctl}: an answer already on the form that differs from the profile is in the group "already on the form" only, yellow, and the box wears the yellow mark`, { skip, timeout: 90000 }, async () => {
      const page = await open(sys, { lateScript: true, html: legalForm(sys, ctl), pack: legalPack(sys) });
      await lgSet(page, ctl, "Not sure");
      await inject(page);
      await filledMsg(page);
      const g = await groups(page);
      const where = g.filter((x) => x.rows.some((r) => r.text.includes("Sponsorship")));
      assert.equal(where.length, 1, `the row is in one group only: ${JSON.stringify(g)}`);
      assert.match(where[0].head, /^Already on the form, please check: 1$/);
      assert.equal(where[0].rows.filter((r) => r.text.includes("Sponsorship")).length, 1, "listed once");
      assert.match(where[0].rows.find((r) => r.text.includes("Sponsorship")).dot, /\by\b/, "yellow, not red");
      assert.equal(where[0].rows.find((r) => r.text.includes("Sponsorship")).sign, "?", "a sign of its own (not the tick of the chosen ones)");
      assert.ok(!g.some((x) => /Answered for you/.test(x.head) && x.rows.some((r) => /On the form/.test(r.text))), "the group of the extension's own choices does not list it");
      assert.deepEqual(await mark(page, '[name="lg"], #lg, .select__control'), { kind: "check", label: "Already answered, please check" }, "yellow mark on the page, with the right word");
      await page.close();
    });
    test(`groups ${sys} / ${ctl}: an answer on the form that is exactly the profile's is in the group of answers from the profile only, yellow, with the "from your profile" mark`, { skip, timeout: 90000 }, async () => {
      const page = await open(sys, { lateScript: true, html: legalForm(sys, ctl), pack: legalPack(sys) });
      await lgSet(page, ctl, "No");
      await inject(page);
      await filledMsg(page);
      const g = await groups(page);
      const where = g.filter((x) => x.rows.some((r) => r.text.includes("Sponsorship")));
      assert.equal(where.length, 1, `the row is in one group only: ${JSON.stringify(g)}`);
      assert.match(where[0].head, /Answered for you, check before you submit/);
      assert.match(where[0].rows.find((r) => r.text.includes("Sponsorship")).dot, /\by\b/);
      assert.equal(where[0].rows.find((r) => r.text.includes("Sponsorship")).sign, "✓", "the tick of the chosen ones");
      assert.ok(!g.some((x) => /Already on the form/.test(x.head)), "no group of 'already on the form'");
      assert.deepEqual(await mark(page, '[name="lg"], #lg, .select__control'), { kind: "check", label: "From your profile, please check" });
      await page.close();
    });
  }
  test(`panel ${sys}: a long legal question is shown in full (wraps, at least 60 characters), the row of one already on the form is yellow, not red`, { skip, timeout: 90000 }, async () => {
    const long = "Will you now or in the future require sponsorship for employment visa status (for example, H-1B status)?";
    const html = legalForm(sys, "sel").replace(">Sponsorship<", `>${long}<`);
    const pack = legalPack(sys); pack.questions[0].label = long;
    const page = await open(sys, { lateScript: true, html, pack });
    await lgSet(page, "sel", "Not sure");
    await inject(page);
    await filledMsg(page);
    const info = await page.evaluate(() => { const li = [...[...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelectorAll("li")].find((l) => l.textContent.includes("Will you now"));
      const l = li.querySelector(".l"); return { colour: li.querySelector(".d").className, clipped: l.scrollWidth > l.clientWidth + 1, text: l.textContent.length, white: getComputedStyle(l).whiteSpace }; });
    assert.match(info.colour, /\by\b/, "yellow");
    assert.equal(info.clipped, false, "nothing cut off");
    assert.ok(info.text >= 60 && info.white !== "nowrap", JSON.stringify(info));
    await page.close();
  });
  test(`panel ${sys}: two long legal questions among the ones left to the person are both shown in full, so they can be told apart`, { skip, timeout: 90000 }, async () => {
    const A = "Will you now or in the future require sponsorship for employment visa status (for example, H-1B status)?";
    const B = "Will you now or in the future require sponsorship for employment visa status with our parent company abroad?";
    const html = legalForm(sys, "sel").replace(">Sponsorship<", `>${A}<`);
    const pack = legalPack(sys); pack.questions[0] = { ...pack.questions[0], label: A, kind: "user", value: undefined, check: undefined, hint: "legal" };      // (left to the person: no value, no "check")
    pack.questions[1] = { ...pack.questions[1], id: "nm", label: B, kind: "user", value: undefined, check: undefined, hint: "legal" };
    const page = await open(sys, { html: html.replace(">Preferred name<", `>${B}<`), pack });
    await filledMsg(page);
    const info = await page.evaluate(() => [...[...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelectorAll("li")]
      .filter((li) => li.textContent.includes("Will you now")).map((li) => { const l = li.querySelector(".l"); return { clipped: l.scrollWidth > l.clientWidth + 1, text: l.textContent, white: getComputedStyle(l).whiteSpace }; }));
    assert.equal(info.length, 2, JSON.stringify(info));
    for (const i of info) { assert.equal(i.clipped, false, `cut off: ${i.text}`); assert.notEqual(i.white, "nowrap"); }
    assert.notEqual(info[0].text, info[1].text);
    await page.close();
  });
}

// ---- the person types, stops for a while and goes on while a search box (a place, a legal question) is waiting for its suggestions --
// The suggestions of the search box come 3 s late. (1) The person typed during the fill and the cursor is still in their box: the search
// box that needs the cursor is left to the end, and then waits until they leave the box or have stopped typing for 5 s; their text lands
// whole in their own box. (2) The person has not typed yet, the cursor is in their box, the search starts, and a real key arrives while the
// cursor is the extension's: the search stops at once, what the extension typed is cleared, the cursor goes back to their box, the key is
// put back there, and the search is done later.
const SLOW = 3000;
for (const sys of Object.keys(SYSTEMS)) {
  test(`typing ${sys} / pause: the person stops 1.5 s and goes on while a search box is due: their whole text lands in their box, the search box is filled after`, { skip, timeout: 120000 }, async () => {
    const page = await open(sys, { html: legalForm(sys, "cmb", { optDelay: SLOW }), pack: legalPack(sys) });
    await page.click("#f1");
    await page.keyboard.type("Hello", { delay: 90 });
    await page.waitForTimeout(1500);
    await page.keyboard.type(" world and more", { delay: 90 });
    assert.equal(await page.evaluate(() => document.activeElement.id), "f1", "the cursor never left their box");
    await filledMsg(page);
    assert.equal(await page.inputValue("#f1"), "Hello world and more", "their text is whole, in their own box");
    assert.equal(await page.inputValue("#lg"), "", "no letter of theirs in the search box");
    assert.equal(await lgHolds(page, "cmb"), "No", "the search box was filled after all");
    assert.equal(await page.inputValue("#nm"), "Alex", "a box that needs no cursor was filled as usual");
    await page.close();
  });
  test(`typing ${sys} / intrusion: a key that comes while the search box holds the extension's cursor stops the search, is put back in their box, and the search is done later`, { skip, timeout: 120000 }, async () => {
    const page = await open(sys, { html: legalForm(sys, "cmb", { optDelay: SLOW }), pack: legalPack(sys) });
    await page.click("#f1");                                         // the cursor is in their box (nothing typed yet)
    await page.waitForFunction(() => document.activeElement && document.activeElement.id === "lg" && document.getElementById("lg").value === "No", null, { timeout: 15000, polling: 20 });
    await page.keyboard.type("xyz", { delay: 60 });                  // the extension's cursor is in the search box now: the keys go there
    await page.waitForTimeout(600);
    assert.equal(await page.inputValue("#lg"), "", "what the extension typed (and the keys) were taken out of the search box");
    assert.equal(await page.evaluate(() => document.activeElement.id), "f1", "the cursor is back in their box");
    assert.equal(await page.inputValue("#f1"), "xyz", "their keys are put back in their box");
    await filledMsg(page);
    assert.equal(await page.inputValue("#f1"), "xyz");
    assert.equal(await lgHolds(page, "cmb"), "No", `the search was done later (rows ${JSON.stringify(await rows(page))}; lg "${await page.inputValue("#lg")}")`);
    await page.close();
  });
}
