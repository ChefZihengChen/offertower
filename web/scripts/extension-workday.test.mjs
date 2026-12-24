// The extension's experimental Workday filler (extension/workday.js) on a made-up three-step Workday application
// (scripts/fixtures/extension/workday.html), in headless Chromium with no network. The test clicks Next itself, as the
// user does. Checks: off unless turned on; each step filled when it opens; the two work-authorization questions
// answered only with the profile's own Yes or No, in their plain wording, and marked yellow; voluntary and other
// questions left alone; the sign-in page never touched; never clicks Next. Nothing leaves this computer: every name
// except 127.0.0.1 does not resolve, every request but the fixture's own is aborted, and the last test checks none got
// through.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const ROOT = path.join(import.meta.dirname, "..", "..");
const FIXTURE = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "extension", "workday.html"), "utf8");
const SIGNIN = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "extension", "workday-signin.html"), "utf8");
import { i18nStub, DICT } from "./fixtures/i18n-stub.mjs";
const SCRIPTS = ["i18n.js", "fill.js", "workday.js"].map((f) => fs.readFileSync(path.join(ROOT, "extension", f), "utf8"));
const MESSAGES = JSON.parse(fs.readFileSync(path.join(ROOT, "extension", "_locales", "en", "messages.json"), "utf8"));
const URL_ = "https://quillhaven.wd5.myworkdayjobs.com/en-US/QuillhavenCareers/job/US-WA-Seattle/Data-Analyst_R1001/apply/applyManually";

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { /* not installed */ }
let browser = null;
if (chromium) { try { browser = await chromium.launch({ headless: true, args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "--use-mock-keychain", "--password-store=basic"] }); } catch { browser = null; } }
const skip = browser ? false : "Playwright with Chromium is not installed";
test.after(() => browser?.close());

const PROFILE = { first: "Alex", last: "Sample", email: "alex@example.com", phone: "555-123-4567", address1: "1 Example Way",
  city: "Seattle", postal: "98101", school: "Lakeview University", degree: "Master's Degree", authorized: "Yes", sponsor: "" };
const leaks = [];     // requests that were answered although they were not the fixture page itself

// lateScripts: the extension's scripts are put in only when the test calls inject(page) (after the person has answered)
const inject = async (page) => { for (const s of SCRIPTS) await page.addScriptTag({ content: s }); };
async function open({ on = true, profile = PROFILE, html = FIXTURE, hasPack = true, pre = "", lateScripts = false } = {}) {
  const page = await browser.newPage();
  page.on("requestfinished", (r) => { if (r.url() !== URL_) leaks.push(r.url()); });
  await page.route("**/*", (r) => (r.request().url() === URL_ ? r.fulfill({ contentType: "text/html", body: html }) : r.abort()));
  await page.addInitScript(([pack, messages, on]) => {
    window.__sent = [];
    // every read or write of a password box is counted: there must be none
    window.__password = 0;
    const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    Object.defineProperty(HTMLInputElement.prototype, "value", { configurable: true,
      get() { if (this.type === "password") window.__password++; return d.get.call(this); },
      set(v) { if (this.type === "password") window.__password++; d.set.call(this, v); } });
    // what the background says to a page: window.__emit({ type: "revoked" }) plays it
    const runtime = { lastError: null, getManifest: () => ({ version: "test" }), onMessage: { addListener: (f) => { (window.__ls = window.__ls || []).push(f); window.__emit = (m) => window.__ls.forEach((g) => g(m)); } },
      // window.__get / window.__confirm: answers the test queued for "get" / "confirm" (the app may say no, or not be reachable)
      // window.__hold (a time): until then the app answers the permission question late, so a person can answer a box before the fill reaches it
      sendMessage(m, cb) { window.__sent.push(m); if (m.type === "get" && window.__getDelay && !window.__getQueued) { window.__getQueued = true; setTimeout(() => cb(structuredClone(pack)), window.__getDelay); return; }
        if (m.type === "recheck" && window.__hold && Date.now() < window.__hold) { setTimeout(() => cb({ ok: true }), window.__hold - Date.now()); return; }
        if (m.type === "recheck" && window.__revoked) return cb({ blocked: "revoked" });
        if (m.type === "get" && window.__revokeDuringGet && window.__emit) window.__emit({ type: "revoked" }); const q = m.type === "get" ? window.__get : m.type === "confirm" ? window.__confirm : m.type === "recheck" ? window.__recheck : null;
        cb(q && q.length ? q.shift() : m.type === "get" ? structuredClone(pack) : { ok: true }); } };
    const i18n = { getMessage: (k, subs = []) => (messages[k] ? messages[k].message.replace(/\$(\d)/g, (_, i) => subs[i - 1] ?? "") : "") };
    const storage = { local: { get: (k, cb) => cb(on === null ? {} : { workdayBeta: !!on }) } };   // (on: null = the setting was never stored)
    Object.defineProperty(window, "chrome", { value: { runtime, i18n, storage }, configurable: true });
    window.__nextByExtension = 0;
    document.addEventListener("click", (e) => { if (!e.isTrusted && e.target.closest?.('[data-automation-id="bottom-navigation-next-button"]')) window.__nextByExtension++; }, true);
  }, [hasPack ? { key: "x", profile, pdf: Buffer.from("%PDF-1.4\n%made-up\n").toString("base64"), file_name: "Alex_Resume.pdf" } : null, MESSAGES, on]);
  await page.addInitScript(i18nStub, { dict: DICT, lang: "en" });
  if (pre) await page.addInitScript(pre);
  await page.goto(URL_);
  if (!lateScripts) await inject(page);
  return page;
}
const val = (page, id) => page.$eval(`[data-automation-id="${id}"]`, (e) => e.value);
const btn = (page, id) => page.$eval(`[data-automation-id="${id}"]`, (e) => e.textContent);
// the panel as groups: [{ head, rows: [text] }]; the mark the page's box wears
const wdGroups = (page) => page.evaluate(() => { const sh = [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot; const out = []; let cur = null;
  for (const el of sh.querySelectorAll("p.g, li")) { if (el.tagName === "P") { cur = { head: el.textContent.replace(/\s+/g, " ").trim(), rows: [] }; out.push(cur); } else if (cur) cur.rows.push(el.textContent.replace(/\s+/g, " ").trim()); }
  return out; });
const wdMark = (page, id) => page.evaluate((id) => { const b = document.querySelector(`[data-automation-id="${id}"], input[name="${id}"]`); const x = b && b.closest("[data-jh]"); return x ? { kind: x.getAttribute("data-jh"), label: x.getAttribute("data-jh-label") } : null; }, id);
const panelText = (page) => page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot)?.shadowRoot.textContent.replace(/\s+/g, " ") ?? "");
const next = async (page) => { await page.click('[data-automation-id="bottom-navigation-next-button"]'); };

test("on by default: when the setting was never stored the basic fields are filled", { skip }, async () => {
  const page = await open({ on: null });
  await page.waitForFunction(() => document.querySelector('[data-automation-id="email"]').value === "alex@example.com", null, { timeout: 15000 });
  assert.equal(await page.evaluate(() => window.__nextByExtension), 0, "it never clicks Next");
  await page.close();
});

test("switched off by the user (workdayBeta = false): nothing is filled, the panel says to fill it yourself", { skip }, async () => {
  const page = await open({ on: false });
  await page.waitForTimeout(800);
  assert.deepEqual((await page.evaluate(() => window.__sent)).map((m) => m.type), ["get"], "it only asks whether the app handed this job over");
  assert.equal(await val(page, "legalNameSection_firstName"), "");
  assert.match(await panelText(page), /Please fill in this form yourself; your answers are with your materials in Open JobHunt \("See materials and answers"\), ready to copy\./);
  assert.doesNotMatch(await panelText(page), /Workday \(beta\)/);
  await page.close();
});

test("a job the app did not hand over gets no panel at all, switched on or off", { skip }, async () => {
  for (const on of [false, true]) {
    const page = await open({ on, hasPack: false });
    await page.waitForTimeout(500);
    assert.equal(await panelText(page), "");
    await page.close();
  }
});

test("the sign-in page: says to sign up or in yourself, never reads or writes the password box, never clicks", { skip }, async () => {
  for (const on of [false, true]) {
    const page = await open({ on, html: SIGNIN });
    await page.waitForTimeout(800);
    assert.match(await panelText(page), /sign up or sign in yourself; the extension does not do it for you and never reads your password/);
    assert.equal(await page.evaluate(() => window.__password), 0, `switched on: ${on}`);
    assert.equal(await val(page, "email"), "", "not even the email box is filled on the sign-in page");
    assert.equal(await page.evaluate(() => window.__clicked || 0), 0);
    await page.close();
  }
});

test("each step is filled when it opens; the user's own Yes is used, a missing answer is left to them", { skip }, async () => {
  const page = await open();
  assert.deepEqual((await page.evaluate(() => window.__sent))[0], { type: "get", key: "workday:quillhaven/wd5/quillhavencareers:data-analyst_r1001" });
  // My Information
  await page.waitForFunction(() => document.querySelector('[data-automation-id="email"]').value === "alex@example.com");
  assert.equal(await val(page, "legalNameSection_firstName"), "Alex");
  assert.equal(await val(page, "legalNameSection_lastName"), "Sample");
  assert.equal(await val(page, "phone-number"), "555-123-4567");
  assert.equal(await val(page, "addressSection_addressLine1"), "1 Example Way");
  assert.equal(await val(page, "addressSection_city"), "Prefilled City", "what the page already has is not overwritten");
  // My Experience
  await next(page);
  await page.waitForFunction(() => document.querySelector('[data-automation-id="degree"]').textContent === "Master's Degree");
  assert.equal(await page.$eval('[data-automation-id="file-upload-input-ref"]', (e) => e.files.length), 1);
  assert.equal(await val(page, "school"), "Lakeview University");
  // Application Questions
  await next(page);
  await page.waitForFunction(() => document.querySelector('[data-automation-id="q-auth"]').textContent === "Yes");
  await page.waitForFunction(() => document.querySelector("fieldset")?.getAttribute("data-jh") === "need");
  assert.equal(await page.$$eval('input[name="q-sp"]', (r) => r.some((x) => x.checked)), false, "no sponsorship answer in the profile: left to the user");
  assert.equal(await btn(page, "q-age"), "Select One", "a question that is not ours is left alone");
  assert.equal(await btn(page, "q-gender"), "Select One");
  assert.equal(await page.$eval('[data-automation-id="q-gender"]', (e) => e.closest("[data-jh]")?.getAttribute("data-jh")), "voluntary");
  assert.equal(await page.evaluate(() => window.__nextByExtension), 0, "the extension never clicks Next");
  assert.equal(await page.evaluate(() => window.__step), 2);
  const panel = await page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot)?.shadowRoot.textContent ?? "");
  assert.match(panel, /Workday \(beta\)/);
  assert.match(panel, /Yours to answer/);
  await page.close();
});

test("the sponsorship question takes the profile's own answer when there is one", { skip }, async () => {
  const page = await open({ profile: { ...PROFILE, sponsor: "Yes", authorized: "unknown" } });
  await next(page); await next(page);
  await page.waitForFunction(() => document.querySelector('input[name="q-sp"][value="Yes"]')?.checked === true);
  // "unknown" is not a Yes or No: the authorization question is the user's
  await page.waitForFunction(() => document.querySelector('[data-automation-id="q-auth"]').closest("[data-jh]")?.getAttribute("data-jh") === "need");
  assert.equal(await btn(page, "q-auth"), "Select One");
  await page.close();
});

test("a question worded the other way round is answered with the opposite of the sponsorship answer, never the same", { skip }, async () => {
  // "authorized to work without sponsorship" has the opposite meaning of "require sponsorship": a user who needs
  // sponsorship gets No, one who does not gets Yes (and it is marked yellow for checking), never the sponsorship answer itself.
  for (const [sponsor, want] of [["Yes", "No"], ["No", "Yes"]]) {
    const page = await open({ profile: { ...PROFILE, sponsor } });
    await next(page); await next(page);
    await page.waitForFunction((w) => document.querySelector('[data-automation-id="q-without"]').textContent === w
      && document.querySelector('[data-automation-id="q-without"]').closest("[data-jh]")?.getAttribute("data-jh") === "check", want, { timeout: 8000 });
    assert.equal(await btn(page, "q-without"), want);
    await page.close();
  }
});

// The real Workday's markup was not checked: the step's heading is read as the page header (data-automation-id) when there
// is one, else the first h2; a smaller heading above the question (h3 / h4 / later h2) is read as well.
test("headings: a job title or cookie notice in an h2 before the page header does not blank the page; a heading above the question that is not a plain one does", { skip }, async () => {
  const noisy = FIXTURE.replace('<div id="app"></div>', '<h2>Cookie preferences</h2><h2>Senior Data Analyst</h2><div id="app"></div>');
  const page = await open({ html: noisy, profile: { ...PROFILE, sponsor: "Yes", authorized: "Yes" } });
  await next(page); await next(page);
  await page.waitForFunction(() => document.querySelector('[data-automation-id="q-auth"]').closest("[data-jh]")?.getAttribute("data-jh") === "check", null, { timeout: 8000 });
  assert.equal(await btn(page, "q-auth"), "Yes", "filled in spite of the h2s before the header");
  await page.close();
  // a smaller heading right above the question names a group the profile does not speak for
  const group = FIXTURE.replace('<h2 data-automation-id="pageHeader">Application Questions</h2>', '<h2 data-automation-id="pageHeader">Application Questions</h2><h3>Canada applicants</h3>');
  const p2 = await open({ html: group, profile: { ...PROFILE, sponsor: "Yes", authorized: "Yes" } });
  await next(p2); await next(p2);
  await p2.waitForFunction(() => document.querySelector('[data-automation-id="q-auth"]').closest("[data-jh]")?.getAttribute("data-jh") === "need", null, { timeout: 8000 });
  assert.equal(await btn(p2, "q-auth"), "Select One", "not answered");
  assert.equal(await p2.$eval('input[name="q-sp"][value="Yes"]', (e) => e.checked), false);
  await p2.close();
});

test("the two answers filled from the profile are marked yellow and listed with what the page shows; voluntary stays the user's; no password box is touched", { skip }, async () => {
  const page = await open({ profile: { ...PROFILE, sponsor: "Yes", authorized: "Yes" } });
  await next(page); await next(page);
  await page.waitForFunction(() => document.querySelector('[data-automation-id="q-auth"]').closest("[data-jh]")?.getAttribute("data-jh") === "check");
  await page.waitForFunction(() => document.querySelector('[data-automation-id="q-without"]').closest("[data-jh]")?.getAttribute("data-jh") === "check");
  await page.waitForTimeout(600);     // the panel is redrawn a moment after the last mark
  assert.equal(await page.$eval("fieldset", (e) => e.getAttribute("data-jh")), "check");
  assert.equal(await page.$eval('input[name="q-sp"][value="Yes"]', (e) => e.checked), true);
  const style = await page.$eval('[data-automation-id="q-auth"]', (e) => { const c = getComputedStyle(e.closest("[data-jh]")); return [c.outlineStyle, c.outlineWidth, c.outlineColor].join(" "); });
  assert.equal(style, "double 4px rgb(180, 83, 9)");
  const text = await panelText(page);
  assert.match(text, /Answered for you, check before you submit: 3/);   // authorization, sponsorship, and "without sponsorship" (the opposite of the sponsorship answer)
  assert.match(text, /Are you legally authorized to work in the United States\?: Yes/);
  assert.equal(await page.$eval('[data-automation-id="q-gender"]', (e) => e.closest("[data-jh]")?.getAttribute("data-jh")), "voluntary", "voluntary questions stay the user's on Workday");
  assert.equal(await page.evaluate(() => window.__password), 0);
  await page.close();
});

test("a note under a legal question is read: with a note that may turn Yes and No round, the question stays the user's", { skip }, async () => {
  const page = await open({ profile: { ...PROFILE, sponsor: "No", authorized: "Yes" } });
  await next(page); await next(page);
  await page.waitForFunction(() => document.querySelector('[data-automation-id="q-without"]').closest("[data-jh]")?.getAttribute("data-jh") === "check");
  await page.waitForTimeout(800);
  assert.equal(await btn(page, "q-noted"), "Select One", "not answered");
  assert.equal(await page.$eval('[data-automation-id="q-noted"]', (e) => e.closest("[data-jh]")?.getAttribute("data-jh")), "need");
  await page.close();
});

test("an agreement is never ticked, and shows as the user's own choice, whatever the pack says", { skip }, async () => {
  const page = await open({ profile: { ...PROFILE, sponsor: "Yes", authorized: "Yes", terms: "Yes", agree: "Yes" } });
  await next(page); await next(page);
  await page.waitForFunction(() => document.querySelector('[data-automation-id="q-auth"]').closest("[data-jh]")?.getAttribute("data-jh") === "check");
  await page.waitForTimeout(1200);
  assert.equal(await page.$eval('[data-automation-id="q-terms"]', (e) => e.checked), false);
  // a required clause to accept is "terms: read and decide" (a grey one), not "voluntary"; the voluntary question keeps its own words
  assert.equal(await page.$eval('[data-automation-id="q-terms"]', (e) => e.closest("[data-jh]")?.getAttribute("data-jh")), "consent");
  assert.equal(await page.$eval('[data-automation-id="q-gender"]', (e) => e.closest("[data-jh]")?.getAttribute("data-jh")), "voluntary");
  const text = await panelText(page);
  assert.match(text, /I acknowledge and agree to the terms and conditions[^]*Terms: read and decide/);
  assert.match(text, /Gender[^]*Voluntary, your choice/);
  assert.equal(await page.evaluate(() => window.__nextByExtension), 0);
  await page.close();
});

test("a required question the extension leaves empty ('Are you at least 18 ...') is marked red and listed under 'need you'", { skip }, async () => {
  const page = await open({ profile: { ...PROFILE, sponsor: "Yes", authorized: "Yes" } });
  await next(page); await next(page);
  await page.waitForFunction(() => document.querySelector('[data-automation-id="q-auth"]').closest("[data-jh]")?.getAttribute("data-jh") === "check");
  await page.waitForTimeout(1200);
  assert.equal(await page.$eval('[data-automation-id="q-age"]', (e) => e.closest("[data-jh]")?.getAttribute("data-jh")), "need");
  assert.equal(await page.$eval('[data-automation-id="q-age"]', (e) => e.textContent), "Select One", "nothing is chosen for it");
  const text = await panelText(page);
  assert.match(text, /Needs you: \d+[^]*Are you at least 18 years of age\?[^]*Yours to answer/);
  await page.close();
  // an optional text box nobody could fill (no address in the profile) is not marked red; a required one is
  const p2 = await open({ profile: { ...PROFILE, address1: "", phone: "" } });
  await p2.waitForFunction(() => document.querySelector('[data-automation-id="email"]').value === "alex@example.com");
  await p2.waitForTimeout(1000);
  const jh = (id) => p2.$eval(`[data-automation-id="${id}"]`, (e) => e.closest("[data-jh]")?.getAttribute("data-jh") ?? null);
  assert.equal(await jh("addressSection_addressLine1"), null, "optional and empty: not marked");
  assert.equal(await jh("phone-number"), "need", "required and empty: red");
  await p2.close();
});

test("the app is asked before the first step and before every later step; no, or no answer, means nothing is filled", { skip }, async () => {
  const setQ = (page, get, confirm) => page.evaluate(([g, c]) => { window.__get = g; window.__confirm = c; }, [get, confirm]);
  const types = (page) => page.evaluate(() => window.__sent.map((m) => m.type));
  // before the first step: not allowed -> nothing, and the panel says so
  let page = await open({ pre: "window.__get=[{blocked:'revoked'}];" });
  await page.waitForTimeout(800);
  assert.equal(await val(page, "legalNameSection_firstName"), "");
  assert.match(await panelText(page), /You changed what you allow/);
  await page.close();
  // before the first step: no answer -> Retry; after it works the step is filled
  page = await open({ pre: "window.__get=[{blocked:'unconfirmed'}];" });
  await page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.querySelector("[data-retry]")));
  assert.match(await panelText(page), /Could not confirm what you allow/);
  assert.equal(await val(page, "legalNameSection_firstName"), "");
  await page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelector("[data-retry]").click());
  await page.waitForFunction(() => document.querySelector('[data-automation-id="legalNameSection_firstName"]').value !== "");
  await page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && /Fields filled: \d+/.test(d.shadowRoot.textContent) && !d.shadowRoot.querySelector("[data-retry]")));
  // a later step: asked once when it appears; no answer -> not filled, Retry; it works -> filled
  await setQ(page, [], [{ blocked: "unconfirmed" }]);
  await next(page);
  await page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.querySelector("[data-retry]")));
  assert.equal((await types(page)).filter((t) => t === "confirm").length, 1);
  assert.equal(await page.$eval('[data-automation-id="school"]', (e) => e.value ?? e.textContent), "", "step 2 not filled while unconfirmed");
  await page.waitForTimeout(900);
  assert.equal((await types(page)).filter((t) => t === "confirm").length, 1, "the page changing does not ask again while it waits for Retry");
  await page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelector("[data-retry]").click());
  await page.waitForFunction(() => document.querySelector('[data-automation-id="school"]')?.value);
  // the next step: the answer is no -> stops for good
  await setQ(page, [], [{ blocked: "revoked" }]);
  await next(page);
  await page.waitForTimeout(1200);
  assert.match(await panelText(page), /You changed what you allow/);
  await page.close();
});

test("the pack is in the page and the permission is taken away: asked again before the resume and before a field; a stop says what is already in the form and clears nothing", { skip }, async () => {
  const sent = (page, t) => page.evaluate((x) => window.__sent.filter((m) => m.type === x).length, t);
  // revoked before the first field: nothing at all
  let page = await open({ pre: "window.__recheck=[{blocked:'revoked'}];" });
  await page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && /You changed what you allow/.test(d.shadowRoot.textContent)), null, { timeout: 15000 });
  await page.waitForTimeout(800);
  assert.equal(await val(page, "legalNameSection_firstName"), "");
  assert.equal(await val(page, "email"), "");
  await page.close();
  // revoked on step 2, just before the resume goes in: no file; what step 1 put in stays and is said
  page = await open();
  await page.waitForFunction(() => document.querySelector('[data-automation-id="email"]').value === "alex@example.com");
  await page.evaluate(() => { window.__recheck = [{ blocked: "revoked" }]; });
  await next(page);
  await page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && /You changed what you allow/.test(d.shadowRoot.textContent)), null, { timeout: 15000 });
  await page.waitForTimeout(800);
  assert.equal(await page.$eval('[data-automation-id="file-upload-input-ref"]', (e) => e.files.length), 0, "no resume");
  assert.equal(await val(page, "school"), "");
  assert.match(await panelText(page), /This form is only partly filled in\./);
  await page.close();
  // cannot be asked before the first field: Retry; the person types meanwhile; after Retry it goes on and keeps that
  page = await open({ pre: "window.__recheck=[{blocked:'unconfirmed'}];" });
  await page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.querySelector("[data-retry]")), null, { timeout: 15000 });
  assert.match(await panelText(page), /Could not confirm what you allow/);
  assert.equal(await val(page, "legalNameSection_firstName"), "");
  await page.fill('[data-automation-id="legalNameSection_firstName"]', "Typed");
  await page.waitForTimeout(800);
  assert.equal(await val(page, "email"), "", "nothing is filled while it is paused");
  await page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelector("[data-retry]").click());
  await page.waitForFunction(() => document.querySelector('[data-automation-id="email"]').value === "alex@example.com", null, { timeout: 15000 });
  assert.equal(await val(page, "legalNameSection_firstName"), "Typed", "what the person typed stays");
  assert.ok(await sent(page, "recheck") >= 1);
  await page.close();
});

test("revoked while a dropdown waits for its options (up to 3 s): it stops within a moment, and the list is not clicked", { skip }, async () => {
  // a degree no option of the list says: the extension waits for it
  const page = await open({ profile: { ...PROFILE, degree: "Doctor of Nothing" } });
  await page.waitForFunction(() => document.querySelector('[data-automation-id="email"]').value === "alex@example.com");
  await next(page);
  await page.waitForFunction(() => document.querySelector('[data-automation-id="degree"]'));
  await page.waitForTimeout(500);                           // it is now waiting for the options
  await page.evaluate(() => { window.__revoked = true; });
  const t0 = Date.now();
  await page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && /You changed what you allow/.test(d.shadowRoot.textContent)), null, { timeout: 1500 });
  assert.ok(Date.now() - t0 < 1500, "stopped long before the 3 s wait ended");
  assert.equal(await btn(page, "degree"), "Select One", "no option was taken");
  // the box it was waiting at is not marked 'needs you': it was stopped, it did not fail
  assert.equal(await page.$eval('[data-automation-id="degree"]', (e) => e.closest("[data-jh]")?.getAttribute("data-jh") ?? null), null);
  await page.close();
});

const rowText = (page) => page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.textContent.replace(/\s+/g, " "));
const jhOf = (page, sel) => page.$eval(sel, (e) => e.closest("[data-jh]")?.getAttribute("data-jh") ?? null);
test("a box the person changes after the fill (the sponsorship Yes made No) is theirs: no mark of ours, not counted, the panel says 'You changed this' and the value now", { skip }, async () => {
  const page = await open({ profile: { ...PROFILE, sponsor: "Yes", authorized: "Yes" } });
  await next(page); await next(page);
  await page.waitForFunction(() => document.querySelector('input[name="q-sp"][value="Yes"]')?.checked === true);
  await page.waitForTimeout(1200);
  assert.equal(await jhOf(page, 'input[name="q-sp"]'), "check");
  const before = Number(/Fields filled: (\d+)/.exec(await rowText(page))[1]);
  assert.match(await rowText(page), /Will you now or in the future require sponsorship[^]*?Yes/);
  await page.click('input[name="q-sp"][value="No"]');        // a real click by the person
  await page.waitForFunction(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.textContent.includes("You changed this"), null, { timeout: 3000 });
  assert.equal(await jhOf(page, 'input[name="q-sp"]'), null, "our mark is gone");
  const t = await rowText(page);
  assert.equal(Number(/Fields filled: (\d+)/.exec(t)[1]), before - 1);
  assert.match(t, /Changed by you: \d+[^]*Will you now or in the future require sponsorship[^]*You changed this: No/);
  assert.doesNotMatch(t.slice(t.indexOf("Changed by you")), /Yes/);
  await page.close();
});

test("Workday: the page replaces a question's node after the fill; the person's later change is still recognised", { skip }, async () => {
  const page = await open({ profile: { ...PROFILE, sponsor: "Yes", authorized: "Yes" } });
  await next(page); await next(page);
  await page.waitForFunction(() => document.querySelector('input[name="q-sp"][value="Yes"]')?.checked === true);
  await page.waitForTimeout(1200);
  await page.evaluate(() => {
    const old = document.querySelector('input[name="q-sp"]').closest("fieldset");
    const fresh = document.createElement("fieldset"); fresh.innerHTML = old.innerHTML;
    fresh.querySelector('input[value="Yes"]').checked = true;
    old.replaceWith(fresh);
  });
  await page.click('input[name="q-sp"][value="No"]');
  await page.waitForFunction(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.textContent.includes("You changed this: No"), null, { timeout: 3000 });
  await page.close();
});

test("a Workday radio the person changes twice: the panel row follows the second change too", { skip }, async () => {
  const page = await open({ profile: { ...PROFILE, sponsor: "Yes", authorized: "Yes" } });
  await next(page); await next(page);
  await page.waitForFunction(() => document.querySelector('input[name="q-sp"][value="Yes"]')?.checked === true);
  await page.waitForTimeout(1200);
  await page.click('input[name="q-sp"][value="No"]');
  await page.waitForFunction(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.textContent.includes("You changed this: No"), null, { timeout: 3000 });
  await page.click('input[name="q-sp"][value="Yes"]');
  await page.waitForFunction(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.textContent.includes("You changed this: Yes"), null, { timeout: 3000 });
  await page.close();
});

test("after a pause, a Workday box the person changed (one filled before the pause) is theirs in the panel: the value on the form, not ours", { skip }, async () => {
  const page = await open({ profile: { ...PROFILE, sponsor: "Yes", authorized: "Yes" } });
  await next(page); await next(page);
  await page.waitForFunction(() => document.querySelector('input[name="q-sp"][value="Yes"]')?.checked === true);
  await page.waitForTimeout(1200);
  // the app goes away; a new question appears, so the page asks and is told it cannot be confirmed
  await page.evaluate(() => {
    window.__recheck = [{ blocked: "unconfirmed" }]; window.__get = [];
    const f = document.createElement("div");
    f.setAttribute("data-automation-id", "formField");
    f.innerHTML = '<label>Are you legally authorized to work in the United States?*</label><button type="button" aria-haspopup="listbox" data-automation-id="q-auth2" data-options="Yes|No">Select One</button>';
    document.getElementById("app").appendChild(f);
  });
  await page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.querySelector("[data-retry]")), null, { timeout: 8000 });
  await page.evaluate(() => { const r = document.querySelector('input[name="q-sp"][value="No"]'); r.checked = true; r.dispatchEvent(new Event("change", { bubbles: true })); });
  await page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelector("[data-retry]").click());
  await page.waitForFunction(() => document.querySelector('[data-automation-id="q-auth2"]').textContent === "Yes", null, { timeout: 15000 });
  await page.waitForTimeout(600);
  assert.equal(await page.$eval('input[name="q-sp"][value="No"]', (e) => e.checked), true, "what the person chose is kept");
  const t = await rowText(page);
  assert.match(t, /Changed by you: \d+[^]*Will you now or in the future require sponsorship[^]*You changed this: No/);
  assert.equal(await jhOf(page, 'input[name="q-sp"]'), null);
  await page.close();
});

test("a pause on arriving at a new step (the app cannot confirm it): what the person chose during the pause is kept after Retry, whichever way the pause began", { skip }, async () => {
  const page = await open({ profile: { ...PROFILE, sponsor: "Yes", authorized: "Yes" }, pre: "window.__confirm=[{blocked:'unconfirmed'}];" });
  await page.waitForFunction(() => document.querySelector('[data-automation-id="email"]').value === "alex@example.com");
  await next(page); await next(page);
  await page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.querySelector("[data-retry]")), null, { timeout: 8000 });
  await page.click('input[name="q-sp"][value="No"]');        // the person answers the sponsorship question themselves
  await page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelector("[data-retry]").click());
  await page.waitForFunction(() => document.querySelector('[data-automation-id="q-auth"]').textContent === "Yes", null, { timeout: 15000 });
  await page.waitForTimeout(500);
  assert.equal(await page.$eval('input[name="q-sp"][value="No"]', (e) => e.checked), true, "the person's No is kept");
  assert.equal(await page.$eval('input[name="q-sp"][value="Yes"]', (e) => e.checked), false);
  await page.close();
});

test("a Workday list, radio or button list that already holds a value the extension did not put there is not overwritten", { skip }, async () => {
  const page = await open({ profile: { ...PROFILE, sponsor: "Yes", authorized: "Yes" } });
  await next(page); await next(page);
  await page.waitForFunction(() => document.querySelector('[data-automation-id="q-auth"]'));
  // (before the extension reaches them: set by the page itself, as a returning candidate's saved answers would be)
  await page.evaluate(() => { document.querySelector('input[name="q-sp"][value="No"]').checked = true; });
  await page.waitForTimeout(1500);
  assert.equal(await page.$eval('input[name="q-sp"][value="No"]', (e) => e.checked), true);
  await page.close();
});

test("revoked in this very browser (the background says so) while a dropdown waits: the box it waited at is not marked 'needs you'", { skip }, async () => {
  const page = await open({ profile: { ...PROFILE, degree: "Doctor of Nothing" } });
  await page.waitForFunction(() => document.querySelector('[data-automation-id="email"]').value === "alex@example.com");
  await next(page);
  await page.waitForFunction(() => document.querySelector('[data-automation-id="degree"]'));
  await page.waitForTimeout(500);
  await page.evaluate(() => window.__emit({ type: "revoked" }));
  await page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && /You changed what you allow/.test(d.shadowRoot.textContent)), null, { timeout: 1500 });
  await page.waitForTimeout(800);
  const marks = await page.$$eval("[data-jh]", (els) => els.map((e) => e.getAttribute("data-jh")));
  assert.deepEqual(marks, [], "nothing is marked after the stop");
  assert.doesNotMatch(await panelText(page), /need you|Needs you/);
  await page.close();
});

test("after a pause nobody touched, Workday goes on as one fill would; what the person chose meanwhile is kept", { skip }, async () => {
  const page = await open({ pre: "window.__recheck=[{blocked:'unconfirmed'}];" });
  await page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.querySelector("[data-retry]")), null, { timeout: 15000 });
  await page.fill('[data-automation-id="legalNameSection_lastName"]', "Mine");
  await page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelector("[data-retry]").click());
  await page.waitForFunction(() => document.querySelector('[data-automation-id="email"]').value === "alex@example.com", null, { timeout: 15000 });
  assert.equal(await val(page, "legalNameSection_lastName"), "Mine");
  assert.equal(await val(page, "legalNameSection_firstName"), "Alex");
  await page.close();
});

test("Retry pressed 1, 2 or 3 times (the app not back yet): everything the person changed in between is kept", { skip }, async () => {
  const hasRetry = (page) => page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.querySelector("[data-retry]")), null, { timeout: 15000 });
  const press = (page) => page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelector("[data-retry]").click());
  const edits = [["legalNameSection_lastName", "Mine"], ["email", "mine@example.com"], ["phone-number", "555-000-1111"]];
  for (const presses of [1, 2, 3]) {
    const page = await open({ pre: "window.__recheck=[{blocked:'unconfirmed'}];" });
    await hasRetry(page);
    await page.evaluate((n) => { window.__get = Array.from({ length: n - 1 }, () => ({ blocked: "unconfirmed" })); }, presses);
    for (let i = 0; i < presses; i++) {
      await page.fill(`[data-automation-id="${edits[i][0]}"]`, edits[i][1]);
      const seen = await page.evaluate(() => window.__sent.filter((m) => m.type === "get").length);
      await press(page);
      if (i < presses - 1) { await page.waitForFunction((n) => window.__sent.filter((m) => m.type === "get").length > n, seen); await hasRetry(page); }
    }
    await page.waitForFunction(() => document.querySelector('[data-automation-id="legalNameSection_firstName"]').value === "Alex", null, { timeout: 15000 });
    await page.waitForTimeout(800);
    for (let i = 0; i < presses; i++) assert.equal(await val(page, edits[i][0]), edits[i][1], `${presses} presses: ${edits[i][0]} is kept`);
    await page.close();
  }
});

test("told 'revoked' while the pack is still on its way: nothing is filled, the panel says so", { skip }, async () => {
  const page = await open({ pre: "window.__revokeDuringGet = true;" });
  await page.waitForTimeout(1200);
  assert.equal(await val(page, "legalNameSection_firstName"), "");
  assert.equal(await val(page, "email"), "");
  assert.match(await panelText(page), /You changed what you allow/);
  await page.close();
});

test("revoked: nothing more is filled on any step, and the panel says so for good", { skip }, async () => {
  const page = await open();
  await page.waitForFunction(() => document.querySelector('[data-automation-id="email"]').value === "alex@example.com");
  await page.evaluate(() => window.__emit({ type: "revoked" }));
  await next(page);                                   // the user goes on to My Experience
  await page.waitForTimeout(1500);
  assert.equal(await val(page, "school"), "", "the next step is not filled");
  assert.equal(await btn(page, "degree"), "Select One");
  assert.match(await panelText(page), /You changed what you allow, so the extension no longer fills this form\. If you submit it, press "I applied" in Open JobHunt\./);
  assert.equal(await page.evaluate(() => window.__password), 0);
  await page.close();
});

// ---- the matrix, Workday's share: text (step 1), the degree list (step 2), the authorization list and the sponsorship radio (step 3) x
// while filling / paused / after. The person changes one box with a real click or key press; what they chose stays, the panel lists it
// under "changed by you" with the value now, the count is one lower than an untouched run to the same step, Retry stays while paused.
const MX = {
  txt: { step: 1, label: "Last Name", filled: "Sample", mine: "Zed" },
  deg: { step: 2, label: "Degree", filled: "Master's Degree", mine: "Bachelor's Degree" },
  auth: { step: 3, label: "Are you legally authorized to work in the United States?", filled: "Yes", mine: "No" },
  rad: { step: 3, label: "Will you now or in the future require sponsorship", filled: "Yes", mine: "No" },
};
const mxPro = { ...PROFILE, sponsor: "Yes", authorized: "Yes" };
const mxHolds = (page, id) => page.evaluate((id) => {
  if (id === "txt") return document.querySelector('[data-automation-id="legalNameSection_lastName"]').value;
  if (id === "deg") return document.querySelector('[data-automation-id="degree"]').textContent;
  if (id === "auth") return document.querySelector('[data-automation-id="q-auth"]').textContent;
  return document.querySelector('input[name="q-sp"]:checked')?.value ?? "";
}, id);
const mxEdit = async (page, id) => {
  if (id === "txt") { await page.click('[data-automation-id="legalNameSection_lastName"]', { clickCount: 3 }); await page.keyboard.type("Zed"); }
  else if (id === "deg") { await page.click('[data-automation-id="degree"]'); await page.click('[role="option"]:has-text("Bachelor")'); }
  else if (id === "auth") { await page.click('[data-automation-id="q-auth"]'); await page.click('[role="option"]:text-is("No")'); }
  else await page.click('input[name="q-sp"][value="No"]');
};
const mxDone = {
  1: (page) => page.waitForFunction(() => /Fields filled: \d+/.test([...document.querySelectorAll("div")].find((d) => d.shadowRoot)?.shadowRoot.textContent ?? "") && document.querySelector('[data-automation-id="email"]')?.value !== ""),
  2: (page) => page.waitForFunction(() => document.querySelector('[data-automation-id="degree"]')?.textContent !== "Select One" && /Fields filled: \d+/.test([...document.querySelectorAll("div")].find((d) => d.shadowRoot)?.shadowRoot.textContent ?? "")),
  3: (page) => page.waitForFunction(() => document.querySelector('[data-automation-id="q-auth"]')?.textContent !== "Select One" && document.querySelector('input[name="q-sp"]:checked') && /Fields filled: \d+/.test([...document.querySelectorAll("div")].find((d) => d.shadowRoot)?.shadowRoot.textContent ?? ""), null, { timeout: 15000 }),
};
const mxRetry = (page) => page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.querySelector("[data-retry]")), null, { timeout: 15000 });
const mxHasRetry = (page) => page.evaluate(() => !![...document.querySelectorAll("div")].find((d) => d.shadowRoot)?.shadowRoot.querySelector("[data-retry]"));
const mxClick = (page) => page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelector("[data-retry]").click());
const mxCount = async (page) => Number(/Fields filled: (\d+)/.exec(await panelText(page))[1]);
/** Walk to the step; with a pause waiting at the step (confirm) or at the first field (recheck) when asked. */
async function mxOpen(step, pause) {
  const pre = pause === "hold" ? "window.__hold=Date.now()+2500;" : pause === "first" ? "window.__recheck=[{blocked:'unconfirmed'}];" : pause === "arrive" ? `window.__confirm=[${step === 3 ? "{ok:true}," : ""}{blocked:'unconfirmed'}];` : "";
  const page = await open({ profile: mxPro, pre: pause === "blocked" ? "window.__get=[{blocked:'unconfirmed'}];" : pause === "delay" ? "window.__getDelay=2500;" : pre, lateScripts: pause === "scripts" });
  return page;
}
const mxWalk = async (page, step, pausedAt) => {
  for (let s = 1; s <= step; s++) {
    if (pausedAt === s) return s;
    if (s === 1 && pausedAt === "first") return 1;
    await mxDone[s](page);
    if (s < step) { await page.waitForTimeout(500); await next(page); }
  }
  return step;
};
const mxBase = {};
test("matrix workday: baselines to each step", { skip }, async () => {
  for (const step of [1, 2, 3]) {
    const page = await open({ profile: mxPro });
    await mxWalk(page, step);
    await page.waitForTimeout(700);
    mxBase[step] = await mxCount(page);
    await page.close();
  }
  assert.ok(mxBase[3] > mxBase[1], JSON.stringify(mxBase));
});
for (const id of Object.keys(MX)) for (const phase of ["after", "while", "paused", "before", "retry", "late", "reloaded"].filter((p) => p !== "reloaded" || id === "auth" || id === "rad")) {
  test(`matrix workday / ${id} / ${phase}: a change by the person is theirs, kept, listed with the current value, counted off; Retry stays while paused`, { skip, timeout: 120000 }, async () => {
    const c = MX[id];
    const pause = phase === "before" ? (c.step === 1 ? "hold" : null) : phase === "retry" ? "blocked" : phase === "late" ? "delay" : phase === "reloaded" ? "scripts"
      : phase !== "paused" ? null : id === "txt" ? "first" : "arrive";
    const page = await mxOpen(c.step, pause);
    if (phase === "retry" || phase === "late" || phase === "reloaded") {
      // the pack is not there yet (the app could not be asked, or the pack comes late, or the extension's scripts are loaded only now):
      // the person goes to the step by hand and answers the box; then the pack comes (Retry / the delay ends / the scripts load)
      for (let s = 1; s < c.step; s++) { await page.waitForTimeout(300); await next(page); }
      await mxEdit(page, id);
      if (phase === "retry") { await mxRetry(page); await mxClick(page); }
      else if (phase === "reloaded") await inject(page);
      await mxDone[c.step](page);
    } else if (phase === "before") {
      // the person answers the box before the fill has written anything on this step (the app is slow to say yes)
      for (let s = 1; s < c.step; s++) {
        await mxDone[s](page); await page.waitForTimeout(500);
        if (s === c.step - 1) await page.evaluate(() => { window.__hold = Date.now() + 2500; });
        await next(page);
      }
      await mxEdit(page, id);
      await mxDone[c.step](page);
    } else if (phase === "after") { await mxWalk(page, c.step); await page.waitForTimeout(700); await mxEdit(page, id); }
    else if (phase === "while") {
      for (let s = 1; s < c.step; s++) { await mxDone[s](page); await page.waitForTimeout(500); await next(page); }
      await page.waitForFunction(([id, v]) => {
        const g = { txt: () => document.querySelector('[data-automation-id="legalNameSection_lastName"]')?.value, deg: () => document.querySelector('[data-automation-id="degree"]')?.textContent,
          auth: () => document.querySelector('[data-automation-id="q-auth"]')?.textContent, rad: () => document.querySelector('input[name="q-sp"]:checked')?.value };
        return g[id]() === v;
      }, [id, c.filled], { timeout: 15000, polling: 15 });
      await mxEdit(page, id);
    } else {
      for (let s = 1; s < c.step; s++) { if (id !== "txt") { await mxDone[s](page); await page.waitForTimeout(500); await next(page); } }
      await mxRetry(page);
      await mxEdit(page, id);
      await page.waitForTimeout(900);
      assert.equal(await mxHasRetry(page), true, "the Retry button is still there after the person changed a box");
      assert.match(await panelText(page), /Could not confirm/, "the pause sentence is still there");
      await mxClick(page);
      await mxDone[c.step](page);                                   // (this step is filled now)
    }
    if (phase === "reloaded") {
      // no action of the person was seen (the scripts were loaded after it): the answer is kept and listed as "already answered, please check"
      assert.equal(await mxHolds(page, id), id === "rad" ? "No" : c.mine, "the answer on the form is still there");
      const t = await panelText(page);
      assert.match(t, new RegExp(`${c.label.slice(0, 30).replace(/[?*]/g, "")}[^]*On the form: [^]* · Your profile: `));
      assert.match(t, /Already on the form, please check: \d+/);
      assert.doesNotMatch(t, /You changed this/);
      // the person looks at it and changes it: theirs from then on, nothing left to check, no mark, and the count is not touched
      const n = await mxCount(page);
      if (id === "auth") { await page.click('[data-automation-id="q-auth"]'); await page.click('[role="option"]:text-is("Yes")'); }
      else await page.click('input[name="q-sp"][value="Yes"]');
      assert.equal(await mxHolds(page, id), "Yes", "the form holds the new answer");
      await page.waitForFunction((label) => [...[...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelectorAll("li")].some((li) => li.textContent.includes(label) && li.textContent.includes("You changed this: Yes")), c.label, { timeout: 6000 })
        .catch(async (e) => { throw new Error(`${e.message}\npanel: ${await panelText(page)}`); });
      assert.doesNotMatch(await panelText(page), /Already on the form, please check/);
      assert.equal(await mxCount(page), n, "it was never counted as filled");
      assert.equal(await page.evaluate((sel) => !!document.querySelector(sel).closest("[data-jh]"), id === "auth" ? '[data-automation-id="q-auth"]' : 'input[name="q-sp"]'), false, "no mark left on the box");
      await page.close();
      return;
    }
    await page.waitForFunction(([label, want]) => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.textContent.replace(/\s+/g, " ").includes(`${label}`) &&
      [...[...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelectorAll("li")].some((li) => li.textContent.includes(label) && li.textContent.includes("You changed this: " + want)), [c.label, c.mine], { timeout: 8000 })
      .catch(async (e) => { throw new Error(`${e.message}\npanel: ${await panelText(page)}\nholds: ${await mxHolds(page, id)}`); });
    assert.equal(await mxHolds(page, id), id === "rad" ? "No" : c.mine, "what the person chose is still in the form");
    assert.equal(await mxHasRetry(page), false);
    if (phase === "retry" || phase === "late" || phase === "reloaded") {
      // (the earlier steps were never filled in these runs, so the count has no baseline: the box is not counted and carries no mark of ours)
      const n = await mxCount(page);
      assert.ok(n < mxBase[c.step], `${id} ${phase}: the box the person answered is not counted (${n} < ${mxBase[c.step]})`);
    } else assert.equal(await mxCount(page), mxBase[c.step] - 1, `${id} ${phase}: counted off`);
    await page.close();
  });
}

test("Workday stopped half way through step 3: a real click on a box filled earlier does not repaint the panel over Retry, and after Retry the rest is filled", { skip }, async () => {
  const page = await open({ profile: mxPro });
  await next(page); await next(page);
  await page.waitForFunction(() => document.querySelector('input[name="q-sp"][value="Yes"]')?.checked === true);
  await page.waitForTimeout(1200);
  await page.evaluate(() => {
    window.__recheck = [{ blocked: "unconfirmed" }];
    const f = document.createElement("div");
    f.setAttribute("data-automation-id", "formField");
    f.innerHTML = '<label>Are you legally authorized to work in the United States?*</label><button type="button" aria-haspopup="listbox" data-automation-id="q-auth2" data-options="Yes|No">Select One</button>';
    document.getElementById("app").appendChild(f);
  });
  await mxRetry(page);
  await page.click('input[name="q-sp"][value="No"]');            // a real click on a box that was filled before the stop
  await page.waitForTimeout(1000);
  assert.equal(await mxHasRetry(page), true, "Retry is still there");
  assert.match(await panelText(page), /only partly filled/);
  await mxClick(page);
  await page.waitForFunction(() => document.querySelector('[data-automation-id="q-auth2"]').textContent === "Yes", null, { timeout: 15000 });
  await page.waitForFunction(() => [...[...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelectorAll("li")].some((li) => li.textContent.includes("sponsorship") && li.textContent.includes("You changed this: No")), null, { timeout: 5000 });
  assert.equal(await mxHasRetry(page), false);
  await page.close();
});

test("a legal question the profile cannot settle (no sponsorship answer) is listed with the web page's legal sentence, like the other three forms", { skip }, async () => {
  const page = await open({ profile: { ...PROFILE, sponsor: "" } });
  await next(page); await next(page);
  await page.waitForFunction(() => document.querySelector('[data-automation-id="q-auth"]')?.textContent === "Yes");
  await page.waitForTimeout(1000);
  assert.match(await panelText(page), /sponsorship[^]*A legal question your profile does not settle: answer it yourself, truthfully\./);
  await page.close();
});

// The person types while the fill goes on (key by key at 90 and 180 ms, a paste then more keys, a Chinese input method's composition) into
// the last box of step 1: their text lands whole, no other box gets a stray letter, the panel says it waits, and the step is filled in the end.
for (const kind of ["keys90", "keys180", "paste", "ime"]) {
  test(`Workday typing / ${kind}: the person's text lands whole in their box, no other box gets a stray letter, the panel says it waits, the step is filled`, { skip, timeout: 120000 }, async () => {
    const page = await open({ pre: "window.__hold=Date.now()+700;" });      // (the app is slow to say yes at first: the person is already typing when the fill starts)
    const post ='[data-automation-id="addressSection_postalCode"]';
    let saw = false;
    const poll = setInterval(() => { panelText(page).then((t) => { if (/You are typing, so the extension waits\. It goes on a few seconds after you stop, or when you click elsewhere\./.test(t)) saw = true; }).catch(() => {}); }, 80);
    let typed;
    try {
      await page.click(post);
      if (kind === "keys90") { typed = "Q1Q2Q3Q4Q5Q6"; await page.keyboard.type(typed, { delay: 90 }); }
      else if (kind === "keys180") { typed = "Z9Z8Z7Z6"; await page.keyboard.type(typed, { delay: 180 }); }
      else if (kind === "paste") { await page.keyboard.insertText("PASTED"); await page.waitForTimeout(700); await page.keyboard.type("KEYS", { delay: 60 }); typed = "PASTEDKEYS"; }
      else {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("Input.imeSetComposition", { text: "你好", selectionStart: 2, selectionEnd: 2 });
        await page.waitForTimeout(1500);
        await cdp.send("Input.imeSetComposition", { text: "你好吗", selectionStart: 3, selectionEnd: 3 });
        await page.waitForTimeout(400);
        await cdp.send("Input.insertText", { text: "你好吗" });
        typed = "你好吗";
      }
      await page.waitForFunction(() => /Fields filled: \d+/.test([...document.querySelectorAll("div")].find((d) => d.shadowRoot)?.shadowRoot.textContent ?? "") && document.querySelector('[data-automation-id="addressSection_addressLine1"]')?.value !== "", null, { timeout: 20000 });
    } finally { clearInterval(poll); }
    assert.equal(await val(page, "addressSection_postalCode"), typed, "everything the person typed is in the box they were in");
    assert.equal(await val(page, "legalNameSection_firstName"), "Alex");
    assert.equal(await val(page, "legalNameSection_lastName"), "Sample");
    assert.equal(await val(page, "email"), "alex@example.com");
    assert.equal(await val(page, "addressSection_addressLine1"), "1 Example Way");
    assert.equal(await val(page, "addressSection_city"), "Prefilled City", "a box the page filled itself stays as it is");
    assert.ok(saw, "the panel said the extension is waiting while the person typed");
    await page.waitForFunction((t) => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.textContent.includes("You changed this: " + t), typed, { timeout: 5000 });
    await page.close();
  });
}

// A legal question that already holds an answer that is not the profile's ("Not sure", "I do not know", "Prefer not to say", "Not applicable",
// "None of the above"; all contain the letters of "no"): kept, never turned into the profile's answer. Chosen by the person with a real
// action (scripts loaded, the pack comes late): listed as "You changed this". Already there with no action seen (scripts loaded after):
// listed as "Already answered on the form, please check". The list is the authorization question, the radio is the sponsorship question.
const WEXTRA = ["Not sure", "I do not know", "Prefer not to say", "Not applicable", "None of the above"];
const WLEGAL = { list: { label: "legally authorized" }, rad: { label: "require sponsorship" } };
const wdProfile = { ...PROFILE, authorized: "Yes", sponsor: "Yes" };
// (only the question under test gets the extra answers: a list or radios with other answers than Yes / No is never filled by the
// extension, so the other question stays an ordinary filled one and tells when the step is done)
async function wdStep3(page, kind = "list") {
  await page.waitForTimeout(300); await next(page); await page.waitForTimeout(300); await next(page);
  await page.evaluate(([extra, kind]) => {
    if (kind === "list") document.querySelector('[data-automation-id="q-auth"]').dataset.options = ["Yes", "No", ...extra].join("|");
    else if (kind === "rad") {
      const fs = document.querySelector('input[name="q-sp"]').closest("fieldset");
      for (const t of extra) { const l = document.createElement("label"); l.innerHTML = `<input type="radio" name="q-sp" value="${t}"> ${t}`; fs.appendChild(l); }
    }
  }, [WEXTRA, kind]);
}
for (const kind of Object.keys(WLEGAL)) for (const txt of WEXTRA) {
  const done = (page) => page.waitForFunction(() => document.querySelector('[data-automation-id="q-auth"]')?.textContent !== "Select One" && document.querySelector('input[name="q-sp"]:checked') && /Fields filled: \d+/.test([...document.querySelectorAll("div")].find((d) => d.shadowRoot)?.shadowRoot.textContent ?? ""), null, { timeout: 15000 })
    .catch(async (e) => { throw new Error(`${e.message}\npanel: ${await panelText(page)}\nauth: ${await page.$eval('[data-automation-id="q-auth"]', (b) => b.textContent)} sp: ${await page.evaluate(() => document.querySelector('input[name="q-sp"]:checked')?.value)}`); });
  const holds = (page) => page.evaluate((kind) => (kind === "list" ? document.querySelector('[data-automation-id="q-auth"]').textContent : document.querySelector('input[name="q-sp"]:checked')?.value), kind);
  test(`Workday legal ${kind} / the person chose "${txt}" before the pack came: kept, listed as "You changed this", never turned into the profile's answer`, { skip, timeout: 90000 }, async () => {
    const page = await open({ profile: wdProfile, pre: "window.__getDelay=2500;" });
    await wdStep3(page, kind);
    if (kind === "list") { await page.click('[data-automation-id="q-auth"]'); await page.click(`[role="option"]:text-is("${txt}")`); }
    else await page.click(`input[name="q-sp"][value="${txt}"]`);
    await done(page);
    assert.equal(await holds(page), txt);
    const t = await panelText(page);
    assert.ok(t.includes(`You changed this: ${txt}`), t);
    assert.ok(new RegExp(`${WLEGAL[kind].label}[^]*You changed this: ${txt}`).test(t), "listed under that question");
    await page.close();
  });
  test(`Workday legal ${kind} / "${txt}" already on the form with no action of the person seen: kept, listed as "Already answered on the form, please check"`, { skip, timeout: 90000 }, async () => {
    const page = await open({ profile: wdProfile, lateScripts: true });
    await wdStep3(page, kind);
    await page.evaluate(([kind, txt]) => {
      if (kind === "list") document.querySelector('[data-automation-id="q-auth"]').textContent = txt;
      else document.querySelector(`input[name="q-sp"][value="${txt}"]`).checked = true;
    }, [kind, txt]);
    await inject(page);
    await done(page);
    assert.equal(await holds(page), txt);
    const t = await panelText(page);
    assert.match(t, /Already on the form, please check: 1/, t);
    // (the list still has Yes / No for the profile to settle; the radio has other answers too, so the profile has no answer for it: only the form's value)
    assert.ok(t.includes(kind === "list" ? `On the form: ${txt} · Your profile: Yes` : `On the form: ${txt}`), t);
    if (kind === "rad") assert.ok(!/sponsorship[^]*Your profile/.test(t.split("Already on the form, please check: 1")[1] || ""), t);
    assert.ok(!t.includes("You changed this"), t);
    const g = await wdGroups(page);
    const key = kind === "list" ? "legally authorized" : "will you now or in the future require sponsorship";      // (the fixture has another sponsorship question, "Do you require sponsorship?")
    const where = g.filter((x) => x.rows.some((r) => r.toLowerCase().includes(key)));
    assert.equal(where.length, 1, `the row is in one group only: ${JSON.stringify(g)}`);
    assert.match(where[0].head, /^Already on the form, please check: 1$/);
    assert.equal(where[0].rows.filter((r) => r.toLowerCase().includes(key)).length, 1, "listed once");
    assert.deepEqual(await wdMark(page, kind === "list" ? "q-auth" : "q-sp"), { kind: "check", label: "Already answered, please check" }, "yellow mark on the page");
    await page.close();
  });
}
test("Workday legal: a question that already holds the very answer of the profile is listed yellow among the ones from the profile, like the other systems", { skip, timeout: 90000 }, async () => {
  const page = await open({ profile: wdProfile, lateScripts: true });
  await wdStep3(page, "none");
  await page.evaluate(() => { document.querySelector('[data-automation-id="q-auth"]').textContent = "Yes"; });      // (the form already says Yes, before the extension is there)
  await inject(page);
  await page.waitForFunction(() => /Fields filled: \d+/.test([...document.querySelectorAll("div")].find((d) => d.shadowRoot)?.shadowRoot.textContent ?? ""), null, { timeout: 20000 });
  const g = await wdGroups(page);
  const where = g.filter((x) => x.rows.some((r) => /legally authorized/.test(r)));
  assert.equal(where.length, 1, `the row is in one group only: ${JSON.stringify(g)}`);
  assert.match(where[0].head, /Answered for you, check before you submit/);
  assert.equal(where[0].rows.filter((r) => /legally authorized/.test(r)).length, 1, "listed once");
  assert.ok(!g.some((x) => /Already on the form/.test(x.head)), "no group of 'already on the form'");
  assert.deepEqual(await wdMark(page, "q-auth"), { kind: "check", label: "From your profile, please check" }, "the yellow mark, with the 'from your profile' word");
  await page.close();
});
// A voluntary question (Gender) the person answers themselves is listed under "changed by you" with "You changed this: <value>", like the
// other systems: whether they answered before the pack came, or after the extension listed it as theirs to answer.
for (const when of ["before", "after"]) {
  test(`Workday voluntary / ${when}: Gender chosen by the person is listed under "changed by you", the mark is taken off`, { skip, timeout: 90000 }, async () => {
    const page = await open({ profile: wdProfile, pre: when === "before" ? "window.__getDelay=2500;" : "" });
    await page.waitForTimeout(300); await next(page); await page.waitForTimeout(300); await next(page);
    const pick = async () => { await page.click('[data-automation-id="q-gender"]'); await page.click('[role="option"]:text-is("Female")'); };
    if (when === "before") await pick();
    await page.waitForFunction(() => /Fields filled: \d+/.test([...document.querySelectorAll("div")].find((d) => d.shadowRoot)?.shadowRoot.textContent ?? "") && document.querySelector('[data-automation-id="q-auth"]')?.textContent === "Yes", null, { timeout: 30000 });
    if (when === "after") {
      await page.waitForFunction(() => document.querySelector('[data-automation-id="q-gender"]')?.closest("[data-jh]")?.getAttribute("data-jh") === "voluntary", null, { timeout: 15000 });
      assert.equal(await page.$eval('[data-automation-id="q-gender"]', (e) => e.closest("[data-jh]")?.getAttribute("data-jh")), "voluntary", "first listed as theirs to answer");
      await pick();
      await page.waitForTimeout(800);
    }
    const g = await wdGroups(page);
    const where = g.filter((x) => x.rows.some((r) => /^Gender/.test(r)));
    assert.equal(where.length, 1, `Gender in one group only: ${JSON.stringify(g)}`);
    assert.match(where[0].head, /Changed by you/);
    assert.ok(where[0].rows.some((r) => /^Gender: You changed this: Female$/.test(r)), JSON.stringify(where[0]));
    assert.equal(await page.$eval('[data-automation-id="q-gender"]', (e) => e.closest("[data-jh]")?.getAttribute("data-jh") ?? null), null, "no mark of ours on it");
    assert.equal(await page.$eval('[data-automation-id="q-gender"]', (e) => e.textContent), "Female");
    await page.close();
  });
}
test("Workday legal: a question already on the form with no profile answer shows only the form's value", { skip, timeout: 90000 }, async () => {
  const page = await open({ profile: { ...wdProfile, sponsor: "" }, lateScripts: true });
  await wdStep3(page, "none");
  await page.evaluate(() => { document.querySelector('input[name="q-sp"][value="Yes"]').checked = true; });
  await inject(page);
  await page.waitForFunction(() => /Fields filled: \d+/.test([...document.querySelectorAll("div")].find((d) => d.shadowRoot)?.shadowRoot.textContent ?? ""), null, { timeout: 20000 });
  const t = await panelText(page);
  assert.match(t, /Already on the form, please check: 1[^]*require sponsorship[^]*: On the form: Yes/, t);
  assert.ok(!/Your profile/.test(t), t);
  await page.close();
});
// The same thing in another form is the same: a phone number with other brackets, an e-mail in other case. Kept as typed, not listed.
// A different phone number, or a different name that only contains the profile's, is the person's: listed.
for (const [what, id, typed, listed] of [["phone number", "phone-number", "(555) 123-4567", false], ["e-mail", "email", "ALEX@Example.com", false],
  ["phone number", "phone-number", "(555) 123-9999", true], ["e-mail", "email", "alexander@example.com", true]]) {
  test(`Workday text: the person typed ${listed ? "another" : "the same"} ${what} (${typed}) before the pack came: ${listed ? "kept, listed as theirs" : "kept as typed, not listed"}`, { skip, timeout: 90000 }, async () => {
    const page = await open({ pre: "window.__getDelay=2500;" });
    const sel = `[data-automation-id="${id}"]`;
    await page.click(sel); await page.keyboard.type(typed);
    await page.waitForFunction(() => /Fields filled: \d+/.test([...document.querySelectorAll("div")].find((d) => d.shadowRoot)?.shadowRoot.textContent ?? "") && document.querySelector('[data-automation-id="addressSection_addressLine1"]')?.value, null, { timeout: 30000 });
    assert.equal(await val(page, id), typed, "what the person typed is as they left it");
    const t = await panelText(page);
    if (listed) assert.ok(t.includes(`You changed this: ${typed}`), t); else assert.ok(!t.includes("You changed this"), t);
    await page.close();
  });
}
test("Workday legal: a list that still says 'Please select' or 'Choose' is empty and is filled as usual", { skip, timeout: 90000 }, async () => {
  for (const ph of ["Please select", "Choose"]) {
    const page = await open({ profile: wdProfile, lateScripts: true });
    await wdStep3(page, "none");
    await page.evaluate((ph) => { document.querySelector('[data-automation-id="q-auth"]').textContent = ph; }, ph);
    await inject(page);
    await page.waitForFunction(() => document.querySelector('[data-automation-id="q-auth"]')?.textContent === "Yes", null, { timeout: 15000 })
      .catch(async (e) => { throw new Error(`${ph}: ${e.message}\nlist says: ${await page.$eval('[data-automation-id="q-auth"]', (b) => b.textContent)}\npanel: ${(await panelText(page)).slice(-500)}`); });
    await page.close();
  }
});

test("no request left this computer", { skip }, () => {
  assert.deepEqual(leaks, []);
});
