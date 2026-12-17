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
const SCRIPTS = ["fill.js", "ats.js"].map((f) => fs.readFileSync(path.join(ROOT, "extension", f), "utf8"));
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
async function open(sys, { pause = false, hold = false, block = false, late = false, lateScript = false } = {}) {
  const url = SYSTEMS[sys].url;
  const page = await browser.newPage();
  await page.route("**/*", (r) => (r.request().url() === url ? r.fulfill({ contentType: "text/html", body: formHtml(sys, IDS) }) : r.abort()));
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
  }, [packFor(sys), MSG, pause, hold, block, late]);
  await page.goto(url);
  if (!lateScript) await inject(page);
  return page;
}
const inject = async (page) => { for (const s of SCRIPTS) await page.addScriptTag({ content: s }); };
const filledMsg = (page) => page.waitForFunction(() => window.__sent.some((m) => m.type === "filled"), null, { timeout: 40000 });
const shadow = (page) => page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot)?.shadowRoot.textContent.replace(/\s+/g, " ") ?? "");
const rows = (page) => page.evaluate(() => [...[...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelectorAll("li")].map((li) => li.textContent.replace(/\s+/g, " ").trim()));
const countOf = async (page) => Number(/Filled (\d+)/.exec(await shadow(page))[1]);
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
    const poll = setInterval(() => { shadow(page).then((t) => { if (/You are typing, so I am waiting/.test(t)) sawWaiting = true; }).catch(() => {}); }, 80);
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
