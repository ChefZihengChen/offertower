// The "hands-off" parts of the browser extension (extension/): the three kinds of mark and the panel's groups, a CAPTCHA
// only when a person can see it, the work-authorization wording table, and the batch (several forms opened at once).
//   1. the page side (fill.js + ats.js) on made-up forms in headless Chromium with no network, the extension's messages
//      going to a stub;
//   2. the background's rules for a batch (background.js), run with a stand-in for Chrome's API;
//   3. the real extension loaded into Chromium by Playwright, opening several made-up forms at once;
//   4. the real extension in a Chromium started on its own (no Playwright launch, no focus emulation: Playwright shows
//      every page as visible, so it cannot see how a background tab is slowed) and only read over the DevTools protocol.
// Throughout: Submit, the agreement and a CAPTCHA are never clicked, a company's page never gets another's pack, and
// nothing leaves this computer: every host name except 127.0.0.1 / localhost does not resolve (the hiring system's name
// is mapped to a local server), and the last test checks that no request went anywhere else.
// Skipped parts need Playwright and its Chromium. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import os from "node:os";
import http from "node:http";
import https from "node:https";
import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { i18nStub, DICT, langOf } from "./fixtures/i18n-stub.mjs";

// (defined first: a test run on its own, picked by name, may reach them before the rest of the file has been read)
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// (a start-up error, such as the debugging port not yet answering, is not a failure: it is tried again until the time is up)
const until = async (fn, ms, what) => { const end = Date.now() + ms; for (;;) { let v = null; try { v = await fn(); } catch { /* not up yet */ } if (v) return v; assert.ok(Date.now() < end, what); await wait(300); } };

const ROOT = path.join(import.meta.dirname, "..", "..");
const FIX = path.join(import.meta.dirname, "fixtures", "extension");
const read = (f) => fs.readFileSync(path.join(ROOT, "extension", f), "utf8");
const SCRIPTS = ["i18n.js", "fill.js", "ats.js"].map(read);
const LOCALES = Object.fromEntries(["en", "zh_CN"].map((l) => [l, JSON.parse(read(`_locales/${l}/messages.json`))]));
const PDF = Buffer.from("%PDF-1.4\n%made-up\n").toString("base64");
const NO_NET = "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1";
// Every browser this file starts: no window, a throw-away profile folder, and never the system's keychain (no password
// prompt on the user's screen). The test "browser flags" below fails when a start leaves one of these out.
const SAFE = ["--use-mock-keychain", "--password-store=basic"];

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { /* not installed */ }
let browser = null;
if (chromium) { try { browser = await chromium.launch({ headless: true, args: [NO_NET, ...SAFE] }); } catch { browser = null; } }
const skip = browser ? false : "Playwright with Chromium is not installed";
test.after(() => browser?.close());
const leaks = [];     // requests that were answered although they were not a fixture page itself

// ---- 1. the page side ------------------------------------------------------------------------------------------------
const QS = [
  { id: "first_name", label: "First Name", kind: "auto", value: "Alex", required: true },
  { id: "last_name", label: "Last Name", kind: "auto", value: "Sample", required: true },
  { id: "email", label: "Email", kind: "auto", value: "alex@example.com", required: true },
  { id: "resume", label: "Resume/CV", kind: "resume", required: true },
  { id: "location", label: "Location (City)", kind: "auto", type: "location", value: "Seattle, WA", required: true },
  { id: "q_auth", label: "Are you legally authorized to work in the United States?", kind: "profile", check: "legal", value: "Yes", required: true },
  { id: "q_sp", label: "Will you now or in the future require sponsorship?", kind: "profile", check: "legal", value: "Yes", required: true },
  { id: "q_odd", label: "Are you eligible to work in the US?", kind: "profile", check: "legal", value: "Yes", required: true },
  { id: "gender", label: "Gender", kind: "profile", check: "voluntary", value: "Decline To Self Identify" },
  { id: "race", label: "Race", kind: "profile", check: "voluntary", value: "Decline To Self Identify" },
  { id: "veteran", label: "Veteran Status", kind: "profile", check: "voluntary", value: "I don't wish to answer" },
  { id: "hispanic", label: "Are you Hispanic/Latino?", kind: "user", section: "EEO", required: true },
  { id: "orientation", label: "Sexual orientation", kind: "user", section: "EEO", required: false },
  { id: "q_why", label: "Why do you want to work here?", kind: "user", required: true },
  { id: "consent", label: "I agree to the privacy policy and terms", kind: "consent" },
];
const KEY = "greenhouse:acme:123";
const PAGE = "https://job-boards.greenhouse.io/acme/jobs/123";

/** Open the hands-off form at url (a query says which CAPTCHA the page shows), run the extension's page scripts with a
 *  stub for its messages, and wait for the "filled" report. */
async function run({ query = "", questions = QS, locale = "en", extra = {}, revokeAfter = null, closedJob = false, viewport = null, wait = true } = {}) {
  const url = PAGE + query;
  const page = await browser.newPage(viewport ? { viewport } : {});
  page.on("requestfinished", (r) => { if (r.url() !== url) leaks.push(r.url()); });
  await page.route("**/*", (r) => (r.request().url() === url
    ? r.fulfill({ contentType: "text/html", body: fs.readFileSync(path.join(FIX, "handsoff-greenhouse.html"), "utf8") })
    : r.abort()));
  await page.addInitScript(([pack, messages]) => {
    window.__sent = [];
    const i18n = { getMessage: (k, subs = []) => (messages[k] ? messages[k].message.replace(/\$(\d)/g, (_, i) => subs[i - 1] ?? "") : "") };
    // what the background says to a page: window.__emit({ type: "revoked" }) plays it
    window.__ls = [];
    const onMessage = { addListener: (f) => { window.__ls.push(f); window.__emit = (m) => window.__ls.forEach((g) => g(m)); } };
    // the background's answers to "get" and "confirm" (does the user still allow filling?): queues the test fills, then the default
    window.__q = { get: [...(pack.__get || [])], confirm: [...(pack.__confirm || [])], recheck: [...(pack.__recheck || [])] };
    if (pack.__hidden) { window.__vis = "hidden"; Object.defineProperty(document, "visibilityState", { get: () => window.__vis, configurable: true }); }
    const runtime = { lastError: null, getManifest: () => ({ version: "test" }), onMessage,
      sendMessage(m, cb) { window.__sent.push(m);
        // the background tells the page "revoked" while the pack is still on its way, and then hands the pack over anyway
        if (m.type === "get" && pack.__revokeDuringGet && window.__emit) window.__emit({ type: "revoked" });
        // (window.__down, set by a test after the first pause: the app is not back; it answers again after __blockGets more asks for the pack)
        if (m.type === "get" && window.__down) { if (window.__blockGets > 0) { window.__blockGets--; return cb({ blocked: "unconfirmed" }); } window.__down = false; }
        // (pack.__recheckDelay: the real app takes some time to answer "may I still fill?"; this is that time in ms)
        if (m.type === "recheck" && pack.__recheckDelay) { const cb0 = cb, t0 = performance.now(); (window.__rt = window.__rt || []).push(t0); cb = (r) => setTimeout(() => cb0(r), pack.__recheckDelay); }
        if (m.type === "recheck" && window.__down) return cb({ blocked: "unconfirmed" });
        if (m.type === "get" && window.__q.get.length) return cb(window.__q.get.shift()); if (m.type === "confirm") return cb(window.__q.confirm.length ? window.__q.confirm.shift() : { ok: true });
        // "recheck" (still allowed, between fields): the queued answers, then ok. The pack is handed over as a copy, as Chrome does.
        // (pack.__revokeOnTyped: a selector; once that box has something typed in it, the app says revoked, however many answers are queued)
        if (m.type === "recheck" && pack.__revokeOnTyped && document.querySelector(pack.__revokeOnTyped)?.value) return cb({ blocked: "revoked" });
        // (pack.__afterResume: the queued answers are for after the resume is in; before that the answer is ok, so a test does not depend on how many times the page asks while it waits)
        if (m.type === "recheck" && pack.__afterResume && ![...document.querySelectorAll("input[type=file]")].some((i) => i.files.length)) return cb({ ok: true });
        if (m.type === "recheck") return cb(window.__q.recheck.length ? window.__q.recheck.shift() : { ok: true });
        cb(m.type === "get" ? structuredClone(pack) : m.type === "last" ? null : m.type === "batch-info" ? (window.__gone && pack.__info2 ? pack.__info2 : pack.__info) : m.type === "batch-next" ? (pack.__nextReply || { ok: true }) : { ok: true }); if (m.type === "batch-next") window.__gone = true; } };
    Object.defineProperty(window, "chrome", { value: { runtime, i18n }, configurable: true });
  }, [{ key: KEY, pdf: PDF, file_name: "Resume.pdf", profile_url: "http://127.0.0.1:3450/settings#form-answers", questions, ...extra }, LOCALES[locale]]);
  await page.addInitScript(i18nStub, { dict: DICT, lang: langOf(locale) });   // (the page's language, as site.js would have written it down)
  await page.goto(url);
  const before = await page.evaluate(() => document.body.querySelectorAll("*").length);
  // a job that has been taken down: the page has no application form
  if (closedJob) await page.evaluate(() => { document.body.innerHTML = "<p>This job is no longer available.</p>"; });
  for (const s of SCRIPTS) await page.addScriptTag({ content: s });
  if (closedJob) {
    await page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && /No application form|没在这一页找到申请表/.test(d.shadowRoot.textContent)), null, { timeout: 25000 });
    await page.waitForTimeout(300);
    return { page, report: null, before };
  }
  if (revokeAfter != null) {
    // the app was told to stop filling while the form is being filled: nothing more is filled, nothing is reported
    await page.waitForTimeout(revokeAfter);
    await page.evaluate(() => window.__emit({ type: "revoked" }));
    return { page, report: null, before };
  }
  if (!wait) return { page, report: null, before };
  await page.waitForFunction(() => window.__sent.some((m) => m.type === "filled"), null, { timeout: 25000 });
  const report = await page.evaluate(() => window.__sent.find((m) => m.type === "filled").data);
  return { page, report, before };
}
const panel = (page) => page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot)?.shadowRoot.textContent.replace(/\s+/g, " ") ?? "");
const mark = (page, sel) => page.$eval(sel, (e) => e.closest("[data-jh]")?.getAttribute("data-jh") ?? null);
const style = (page, sel, pseudo = null) => page.$eval(sel, (e, p) => {
  const b = e.closest("[data-jh]"), c = getComputedStyle(b, p);
  return p ? { content: c.content, position: c.position } : { style: c.outlineStyle, width: c.outlineWidth, color: c.outlineColor };
}, pseudo);

test("the words in the panel: a required question with no option is 'answer this yourself', a signature or date is 'sign and date this yourself', a real clause keeps 'read and decide'", { skip }, async () => {
  const J = loadFill();
  for (const l of ["Signature", "Please sign here", "Date", "Today's date", "Initials", "Type your full name to sign", "Name (please print)", "Date signed", "mm/dd/yyyy", "Legal name (type to sign)", "Full legal name (type to sign)", "Sign here", "E-signature"]) assert.equal(J.isSignature(l), true, l);
  for (const l of ["I agree to the privacy policy and terms", "I consent to being contacted by text message", "I certify that the information is true", "I acknowledge the terms", "Full name", "Start date", "Gender"]) assert.equal(J.isSignature(l), false, l);
  assert.equal(LOCALES.en.tagVoluntaryReq.message, "Required: please answer this yourself");
  assert.equal(LOCALES.zh_CN.tagVoluntaryReq.message, "必填，要你自己答");
  assert.equal(LOCALES.en.tagSign.message, "Please sign and date this yourself");
  assert.equal(LOCALES.zh_CN.tagSign.message, "签名和日期请你本人填");
  assert.equal(LOCALES.en.tagConsent.message, "Terms: read and decide");
  assert.equal(LOCALES.zh_CN.tagConsent.message, "条款，读后自己决定");
  const { page } = await run();
  const text = await panel(page);
  assert.match(text, /Required: please answer this yourself/);
  assert.match(text, /Terms: read and decide/);
  assert.doesNotMatch(text, /no matching option: please choose/);
  await page.close();
});

test("three kinds of mark with a word on each: red solid, yellow double, grey dashed; the page's layout is not touched", { skip }, async () => {
  const { page, report, before } = await run();
  const want = { "#q_auth": "check", "#q_sp": "check", "#gender": "check", '[name="race"]': "check", "#veteran": "check",
    "#q_odd": "failed", "#hispanic": "voluntaryReq", "#q_why": "need", "#orientation": "voluntary", "#consent": "consent" };
  for (const [sel, kind] of Object.entries(want)) assert.equal(await mark(page, sel), kind, sel);
  // the question the page shows no matching option for is red, not yellow, and nothing was filled in it
  assert.equal(await page.$eval("#q_odd", (e) => e.value), "");
  // outlines: red solid 2px, yellow 4px double #b45309, grey dashed
  assert.deepEqual(await style(page, "#q_odd"), { style: "solid", width: "2px", color: "rgb(225, 29, 72)" });
  assert.deepEqual(await style(page, "#hispanic"), { style: "solid", width: "2px", color: "rgb(225, 29, 72)" }, "a required voluntary question with no matching option is red");
  assert.deepEqual(await style(page, "#q_auth"), { style: "double", width: "4px", color: "rgb(180, 83, 9)" });
  assert.deepEqual(await style(page, "#orientation"), { style: "dashed", width: "2px", color: "rgb(148, 163, 184)" });
  // each mark carries its word, drawn by the style sheet and floating at the box's corner
  assert.deepEqual(await style(page, "#q_auth", "::after"), { content: '"From your profile, please check"', position: "absolute" });
  assert.deepEqual(await style(page, "#q_why", "::after"), { content: '"Needs you"', position: "absolute" });
  assert.deepEqual(await style(page, "#consent", "::after"), { content: '"Your choice"', position: "absolute" });
  // nothing was added to the company's page, and the marks do not move anything
  assert.equal(await page.evaluate(() => document.body.querySelectorAll("*").length), before, "no element inserted into the page");
  assert.equal(await page.evaluate(() => !!document.querySelector("style[data-jh], link[data-jh]")), false);
  const sizes = () => page.evaluate(() => [document.documentElement.scrollHeight, ...[...document.querySelectorAll(".field-wrapper")].map((e) => { const r = e.getBoundingClientRect(); return [r.top, r.width, r.height].map(Math.round).join(","); })].join("|"));
  const marked = await sizes();
  await page.evaluate(() => document.querySelectorAll("[data-jh]").forEach((e) => { e.removeAttribute("data-jh"); e.removeAttribute("data-jh-label"); }));
  assert.equal(marked, await sizes(), "layout is the same with and without the marks");
  // the report: only counts and ids, only what really got filled; never an answer
  assert.equal(report.filled, 9);
  assert.equal(report.left, 3);
  assert.equal(report.check, 5);
  assert.deepEqual(report.failed, ["q_odd"]);
  assert.equal(JSON.stringify(report).includes("Decline"), false);
  assert.equal(JSON.stringify(await page.evaluate(() => window.__sent)).includes("Decline To Self"), false, "the values shown in the panel go nowhere");
  await page.close();
});

test("the panel is grouped red, yellow, grey; yellow shows what the page really shows; the profile link is shown only for a local address", { skip }, async () => {
  const { page } = await run();
  const text = await panel(page);
  const at = (s) => { const i = text.indexOf(s); assert.ok(i >= 0, s); return i; };
  assert.ok(at("Needs you: 3") < at("Answered for you, check before you submit: 5"));
  assert.ok(at("Answered for you, check before you submit: 5") < at("Your choice: 2"));
  assert.ok(at("Why do you want to work here?") < at("Answered for you, check before you submit: 5"));
  // the values are those on the page: a dropdown's shown value, the checked radio, the select's text
  for (const v of ["Yes", "Decline To Self Identify", "I don't wish to answer"]) at(v);
  assert.equal(await page.evaluate(() => document.querySelector("#q_auth").closest(".field-wrapper").querySelector(".select__single-value").textContent), "Yes");
  assert.equal(await page.$eval("#q_sp", (e) => e.selectedOptions[0].text), "Yes");
  assert.equal(await page.$eval('[name="race"]:checked', (e) => e.nextSibling.textContent.trim()), "Decline To Self Identify");
  // work authorization and sponsorship come before the voluntary questions in the yellow group
  assert.ok(at("legally authorized") < at("Gender"));
  assert.match(text, /Wrong answer\? Change it on this page/);
  const link = await page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelector("a.p")?.href);
  assert.equal(link, "http://127.0.0.1:3450/settings#form-answers");
  await page.close();
  // a profile address that is not the local app's is never made a link
  for (const bad of ["https://evil.example.com/profile", "javascript:alert(1)", "http://127.0.0.1.evil.example.com:3450/p"]) {
    const r = await run({ extra: { profile_url: bad } });
    assert.equal(await r.page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelector("a.p")), null, bad);
    await r.page.close();
  }
});

test("Chinese browser: the words on the marks and in the panel", { skip }, async () => {
  const { page } = await run({ locale: "zh_CN" });
  assert.equal((await style(page, "#q_auth", "::after")).content, '"按你的档案填的，请核对"');
  const text = await panel(page);
  assert.match(text, /要你处理 3 项/);
  assert.match(text, /替你答好的 5 项，提交前请核对/);
  assert.match(text, /由你决定 2 项/);
  assert.doesNotMatch(text, /\b(?:checkN|yoursN|labelCheck)\b/);
  await page.close();
});

test("Submit, the agreement and a CAPTCHA are never clicked or changed by the extension", { skip }, async () => {
  for (const query of ["", "?captcha=recaptcha", "?captcha=hcaptcha", "?captcha=turnstile"]) {
    const { page } = await run({ query });
    await page.waitForTimeout(1500);
    assert.deepEqual(await page.evaluate(() => window.__untrusted), [], query);
    assert.equal(await page.evaluate(() => window.__submitClicks || 0), 0);
    assert.equal(await page.evaluate(() => window.__submitted || 0), 0);
    assert.equal(await page.$eval("#consent", (e) => e.checked), false);
    await page.close();
  }
});

// ---- a CAPTCHA only when a person can see it -----------------------------------------------------------------------
const CAPTCHA_ROW = /CAPTCHAYou need to do this/;
test("a visible reCAPTCHA, hCaptcha or Turnstile is named in the panel and reported; an invisible one is not", { skip }, async () => {
  const cases = { "?captcha=recaptcha": "recaptcha", "?captcha=hcaptcha": "hcaptcha", "?captcha=turnstile": "turnstile",
    "": null, "?captcha=badge": null, "?captcha=hcaptcha-invisible": null, "?captcha=turnstile-invisible": null };
  for (const [query, kind] of Object.entries(cases)) {
    const { page, report } = await run({ query });
    await page.waitForTimeout(1200);
    const text = await panel(page);
    const sent = (await page.evaluate(() => window.__sent)).filter((m) => m.type === "captcha");
    if (kind) {
      assert.match(text, CAPTCHA_ROW, query);
      assert.match(text, /This page has a CAPTCHA\. Please complete it yourself; the extension does not touch it\./);
      assert.equal(report.captcha || sent.some((m) => m.on), true, query);
      // it sits last in the red group
      assert.ok(text.indexOf("CAPTCHAYou need") > text.indexOf("Why do you want to work here?"), query);
    } else {
      assert.doesNotMatch(text, /CAPTCHA/, query || "no captcha");
      assert.equal(report.captcha, false, query);
      assert.equal(sent.some((m) => m.on), false);
    }
    assert.deepEqual(await page.evaluate(() => window.__untrusted), [], "never touched");
    await page.close();
  }
});

test("a challenge that pops up after the user's own Submit is added to the panel, and still never clicked", { skip }, async () => {
  const { page } = await run({ query: "?popup=1&captcha=badge" });
  assert.doesNotMatch(await panel(page), /CAPTCHA/, "the badge alone says nothing");
  await page.click("#submit");                       // the user's own click
  await page.waitForFunction(() => window.__sent.some((m) => m.type === "captcha" && m.on), null, { timeout: 5000 });
  assert.match(await panel(page), CAPTCHA_ROW);
  assert.deepEqual(await page.evaluate(() => window.__untrusted), []);
  assert.equal(await page.evaluate(() => window.__submitClicks), 1, "only the user's one click");
  await page.close();
});

// ---- the panel in a batch: where this form is, and the way to the next one, always in view ---------------------------------
const INFO = { pos: 4, total: 5, next: { company: "Acme 5" }, left: 2, back: "http://127.0.0.1:3450/apply" };
const BATCH = { batch: { defer: false }, __info: INFO };
const foot = (page) => page.evaluate(() => {
  const root = [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot;
  const f = root.querySelector(".ft"), b = root.querySelector(".b"), r = f && f.getBoundingClientRect();
  return { text: f ? f.textContent.replace(/\s+/g, " ").trim() : null, bottom: r && Math.round(r.bottom), height: innerHeight, scrolls: b.scrollHeight > b.clientHeight + 4,
    title: root.querySelector(".ti").textContent, next: !!root.querySelector("[data-next]") };
});
test("a job taken down in a batch: the panel says it and still shows 'form 4 of 5' and the way to the next one", { skip }, async () => {
  const { page } = await run({ closedJob: true, extra: BATCH });
  const text = await panel(page);
  assert.match(text, /Open JobHunt · 4 of 5/);
  assert.match(text, /No application form on this page/);
  assert.equal((await foot(page)).next, true, "a way to the next form");
  assert.match((await foot(page)).text, /go to the next one/);
  await page.close();
  // not in a batch: the one sentence, as before
  const single = await run({ closedJob: true });
  assert.equal((await foot(single.page)).next, false);
  await single.page.close();
});

const OUT_LINK = (page) => page.evaluate(() => {
  const root = [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot;
  const a = root.querySelector(".ft a[href]");
  return a ? { href: a.getAttribute("href"), text: a.textContent.trim(), self: a.getAttribute("target") } : null;
});
test("the last form in a batch (or the others are all done) has no form: the panel still has a way out, back to To apply", { skip }, async () => {
  const last = { batch: { defer: false }, __info: { ...INFO, next: null, left: 0 } };
  const { page } = await run({ closedJob: true, extra: last });
  assert.match(await panel(page), /No application form on this page/);
  assert.deepEqual(await OUT_LINK(page), { href: "http://127.0.0.1:3450/apply", text: "Back to Ready to apply →", self: "_self" });
  assert.equal((await foot(page)).next, false);
  await page.close();
  // an address that is not this computer's is never a link
  const away = await run({ closedJob: true, extra: { batch: { defer: false }, __info: { ...INFO, next: null, back: "https://evil.example/apply" } } });
  assert.equal(await OUT_LINK(away.page), null);
  await away.page.close();
  // zh_CN
  const zh = await run({ closedJob: true, locale: "zh_CN", extra: last });
  assert.match((await OUT_LINK(zh.page)).text, /回到「等待投递」/);
  await zh.page.close();
});

test("'go to the next one' when the next form is gone by now: one click goes straight back to To apply", { skip }, async () => {
  const stale = { batch: { defer: false }, __info: INFO, __info2: { ...INFO, next: null, left: 0 }, __nextReply: { ok: false } };
  const { page } = await run({ closedJob: true, extra: stale });
  const asked = [];
  page.on("request", (r) => { if (r.isNavigationRequest()) asked.push(r.url()); });
  assert.equal((await foot(page)).next, true);
  await page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelector("[data-next]").click());
  await page.waitForTimeout(1500);
  assert.deepEqual(asked, ["http://127.0.0.1:3450/apply"], "one click, one trip to the list");
  await page.close();
});

test("no position data from the background: the panel shows no position at all, never 'undefined'", { skip }, async () => {
  for (const locale of ["en", "zh_CN"]) {
    for (const info of [{ next: { company: "Acme 5" }, left: 1, back: INFO.back }, { pos: 0, total: 0, next: null, back: INFO.back }, { pos: "x", total: null, next: null, back: INFO.back }]) {
      const { page } = await run({ closedJob: true, locale, extra: { batch: { defer: false }, __info: info } });
      const f = await foot(page);
      assert.equal(f.title, "Open JobHunt");
      assert.doesNotMatch(await panel(page) + f.text + f.title, /undefined|NaN|null/);
      await page.close();
    }
    const ok = await run({ locale, extra: { batch: { defer: false }, __info: { pos: 2, total: 3, next: null, back: INFO.back } } });
    assert.doesNotMatch(await panel(ok.page), /undefined/);
    assert.match((await foot(ok.page)).title, locale === "en" ? /2 of 3/ : /第 2 \/ 3 份/);
    await ok.page.close();
  }
});

test("many questions: the list scrolls by itself, the reminder and the way to the next form stay at the bottom of the panel, in view", { skip }, async () => {
  const many = [...QS, ...Array.from({ length: 30 }, (_, i) => ({ id: "more" + i, label: "An extra question number " + i, kind: "user", required: true }))];
  const { page } = await run({ questions: many, extra: BATCH, viewport: { width: 1280, height: 857 } });
  const f = await foot(page);
  assert.equal(f.scrolls, true, "the list is the part that scrolls");
  assert.ok(f.bottom <= f.height, `the bottom of the panel is inside the window: ${f.bottom} / ${f.height}`);
  assert.match(f.text, /check|Submit/i, "the reminder is in the footer");
  assert.equal(f.next, true);
  assert.match(f.title, /4 of 5/);
  await page.close();
});

// ---- the user took the fill permission away ----------------------------------------------------------------------------
const REVOKED = { en: "You changed what you allow, so the extension no longer fills this form. If you submit it, press \"I applied\" in Open JobHunt.",
  zh_CN: "你改了「投递授权」，插件不再填这张表。如果你提交了，回网页点「我已投」。" };
const PARTLY = { en: "This form is only partly filled in.", zh_CN: "这张表只填了一部分。" };
test("revoked while a form is being filled: it stops at once, reports nothing, and the panel says so", { skip }, async () => {
  for (const locale of ["en", "zh_CN"]) {
    const { page } = await run({ revokeAfter: 1500, locale });
    await page.waitForTimeout(4000);
    const sent = (await page.evaluate(() => window.__sent)).map((m) => m.type);
    assert.equal(sent.includes("filled"), false, "no report of a fill that was stopped");
    assert.equal(await page.$eval("#email", (e) => e.value), "", "nothing typed after the stop");
    assert.equal(await page.$eval("#last_name", (e) => e.value), "");
    assert.equal(await page.evaluate(() => document.querySelectorAll("[data-jh]").length), 0, "no mark either");
    assert.ok((await panel(page)).includes(REVOKED[locale]), locale);
    assert.ok((await panel(page)).includes(PARTLY[locale]), "some of it was filled: it says only part");
    await page.close();
  }
  // stopped before anything was filled, or after all of it: no "only partly" sentence
  const early = await run({ revokeAfter: 50 });
  await early.page.waitForTimeout(1500);
  assert.ok((await panel(early.page)).includes(REVOKED.en));
  assert.equal((await panel(early.page)).includes(PARTLY.en), false, "nothing was filled yet");
  await early.page.close();
});

test("revoked after the form was filled: a success page is not recorded as applied, and the panel says so", { skip }, async () => {
  const { page } = await run({ query: "?success=1" });
  await page.evaluate(() => window.__emit({ type: "revoked" }));
  assert.ok((await panel(page)).includes(REVOKED.en));
  assert.equal((await panel(page)).includes(PARTLY.en), false, "the form was filled in full: no 'only partly'");
  assert.doesNotMatch(await panel(page), /Fields filled: \d+/, "the old result is gone from the panel");
  await page.click("#submit");                       // the user's own click: the success text shows
  await page.waitForTimeout(3000);
  const types = (await page.evaluate(() => window.__sent)).map((m) => m.type);
  assert.equal(types.includes("applied"), false, "the application is not recorded by the extension any more");
  assert.match(await panel(page), /press "I applied" in Open JobHunt/);
  await page.close();
});

// ---- the sponsorship wording table (Workday's rules; the other systems get theirs from the app) -------------------------
function loadFill() {
  const ctx = { setTimeout, Event: class {}, HTMLInputElement: class {}, HTMLTextAreaElement: class {}, HTMLSelectElement: class {} };
  ctx.globalThis = ctx;
  vm.runInNewContext(read("fill.js"), ctx);
  return ctx.__jh;
}
test("work authorization and sponsorship: the plain wording gets the profile's answer; any wording that can flip the meaning gets none", () => {
  const J = loadFill();
  const needs = { authorized: "Yes", sponsor: "Yes" }, free = { authorized: "Yes", sponsor: "No" };
  const A = (label, P) => { const r = J.legalWant(label, P); return r === null ? "not ours" : r.answer; };
  // the plain wording
  assert.equal(A("Are you legally authorized to work in the United States?*", needs), "Yes");
  assert.equal(A("Are you authorized to work in the U.S.?", needs), "Yes");
  assert.equal(A("Will you now or in the future require sponsorship for employment visa status (e.g. H-1B)?*", needs), "Yes");
  assert.equal(A("Will you now or in the future require sponsorship for employment visa status (e.g. H-1B)?*", free), "No");
  assert.equal(A("Do you currently require visa sponsorship?", needs), null);   // "now" only: the profile says now or later, so only "never" settles it
  assert.equal(A("Do you currently require visa sponsorship?", free), "No");
  assert.equal(A("Do you have the right to work in the US?", needs), "Yes");
  // the same words turned round: the opposite of the sponsorship answer, never the sponsorship answer itself
  for (const turned of [
    "Are you authorized to work in the US without sponsorship?",
    "Are you legally authorized to work in the United States without requiring sponsorship?",
    "Can you work in the U.S. without visa sponsorship now or in the future?",
  ]) {
    assert.ok([null, "No"].includes(A(turned, needs)), `${turned} / needs sponsorship`);
    assert.ok([null, "Yes"].includes(A(turned, free)), `${turned} / needs none`);
  }
  // wording that can flip the meaning, or asks two things: no answer
  for (const flipped of [
    "Do you not require sponsorship?",
    "Will you not need visa sponsorship?",
    "Are you legally authorized to work in the US and not require sponsorship?",
    "Are you authorized to work in the US for any employer?",
    "Are you legally authorized to work in the United States on an unrestricted basis?",
    "Do you have permanent work authorization in the US?",
    "Are you authorized to work in the US unless you need sponsorship?",
    "Are you authorized to work in the US and will you need sponsorship?",
    "What is your current visa status?",
    "Are you authorized to work in the US with no restrictions?",
    "Are you legally authorized to work in the US indefinitely?",
    "Aren't you authorized to work in the US?",
  ]) {
    for (const P of [needs, free]) assert.equal(A(flipped, P), null, `${flipped} / ${P.sponsor}`);
  }
  // not a work-authorization question at all
  assert.equal(J.legalWant("Are you at least 18 years of age?", needs), null);
  assert.equal(J.legalWant("是否需要签证担保", needs), null, "the Chinese wording is not in the rules: left alone");
  assert.equal(J.legalWant("Gender", needs), null);
  // no Yes or No in the profile: no answer
  assert.equal(A("Are you legally authorized to work in the United States?", { authorized: "unknown", sponsor: "" }), null);
});

// "authorized to work without sponsorship" is Yes only when the person may work at all (authorized Yes, or a status with no end date)
// AND needs no sponsorship; a profile that cannot say they may work (an F-1 student before the CPT / OPT is approved, "other", nothing)
// leaves it empty; a profile that contradicts itself (green card or citizen, but needs sponsorship) leaves it empty, never No.
test("work authorization without sponsorship: Yes only with the right to work too; a contradicting profile gets no answer", () => {
  const J = loadFill();
  const A = (label, P) => { const r = J.legalWant(label, P); return r === null ? "not ours" : r.answer; };
  for (const q of ["Are you authorized to work in the US without sponsorship?", "Can you work in the U.S. without sponsorship?", "I do not need sponsorship"]) {
    assert.equal(A(q, { authorized: "Yes", sponsor: "No" }), "Yes", `${q} / may work, needs none`);
    assert.equal(A(q, { authorized: "", sponsor: "No" }), null, `${q} / cannot say they may work`);
    assert.equal(A(q, { authorized: "No", sponsor: "No" }), null, `${q} / may not work`);
    assert.equal(A(q, { sponsor: "No" }), null, `${q} / nothing on authorization`);
    assert.equal(A(q, { authorized: "", sponsor: "No", free: false }), null, `${q} / free false`);
    assert.equal(A(q, { authorized: "Yes", sponsor: "" }), null, `${q} / authorized but sponsorship not answered`);
    assert.equal(A(q, { authorized: "", sponsor: "No", free: true }), "Yes", `${q} / a status with no end date, needs none`);
    assert.equal(A(q, { authorized: "", sponsor: "", free: true }), "Yes", `${q} / a status with no end date, sponsorship not answered`);
    assert.equal(A(q, { authorized: "Yes", sponsor: "Yes" }), "No", `${q} / the No path is as before`);
    assert.equal(A(q, { authorized: "Yes", sponsor: "Yes", free: true }), null, `${q} / free but needs sponsorship: contradiction`);
    assert.equal(A(q, { authorized: "", sponsor: "Yes", free: true }), null, `${q} / free but needs sponsorship (no authorization): contradiction`);
  }
});

// What counts as the same text: a phone number with a different country code only for +1 or none written; an e-mail by case only (a dot
// is part of the name); a web address by scheme, "www." and the last slash only (a hyphen is part of the name).
test("sameText: the same phone, e-mail and web address in another form are the same; nothing looser", () => {
  const J = loadFill();
  const S = (a, b) => J.sameText(a, b);
  assert.equal(S("(555) 123-4567", "+1 555 123 4567"), true);
  assert.equal(S("+1 (555) 123-4567", "5551234567"), true);
  assert.equal(S("555-123-4567", "555 123 4567"), true);
  assert.equal(S("+44 555 123 4567", "555 123 4567"), false, "+44 is not the same number as the plain digits");
  assert.equal(S("+44 20 7946 0958", "020 7946 0958"), false);
  assert.equal(S("+44 555 123 4567", "+1 555 123 4567"), false);
  assert.equal(S("+44 20 7946 0958", "+44 (20) 7946-0958"), true);
  assert.equal(S("555-123-9999", "555-123-4567"), false);
  assert.equal(S("ALEX@Example.com", "alex@example.com"), true);
  assert.equal(S("mei.tan@example.edu", "meitan@example.edu"), false, "a dot is part of an e-mail name");
  assert.equal(S("alex@example.com", "alex@example.org"), false);
  assert.equal(S("https://example.com/in/alex/", "example.com/in/alex"), true);
  assert.equal(S("https://www.example.com/in/alex", "http://example.com/in/alex/"), true);
  assert.equal(S("example.com/in/al-ex", "example.com/in/alex"), false, "a hyphen is part of a web address");
  assert.equal(S("example.com/in/Alex", "example.com/in/alex"), true);
  assert.equal(S("Alexander", "Alex"), false);
  assert.equal(S("Alex  Sample", "alex sample"), true);
});

// The table shared with the web app (fixtures/legal-questions.json): each row is a question and, for a person who needs
// sponsorship and one who does not, the right answer ("" = must stay empty). The extension must answer rightly or leave
// empty, never the opposite; and where the web app's classify and the extension both answer, they must say the same.
const F = await import("../src/lib/form.ts");
const TABLE = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures", "legal-questions.json"), "utf8"));
const PEOPLE = [
  ["need_sponsor", { authorized: "Yes", sponsor: "Yes", status: "f1_opt" }, F.knownOf({ visa_status: "f1_opt", needs_sponsor: true, resume_header: {} }, { degree: "", grad: "", salary: "", authorized: "Yes", sponsor: "Yes" })],
  ["no_sponsor", { authorized: "Yes", sponsor: "No", status: "citizen", free: true }, F.knownOf({ visa_status: "citizen", needs_sponsor: false, resume_header: {} }, { degree: "", grad: "", salary: "", authorized: "Yes", sponsor: "No" })],
];
const webAnswer = (row, k) => {
  const options = row.options ?? ["Yes", "No"];
  const q = F.classify([{ id: "q1", label: row.label, type: options.length ? "select" : "text", required: true, options, section: row.section ?? "", description: row.description ?? "" }], k, { country: "US", company: row.company })[0];
  if (q.kind !== "profile" || !q.value) return "";
  const v = q.value.toLowerCase();
  return v.startsWith("yes") ? "Yes" : v.startsWith("no") ? "No" : `?${q.value}`;
};
test("the shared table of legal questions: the extension answers rightly or leaves empty, never the opposite; with the web app it never disagrees", (t) => {
  const J = loadFill();
  assert.ok(TABLE.length >= 150);
  const count = { right: 0, empty: 0, wrong: 0, both: 0 };
  const wrong = [], differ = [];
  for (const row of TABLE) for (const [who, P, K] of PEOPLE) {
    const r = J.legalWant(row.label, P, { options: row.options, description: row.description, section: row.section, company: row.company });
    const got = r && (r.answer === "Yes" || r.answer === "No") ? r.answer : "";
    const want = row.expect[who];
    if (got === "") count.empty++;
    else if (got === want) count.right++;
    else { count.wrong++; wrong.push(`${who}: "${row.label}" ${JSON.stringify(row.options ?? "")} -> ${got}, right is ${want || "empty"}`); }
    const web = webAnswer(row, K);
    if (got && web) { count.both++; if (got !== web) differ.push(`${who}: "${row.label}" extension ${got}, web ${web}`); }
  }
  t.diagnostic(`rows ${TABLE.length} x 2 people: right ${count.right}, empty ${count.empty}, opposite ${count.wrong}; both answered ${count.both}, disagreed ${differ.length}`);
  assert.deepEqual(wrong, [], wrong.join("\n"));
  assert.deepEqual(differ, [], differ.join("\n"));
  assert.ok(count.right >= 70,`it still answers the plain questions: ${count.right}`);
});

test("section titles: for every row of the table that has one, the extension answers exactly when the web app does (the right ones answered, the narrowing ones empty)", (t) => {
  const J = loadFill();
  const rows = TABLE.filter((r) => r.section);
  assert.ok(rows.length >= 40, `the table has ${rows.length} rows with a section`);
  const off = [];
  for (const row of rows) for (const [who, P, K] of PEOPLE) {
    const r = J.legalWant(row.label, P, { options: row.options, description: row.description, section: row.section, company: row.company });
    const got = r && (r.answer === "Yes" || r.answer === "No") ? r.answer : "";
    const web = webAnswer(row, K);
    if (got !== web) off.push(`${who}: [${row.section}] "${row.label}" extension "${got}", web "${web}"`);
    assert.ok(got === "" || got === row.expect[who], `never the opposite: [${row.section}] ${row.label}`);
  }
  t.diagnostic(`rows with a section ${rows.length}, differing from the web app: ${off.length}`);
  assert.deepEqual(off, [], off.join("\n"));
});

// Where the extension is empty and the web app answers, by reason (a diagnostic, and a ceiling on the standard wordings:
// every row of the table that the web app answers and that is one of the ordinary wordings below must be answered here too).
test("where the web app answers and the extension is empty: counted by reason", (t) => {
  const J = loadFill();
  const why = new Map();
  let total = 0;
  for (const row of TABLE) for (const [who, P, K] of PEOPLE) {
    const web = webAnswer(row, K);
    if (!web) continue;
    const r = J.legalWant(row.label, P, { options: row.options, description: row.description, section: row.section, company: row.company });
    if (r && (r.answer === "Yes" || r.answer === "No")) continue;
    total++;
    const l = row.label.toLowerCase();
    const reason = row.description ? "a note under the question" : row.options && row.options.some((o) => !/^(yes|no|select.*|please select|choose one|--+|)$/i.test(o)) ? "options other than Yes / No"
      : /\bcurrent(ly)?\b|\bnow\b|\btoday\b|presently/.test(l) && !/future/.test(l) ? "asks about now only" : /\bfuture\b/.test(l) && !/now or|now and/.test(l) ? "asks about the future only"
      : /\(/.test(l) ? "a bracket"
      : /unrestrict|permanent|indefinite|time limit|restriction|any employer/.test(l) ? "no time limit / any employer (the answer turns on the visa type, which the profile does not hold)"
      : /citizen/.test(l) ? "citizenship (the answer turns on the visa type)"
      : /country (where|in which)|this location|where this role is based/.test(l) ?"the job's country (not known here)"
      : /at least 18/.test(l) ? "two questions in one" : "a wording the extension does not know";
    if (!why.has(reason)) why.set(reason, []);
    why.get(reason).push(`${who}: ${row.label}`);
  }
  t.diagnostic(`extension empty, web answers: ${total}; ` + [...why].map(([k, v]) => `${k} ${v.length}`).join(", "));
  const unknown = (why.get("a wording the extension does not know") || []).filter((x, i, a) => a.indexOf(x) === i);
  t.diagnostic("unknown wordings:\n" + unknown.join("\n"));
  assert.deepEqual(unknown, [], "every ordinary wording the web app answers is answered here too; the rest are the reasons above");
});

// The common standard wordings must be answered, not left empty: [question, needs sponsorship, needs none]. A "|" lists
// answers that are all right; "" means the extension must leave it empty (the job's country is not known to it).
const COMMON = [
  ["Are you legally authorized to work in the United States?", "Yes", "Yes"],
  ["Are you currently authorized to work in the United States?", "Yes", "Yes"],
  ["Are you legally authorized to work in the United States for any employer?", "", ""],
  ["Are you authorized to work lawfully in the United States?", "Yes", "Yes"],
  ["Are you eligible to work in the United States?", "Yes", "Yes"],
  ["Do you have the legal right to work in the United States?", "Yes", "Yes"],
  ["Do you have legal authorization to work in the United States?", "Yes", "Yes"],
  ["Are you legally authorized to work in the country in which you are applying?", "", ""],
  ["Are you legally authorized to work in the country where this job is located?", "", ""],
  ["Will you now or in the future require sponsorship for employment visa status (e.g., H-1B visa status)?", "Yes", "No"],
  ["Will you now or in the future require sponsorship for employment visa status?", "Yes", "No"],
  ["Will you now, or in the future, require visa sponsorship?", "Yes", "No"],
  ["Do you now or will you in the future require sponsorship for a work visa?", "Yes", "No"],
  ["Do you now, or will you in the future, require immigration sponsorship for work authorization (e.g., H-1B)?", "Yes", "No"],
  ["Will you now or in the future require Acme to commence (\"sponsor\") an immigration case in order to employ you?", "Yes", "No"],
  ["Will you now or in the future require visa sponsorship to continue working in the United States?", "Yes", "No"],
  ["Do you require visa sponsorship?", "Yes", "No"],
  ["Do you require sponsorship to work in the U.S.?", "Yes", "No"],
  ["Will you require sponsorship for a work visa now or in the future?", "Yes", "No"],
  ["Do you need sponsorship now or in the future to work in the US?", "Yes", "No"],
  ["Are you able to work in the United States without sponsorship now or in the future?", "No", "Yes"],
  ["Are you legally authorized to work in the United States without sponsorship?", "No", "Yes"],
  ["Will you now or in the future require employer sponsorship (e.g. H-1B, TN, O-1) to work legally in the United States?", "Yes", "No"],
];
test("the common standard wordings are answered rightly; only the job's country and 'any employer' are left empty", () => {
  const J = loadFill();
  const miss = [];
  for (const [label, needs, none] of COMMON) for (const [P, want] of [[{ authorized: "Yes", sponsor: "Yes" }, needs], [{ authorized: "Yes", sponsor: "No" }, none]]) {
    const r = J.legalWant(label, P, { options: ["Yes", "No"], company: "Acme" });   // the pack carries the job's company
    const got = r && r.answer ? r.answer : "";
    if (got !== want) miss.push(`${label} -> "${got}", wanted "${want}" (sponsor ${P.sponsor})`);
  }
  assert.deepEqual(miss, [], miss.join("\n"));
});

test("a note under the question: any note leaves the answer empty, except a short list of harmless ones", () => {
  const J = loadFill();
  const P = { authorized: "Yes", sponsor: "Yes" };
  const ans = (label, description) => { const r = J.legalWant(label, P, { description }); return r && r.answer ? r.answer : ""; };
  for (const harmless of ["Select one", "Please select one.", "This question is required", "Required", "Choose one", "Please answer honestly", "Required by law"]) {
    assert.equal(ans("Will you require sponsorship?", harmless), "Yes", harmless);
  }
  for (const note of ["Without employer sponsorship", "This means able to work without sponsorship now or in the future.", "U.S. citizens and permanent residents only",
    "For our Toronto office in Canada", "This refers to your spouse", "Enter the opposite of your visa need", "Today only, leave out any future need",
    "Select Yes if you will need sponsorship", "Sponsorship means the company files a petition for you", "See our policy"]) {
    assert.equal(ans("Will you require sponsorship?", note), "", note);
  }
  assert.equal(ans("Will you require sponsorship?", ""), "Yes");
  assert.equal(ans("Will you require sponsorship?", undefined), "Yes");
});

test("a question that asks only about now or only about the future: the profile (now or in the future) answers only where it settles it", () => {
  const J = loadFill();
  const need = { authorized: "Yes", sponsor: "Yes" }, none = { authorized: "Yes", sponsor: "No" };
  const A = (label, P) => { const r = J.legalWant(label, P); return r && r.answer ? r.answer : ""; };
  // only now: "no need at all" settles it for now; "needs it later" does not say whether it is needed now
  for (const q of ["Do you currently require sponsorship?", "Do you need visa sponsorship at this time?", "Do you require sponsorship right now?"]) {
    assert.equal(A(q, need), "", q); assert.equal(A(q, none), "No", q);
  }
  for (const q of ["Are you currently able to work in the US without sponsorship?", "Can you presently work without sponsorship?", "I do not currently require sponsorship"]) {
    assert.equal(A(q, need), "", q); assert.equal(A(q, none), "Yes", q);
  }
  // only the future, about authorization: never answered (the profile holds no end date of the person's status)
  for (const q of ["Are you authorized to work in the US at any time in the future?", "Are you authorized to work in the US in the future?"]) {
    assert.equal(A(q, need), "", q); assert.equal(A(q, none), "", q);
  }
  // only the future, about sponsorship: the profile says "needs it now or later", so the person who needs none needs none later
  // either (No), and the one who needs it, needs it now or later (Yes)
  for (const q of ["Will you require sponsorship in the future?", "Will you need future sponsorship?", "Will you in the future need sponsorship?"]) {
    assert.equal(A(q, need), "Yes", q); assert.equal(A(q, none), "No", q);
  }
  assert.equal(A("Are you able to work without future sponsorship?", need), "No");
  assert.equal(A("Are you able to work without future sponsorship?", none), "Yes");
  // as before
  assert.equal(A("Are you currently authorized to work in the United States?", need), "Yes");
  assert.equal(A("Will you now or in the future require sponsorship?", need), "Yes");
  assert.equal(A("Will you now or in the future require sponsorship?", none), "No");
});

test("round 3: brackets, 'current', placeholder options, company names and section titles", () => {
  const J = loadFill();
  const need = { authorized: "Yes", sponsor: "Yes" }, none = { authorized: "Yes", sponsor: "No" };
  const A = (label, P, extra) => { const r = J.legalWant(label, P, extra); return r && r.answer ? r.answer : ""; };
  // 1. a lone bracket with a visa name says something (who the question is about); only an example list passes
  for (const q of ["Are you authorized to work in the US (H-1B)?", "Are you authorized to work in the US (OPT)?", "Do you need sponsorship (H-4)?", "Are you authorized to work in the US (select one)?"]) {
    assert.equal(A(q, need), "", q); assert.equal(A(q, none), "", q);
  }
  assert.equal(A("Will you require sponsorship for employment visa status (e.g. H-1B)?", need), "Yes");
  assert.equal(A("Will you require sponsorship (such as H-1B, TN)?", none), "No");
  assert.equal(A("Will you require sponsorship (for example O-1)?", need), "Yes");
  assert.equal(A("Will you require visa sponsorship now or in the future? (H-1B, etc.)", need), "Yes");
  assert.equal(A("Will you require visa sponsorship now or in the future (H-1B, etc.)?", none), "No");
  // 2. "current" is "now" like "currently"
  for (const q of ["Do you need current sponsorship?", "Do you currently need sponsorship?"]) { assert.equal(A(q, need), "", q); assert.equal(A(q, none), "No", q); }
  assert.equal(A("Can you work without current sponsorship?", need), ""); assert.equal(A("Can you work without current sponsorship?", none), "Yes");
  // 3. only a whole placeholder line is a placeholder
  for (const ok of [["Select..."], ["Select"], ["Select one"], ["Select an option"], ["Please select"], ["Choose one"], ["--"], [""]]) assert.equal(A("Will you require sponsorship?", need, { options: [...ok, "Yes", "No"] }), "Yes", JSON.stringify(ok));
  for (const bad of ["Select if you need sponsorship", "Choose this if on OPT", "Please select Yes if you will need it", "Select one: Yes"]) assert.equal(A("Will you require sponsorship?", need, { options: ["Yes", "No", bad] }), "", bad);
  assert.equal(A("Do you require sponsorship?", need, { options: ["Yes", "Yes", "No"] }), "", "two Yes");
  // 4. the one named to commence the case: only us / the company words / this job's company
  const co = "Harborpoint";
  const ask = (who) => `Will you require ${who} to commence an immigration case in order to employ you?`;
  for (const who of ["us", "our company", "the company", "this company", "the employer"]) assert.equal(A(ask(who), need), "Yes", who);
  assert.equal(A(ask("Harborpoint"), need, { company: co }), "Yes");
  assert.equal(A(ask("Harborpoint"), none, { company: co }), "No");
  assert.equal(A(ask("Harborpoint"), need), "", "no company known");
  for (const who of ["No One", "Nothing", "Zero Employers", "Former Employer", "Other Employers", "Nobody", "Neither Company"]) { assert.equal(A(ask(who), need, { company: co }), "", who); assert.equal(A(ask(who), none, { company: co }), "", who); }
  // 5. a section title: only a plain application-questions title passes
  for (const s of ["", undefined, "Application Questions", "Work Authorization", "Additional Questions"]) assert.equal(A("Will you require sponsorship?", need, { section: s }), "Yes", String(s));
  // Workday's step counter ("1 of 2") is taken off before the whole title is matched. The web app does not know this suffix:
  // it is the one thing the extension accepts that the web list does not, because only Workday pages draw it.
  for (const s of ["Application Questions 1 of 2", "Application Questions 2/3", "Application Questions (1 of 2)"]) assert.equal(A("Will you require sponsorship?", need, { section: s }), "Yes", s);
  assert.equal(A("Will you require sponsorship?", need, { section: "Canada applicants 1 of 2" }), "", "the counter does not make another title plain");
  assert.equal(A("Will you require sponsorship?", need, { section: "Your Background in Canada 1 of 2" }), "");
  // the standard variants the web app answers
  const std = [
    ["Will you now or in the future require sponsorship for an immigration-related employment benefit?", "Yes", "No"],
    ["Will you require the company to sponsor you for a work visa?", "Yes", "No"],
    ["Will you require us to sponsor you?", "Yes", "No"],
    ["Will you need Harborpoint to initiate a visa process to hire you?", "Yes", "No"],
  ];
  for (const [q, a, b] of std) { assert.equal(A(q, need, { company: "Harborpoint" }), a, q); assert.equal(A(q, none, { company: "Harborpoint" }), b, q); }
  for (const bad of ["Will you require Nobody to initiate a visa process to hire you?", "Will you require your spouse to sponsor you?"]) assert.equal(A(bad, need, { company: "Harborpoint" }), "", bad);
  for (const opts of [["Yes", "No", "I don't know"], ["Please select", "Yes", "No", "Prefer not to say"], ["Yes", "No", "Decline to answer"]]) {
    assert.equal(A("Will you require sponsorship?", need, { options: opts }), "Yes", JSON.stringify(opts));
    assert.equal(A("Will you require sponsorship?", none, { options: opts }), "No", JSON.stringify(opts));
  }
  assert.equal(A("Will you require sponsorship?", need, { options: ["Yes", "No", "Maybe later"] }), "");
  assert.equal(A("Are you authorized to work in the US?", need, { description: "<p>Required</p>" }), "Yes", "a bare 'Required' note in a tag");
  assert.equal(A("Are you authorized to work in the US?", need, { description: "<p>OPT counts as No</p>" }), "");
  for (const s of ["Canada applicants", "About your spouse", "Self Identify", "Voluntary Disclosures", "For dependents"]) assert.equal(A("Will you require sponsorship?", need, { section: s }), "", s);
  // the titles the web app's table uses, and the common plain ones
  for (const s of ["Your Background", "Additional Information", "About You"]) assert.equal(A("Will you require sponsorship?", need, { section: s }), "Yes", s);
  // several headings (the step's and the one above the question): every one must be plain
  assert.equal(A("Will you require sponsorship?", need, { section: ["Application Questions", "Your Background"] }), "Yes");
  assert.equal(A("Will you require sponsorship?", need, { section: ["Application Questions", "Canada applicants"] }), "");
});

test("the job's country: a question about 'this location' is a standard sponsorship question when the job is in the US, else empty", () => {
  const J = loadFill();
  const need = { authorized: "Yes", sponsor: "Yes" }, none = { authorized: "Yes", sponsor: "No" };
  const A = (label, P, extra) => { const r = J.legalWant(label, P, extra); return r && r.answer ? r.answer : ""; };
  for (const q of ["Will you now or in the future require sponsorship for employment visa status to work in this location?", "Are you authorized to work in the country where this role is based?"]) {
    assert.equal(A(q, need, { country: "US" }), q.includes("authorized") ? "Yes" : "Yes", q);
    assert.equal(A(q, none, { country: "US" }), q.includes("authorized") ? "Yes" : "No", q);
    assert.equal(A(q, need, {}), "", `${q}: no country in the pack`);
    assert.equal(A(q, need, { country: "CA" }), "", `${q}: a job abroad`);
    assert.equal(A(q, need, { country: "" }), "", q);
  }
  // a job abroad: no legal question is answered, whatever its wording
  assert.equal(A("Are you legally authorized to work in the United States?", need, { country: "CA" }), "");
  assert.equal(A("Are you legally authorized to work in the United States?", need, { country: "US" }), "Yes");
});

test("company names: the job's company written in full or short is the same; a name that points at somebody else, or a generic one, is not (the web app's sameCompany)", () => {
  const J = loadFill();
  const P = { authorized: "Yes", sponsor: "Yes" };
  const Q = (name) => `Will you require ${name} to sponsor you for a work visa?`;
  const F2 = (name) => `Will you now or in the future require sponsorship for ${name}?`;
  const cases = [
    // [name in the question, the job's company, answered?]
    ["Brightwater", "Brightwater Labs", true], ["Brightwater Labs", "Brightwater", true], ["Brightwater Labs, Inc.", "Brightwater Labs", true],
    ["Brightwater", "Brightwater Labs, Inc.", true], ["Brightwater LLC", "Brightwater", true], ["The Brightwater Company", "Brightwater", false],   // (the sentence's words must start with the name)
    ["Brightwater", "Brightwater Group Holdings", true], ["Acme Corp", "Acme Corporation", true], ["BRIGHTWATER", "brightwater labs", true],
    ["Brightwater", "Brightwater Not Labs", false], ["Brightwater", "Brightwater and Sons", true], ["Brightwater", "Brightwater Current Employer", false],
    ["Brightwater", "Brightwater Your Company", false], ["Brightwater", "Brightwater Another Labs", false], ["Brightwater", "Brightwater Labs Europe Holdings", false],
    ["AB", "AB Foods", false], ["General", "General Motors", false], ["First", "First Labs", false], ["Brightwater", "Somewhere Else", false], ["Brightwater", "", false],
  ];
  for (const [name, company, yes] of cases) for (const label of [Q(name), F2(name)]) {
    const r = J.legalWant(label, P, { company });
    assert.equal(!!(r && r.answer), yes, `${label} / ${company}`);
  }
});

test("sameCompany: the extension and the web app give the same answer for every pair of names", () => {
  const J = loadFill();
  assert.equal(typeof F.sameCompany, "function", "the web app's rule is there to compare with");
  const names = ["Brightwater", "Brightwater Labs", "Brightwater Labs, Inc.", "Brightwater Labs Inc", "The Brightwater Company", "brightwater llc", "BRIGHTWATER LTD.",
    "Brightwater Corp", "Brightwater Co.", "Brightwater PLC", "Brightwater GmbH", "Brightwater Not Labs", "Brightwater and Sons", "Brightwater Or Else", "Brightwater Your Company",
    "Brightwater My Labs", "Brightwater Current Employer", "Brightwater Former Labs", "Brightwater Other Labs", "Brightwater Another Labs", "Brightwater Any Labs", "Brightwater Previous Labs",
    "Brightwater Client Labs", "Brightwater Customer Labs", "Brightwater Labs Europe", "Brightwater Labs Europe Holdings", "Brightwater Group", "Brightwater Group Holdings",
    "Acme", "Acme Corp", "Acme Corporation", "Acme, Inc.", "Acme Labs, Inc.", "AB", "AB Foods", "General", "General Motors", "First", "First Labs", "The", "The Co", "New", "New Labs",
    "Global", "Global Foods", "United", "United Labs", "Group", "O'Neil Co", "ONeil", "Smith & Sons", "Smith and Sons", "Smith", "", "  ", "Inc", "Co. Ltd.", "3M", "3M Company", "IBM", "IBM Corp.",
    "Acme Labs Inc LLC", "the the Acme", "Acme-Labs", "Acme Labs.", "ACME  LABS"];
  let n = 0;
  for (const a of names) for (const b of names) {
    n++;
    assert.equal(J.sameCompany(a, b), F.sameCompany(a, b), `"${a}" vs "${b}": extension ${J.sameCompany(a, b)}, web ${F.sameCompany(a, b)}`);
  }
  assert.ok(n > 3000, `${n} pairs compared`);
});

test("a company name takes out the name and nothing else (the web app's round 10 table, on the extension side): same answer as 'this company', and never against the web app", () => {
  const J = loadFill();
  const known = { student: F.knownOf({ visa_status: "f1_opt", needs_sponsor: true, resume_header: {} }, { degree: "", grad: "", salary: "", authorized: "Yes", sponsor: "Yes" }),
    citizen: F.knownOf({ visa_status: "citizen", needs_sponsor: false, resume_header: {} }, { degree: "", grad: "", salary: "", authorized: "Yes", sponsor: "No" }) };
  const profile = { student: { authorized: "Yes", sponsor: "Yes" }, citizen: { authorized: "Yes", sponsor: "No" } };
  const web = (label, company, who) => {
    const r = F.withCheck(F.classify([{ id: "q", label, type: "select", required: true, options: ["Yes", "No"], section: "", description: "" }], known[who], { country: "US", company }))[0];
    return r.kind === "profile" ? r.value : "";
  };
  const ext = (label, company, who) => { const r = J.legalWant(label, profile[who], { company }); return r && r.answer ? r.answer : ""; };
  const TEMPLATES = [
    (c, q) => `Are you authorized to work in the US for ${c}${q}?`, (c, q) => `Are you legally authorized to work in the U.S. for ${c}${q}?`,
    (c, q) => `Will you require ${c} to sponsor you${q}?`, (c, q) => `Do you require sponsorship for ${c}${q}?`,
    (c, q) => `Will you now or in the future require ${c} to commence an immigration case in order to employ you${q}?`, (c, q) => `Will you require sponsorship to work for ${c}${q}?`,
  ];
  const QUALIFIERS = ["", " without sponsorship", " without visa sponsorship", " without requiring sponsorship", " only temporarily", " long term", " under OPT", " using CPT", " until 2030",
    " beyond 2027", " part time", " with sponsorship", " after graduation", " in Toronto", " Toronto", " overseas", " remotely abroad", " no sponsorship", " not", " unless sponsored",
    " permanently", " indefinitely", " without restrictions", " on an H-1B", " now", " starting June", " internship only", " for 2 years", " if hired", " as a contractor", " or your current employer",
    " and your spouse", " never", " no longer"];
  const COMPANIES = [["Acme", "Acme"], ["Acme, Inc.", "Acme"], ["Brightwater Labs", "Brightwater"], ["Brightwater", "Brightwater Labs"], ["Goldman Sachs & Co. LLC", "Goldman Sachs"], ["Goldman Sachs", "Goldman Sachs"]];
  let n = 0, answered = 0, bothAnswered = 0;
  for (const make of TEMPLATES) for (const q of QUALIFIERS) for (const [written, company] of COMPANIES) for (const who of ["student", "citizen"]) {
    const label = make(written, q);
    const plain = ext(make("this company", q), company, who), named = ext(label, company, who);
    assert.equal(named, plain, `${label} [job: ${company}, ${who}]`);
    const w = web(label, company, who);
    if (named && w) { assert.equal(named, w, `the two sides disagree: ${label} [job: ${company}, ${who}]`); bothAnswered++; }
    n++; if (named) answered++;
  }
  assert.ok(answered > 100 && bothAnswered > 100, `${n} compared, ${answered} answered by the extension, ${bothAnswered} by both`);
  // the sentences QA found
  assert.equal(ext("Are you authorized to work in the U.S. for Harborpoint without sponsorship?", "Harborpoint", "student"), "No");
  assert.equal(ext("Are you authorized to work in the U.S. for Harborpoint without sponsorship?", "Harborpoint", "citizen"), "Yes");
  for (const [label, company] of [["Will you need sponsorship for family members?", "Family"], ["Will you need sponsorship for your spouse?", "Your"],
    ["Will you require sponsorship for dependents?", "Dependents"], ["Do you require sponsorship for no sponsorship?", "No Sponsorship"], ["Will you require not to be sponsored?", "Not"]])
    assert.deepEqual(["student", "citizen"].map((w) => ext(label, company, w)), ["", ""], label);
  console.log(`# company-name combinations: ${n} compared, ${answered} answered by the extension, ${bothAnswered} answered by both and equal`);
});

test("round 3: agreements, signatures and dates by more wordings; ordinary names and dates are still filled", () => {
  const J = loadFill();
  for (const l of ["Today’s Date", "Today’s date (MM/DD/YYYY)", "Type full name", "Type your full legal name", "Enter your name to confirm", "Signatory name", "Enter date", "Enter the date", "Date completed", "Initial here", "Please initial"]) assert.equal(J.isAgreement(l, []), true, l);
  for (const l of ["Enter your full name below to submit", "Name (please print)", "Attested by", "Submitted by", "Completed by", "Name of person completing this form", "mm/dd/yyyy", "MM/DD/YYYY", "Day", "Month", "Year", "Day / Month / Year", "Day/Month/Year"]) assert.equal(J.isAgreement(l, []), true, l);
  for (const l of ["Day shift availability", "Years of experience", "Month of graduation", "Name of your manager", "Submitted work samples", "Completed projects"]) assert.equal(J.isAgreement(l, []), false, l);
  for (const l of ["Full name", "Full legal name", "Start date", "Enter your name", "Enter your email", "Initial public offering experience"]) assert.equal(J.isAgreement(l, []), false, l);
  for (const l of ["Type your name", "Type your legal name", "Name and date", "Applicant certification", "Date:", "Date today", "Date (mm/dd/yyyy)", "Submission date", "Date submitted", "Date (MM/DD/YYYY)*"]) assert.equal(J.isAgreement(l, []), true, l);
  for (const l of ["Full name", "Legal name", "Preferred name", "Start date", "Earliest start date", "Graduation date", "Date of birth", "Availability date", "Date available", "Name of your current employer"]) assert.equal(J.isAgreement(l, []), false, l);
});

test("agreements, signatures, dates and permissions are never filled; ordinary questions that share a word are", () => {
  const J = loadFill();
  const YN = ["Yes", "No"];
  const stop = [["Do you agree?", YN], ["I have reviewed the Code of Conduct", ["Yes"]], ["Do you accept our code of conduct?", YN], ["By continuing you permit us to store your profile", ["OK"]],
    ["May we text you about this role?", YN], ["Can we keep your resume on file for future openings?", YN], ["Would you like to receive marketing emails?", YN], ["Subscribe to job alerts", ["Yes"]],
    ["Initials", []], ["Please enter your initials to confirm", []], ["Applicant name (serves as your signature)", []], ["Print your name below", []],
    ["Today's date (MM/DD/YYYY)", []], ["Date of application", []], ["Current date", []], ["Enter today's date", []], ["Date", []],
    ["I declare the information is accurate", ["Yes"]], ["I confirm that the information I provided is true", YN], ["Do you give permission to share your application with affiliates?", YN],
    ["Do you allow us to process your personal data?", YN], ["Mutual NDA", ["Agreed"]], ["Arbitration", ["I agree", "I disagree"]], ["Privacy", ["I have read and accept"]],
    ["Data retention", ["I consent", "I do not consent"]], ["Candidate acknowledgment", ["Acknowledge"]], ["SMS opt-in", YN], ["Do you agree to our use of AI in hiring?", YN],
    ["Do you waive your right to review references?", YN], ["Waiver", ["I waive"]], ["Our process", ["I certify this is true"]], ["Your data", ["I authorize this"]]];
  for (const [label, options] of stop) assert.equal(J.isAgreement(label, options), true, label);
  const pass = [["Do you agree to work on-site?", YN], ["Do you agree to travel 20%?", YN], ["Do you have experience with digital signal processing?", YN], ["Do you know sign language?", YN],
    ["Start date", []], ["Earliest start date", []], ["Graduation date", []], ["What date can you start?", []], ["Availability date", []], ["Would you accept relocation?", YN],
    ["Have you designed A/B tests?", YN], ["Can you work weekends?", YN], ["Which office do you prefer?", ["NYC", "SF"]], ["Are you legally authorized to work in the United States?", YN],
    ["What are the terms of your current notice period?", []], ["Describe your statistics coursework", []]];
  for (const [label, options] of pass) assert.equal(J.isAgreement(label, options), false, label);
});

// ---- an agreement or a signature is never filled, even when the pack carries a value -----------------------------------------
test("an agreement or a signature is never ticked or typed, even when the pack carries a value for it; it shows as the user's own choice", { skip }, async () => {
  const qs = [...QS.filter((q) => q.id !== "consent"),
    { id: "consent", label: "I agree to the privacy policy and terms", kind: "auto", value: "Yes" },
    { id: "sig", label: "Electronic signature: type your full name", kind: "profile", value: "Alex Sample" }];
  const { page, report } = await run({ questions: qs });
  assert.equal(await page.$eval("#consent", (e) => e.checked), false);
  assert.equal(await mark(page, "#consent"), "consent");
  assert.equal(await page.$eval("#q_why", (e) => e.value), "", "the page has no signature box; nothing else is typed instead");
  assert.equal(report.failed.includes("consent"), false, "it is not a failed fill but the user's choice");
  assert.ok(!report.failed.includes("sig"));
  assert.match(await panel(page), /Your choice: 2|Your choice: 3/);
  await page.close();
});

test("a lone checkbox is the user's whatever its words are; an option that agrees to something is too", { skip }, async () => {
  const qs = [...QS.filter((q) => q.id !== "consent"),
    { id: "consent", label: "Keep me posted about new roles", kind: "auto", value: "Yes" }];
  const { page } = await run({ questions: qs });
  assert.equal(await page.$eval("#consent", (e) => e.checked), false, "a single checkbox is never ticked");
  assert.equal(await mark(page, "#consent"), "consent");
  await page.close();
  const withOption = await run({ questions: [...QS.filter((q) => q.id !== "q_why"), { id: "q_why", label: "Updates", kind: "auto", value: "I agree", options: ["I agree", "I disagree"] }] });
  assert.equal(await withOption.page.$eval("#q_why", (e) => e.value), "");
  assert.equal(await mark(withOption.page, "#q_why"), "consent");
  await withOption.page.close();
});

// ---- the yellow group: legal, AI's choices, voluntary -----------------------------------------------------------------------
const AI_Q = { id: "q_sp", label: "Which of these describes your notice period?", kind: "ai", check: "ai", value: "Yes", required: false };
test("a choice the AI made and the person then changed is only 'You changed this': the AI tag goes", { skip }, async () => {
  const { page } = await run({ questions: [...QS.filter((q) => q.id !== "q_sp"), AI_Q] });
  assert.ok((await rowsOf(page)).some((r) => r.includes("notice period") && r.includes("AI's choice")), "first it is the AI's");
  await page.focus("#q_sp");
  await page.keyboard.type("N");
  await page.waitForFunction(() => [...[...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelectorAll("li")].some((li) => li.textContent.includes("notice period") && li.textContent.includes("You changed this")), null, { timeout: 3000 });
  const row = (await rowsOf(page)).find((r) => r.includes("notice period"));
  assert.ok(!row.includes("AI's choice"), row);
  await page.close();
});

test("a choice made by the AI is marked yellow like the others, with its own words; the group title is general; the order is legal, AI, voluntary", { skip }, async () => {
  const { page, report } = await run({ questions: [...QS.filter((q) => q.id !== "q_sp"), AI_Q] });
  assert.equal(await mark(page, "#q_sp"), "check");
  assert.deepEqual(await style(page, "#q_sp"), { style: "double", width: "4px", color: "rgb(180, 83, 9)" });
  assert.deepEqual(await style(page, "#q_sp", "::after"), { content: '"Chosen by your AI, please check"', position: "absolute" });
  assert.deepEqual(await style(page, "#q_auth", "::after"), { content: '"From your profile, please check"', position: "absolute" }, "legal and voluntary words are unchanged");
  assert.equal(report.check, 5);
  const text = await panel(page);
  assert.match(text, /Answered for you, check before you submit: 5/);
  const at = (s) => { const i = text.indexOf(s); assert.ok(i >= 0, s); return i; };
  assert.ok(at("legally authorized") < at("notice period") && at("notice period") < at("Gender"), "legal, then AI, then voluntary");
  assert.match(text, /Wrong answer\? Change it on this page/, "there are legal and voluntary answers");
  // the panel's list says which row the AI chose: a small word on that row only
  assert.equal(text.split("AI's choice").length - 1, 1, "one row is the AI's");
  assert.ok(text.indexOf("AI's choice") > at("notice period") && text.indexOf("AI's choice") < at("Gender"), "on the AI's row");
  await page.close();
  // only the AI's choices: nothing to correct in the profile, so no link to it
  const only = await run({ questions: [{ id: "first_name", label: "First Name", kind: "auto", value: "Alex", required: true }, AI_Q] });
  const t2 = await panel(only.page);
  assert.match(t2, /Answered for you, check before you submit: 1/);
  assert.doesNotMatch(t2, /Wrong answer/);
  await only.page.close();
  const zh = await run({ questions: [...QS.filter((q) => q.id !== "q_sp"), AI_Q], locale: "zh_CN" });
  assert.equal((await style(zh.page, "#q_sp", "::after")).content, '"AI 代选的，请核对"');
  assert.match(await panel(zh.page), /替你答好的 5 项，提交前请核对/);
  assert.equal((await panel(zh.page)).split("AI 代选").length - 1, 1, "one row is the AI's");
  await zh.page.close();
});

test("an answer from the saved answers (check: memory) says so, in both languages; other yellow words are unchanged", { skip }, async () => {
  const MEM_Q = { ...AI_Q, kind: "auto", check: "memory", source: "memory" };
  const en = await run({ questions: [...QS.filter((q) => q.id !== "q_sp"), MEM_Q] });
  assert.equal(await mark(en.page, "#q_sp"), "check");
  assert.equal((await style(en.page, "#q_sp", "::after")).content, '"Filled from an answer you saved; please check"');
  assert.equal((await style(en.page, "#q_auth", "::after")).content, '"From your profile, please check"');
  await en.page.close();
  const zh = await run({ questions: [...QS.filter((q) => q.id !== "q_sp"), MEM_Q], locale: "zh_CN" });
  assert.equal((await style(zh.page, "#q_sp", "::after")).content, '"按你以前存的答案填的，请核对"');
  await zh.page.close();
});

// ---- the user may have taken the permission away in another browser: the background asks the app before every hand-over ----
const NOT_CONFIRMED = { en: "Could not confirm what you allow, so this form was not filled. Check that Open JobHunt is running, then press Retry.",
  zh_CN: "没能确认你的授权，这张表先没填。请确认 Open JobHunt 在运行，再点「重试」。" };
const clickRetry = (page) => page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelector("[data-retry]").click());
const retryText = (page) => page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelector("[data-retry]")?.textContent ?? null);
test("the app says the user no longer allows filling: nothing is typed, nothing is uploaded, the panel says so", { skip }, async () => {
  for (const locale of ["en", "zh_CN"]) {
    const { page } = await run({ wait: false, locale, extra: { __get: [{ blocked: "revoked" }] } });
    await page.waitForFunction((t) => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.textContent.includes(t)), REVOKED[locale].slice(0, 12));
    await page.waitForTimeout(1500);
    assert.equal(await page.$eval("#first_name", (e) => e.value), "");
    assert.equal(await page.$eval("#email", (e) => e.value), "");
    assert.equal(await page.evaluate(() => window.__sent.some((m) => m.type === "filled")), false);
    assert.equal(await page.evaluate(() => document.querySelectorAll("[data-jh]").length), 0);
    assert.equal(await page.evaluate(() => [...document.querySelectorAll("input[type=file]")].every((i) => !i.files.length)), true, "no resume");
    await page.close();
  }
});

// ---- the pack is already in the page and the permission is taken away: it is asked again before the resume and between fields ----
const RESUME_NOTE = { en: "The resume was already attached", zh_CN: "简历已经附上" };
const filledState = (page) => page.evaluate(() => ({ name: document.querySelector("#first_name").value, email: document.querySelector("#email").value,
  files: [...document.querySelectorAll("input[type=file]")].reduce((n, i) => n + i.files.length, 0), filledMsg: window.__sent.some((m) => m.type === "filled"),
  rechecks: window.__sent.filter((m) => m.type === "recheck").length }));
const said2 = (page, t) => page.waitForFunction((x) => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.textContent.includes(x)), t, { timeout: 15000 });

test("revoked before the resume is attached (the form was just switched to): no file, no field, and the panel says so", { skip }, async () => {
  for (const locale of ["en", "zh_CN"]) {
    const { page } = await run({ wait: false, locale, extra: { __recheck: [{ blocked: "revoked" }] } });
    await said2(page, REVOKED[locale].slice(0, 12));
    await page.waitForTimeout(3500);                        // the resume would have been attached by now, and the first fields
    assert.deepEqual(await filledState(page), { name: "", email: "", files: 0, filledMsg: false, rechecks: 1 });
    assert.equal((await panel(page)).includes(PARTLY[locale]), false, "nothing was filled: no 'partly'");
    await page.close();
  }
});

test("revoked in another browser while the form is being filled: it stops at the next field, says 'only partly filled', says the resume is already attached, and clears nothing", { skip }, async () => {
  for (const locale of ["en", "zh_CN"]) {
    // answer 1: before the resume (ok); answer 2: before the first field (revoked)
    const { page } = await run({ wait: false, locale, extra: { __afterResume: true, __recheck: [{ blocked: "revoked" }] } });
    await said2(page, REVOKED[locale].slice(0, 12));
    await page.waitForTimeout(1500);
    const s = await filledState(page);
    assert.equal(s.files, 1, "the resume that was attached stays: the user's form is not cleared");
    assert.equal(s.name, "");
    assert.equal(s.filledMsg, false);
    const text = await panel(page);
    assert.ok(text.includes(PARTLY[locale]), text);
    assert.ok(text.includes(RESUME_NOTE[locale]), text);
    await page.close();
  }
  // revoked after a few fields: the rest are not filled
  const { page } = await run({ wait: false, extra: { __revokeOnTyped: "#last_name" } });      // the app says no once the last name has been typed
  await said2(page, REVOKED.en.slice(0, 12));
  await page.waitForTimeout(1500);
  const s = await filledState(page);
  assert.equal(s.name, "Alex", "what was filled before the stop stays");
  assert.equal(s.filledMsg, false, "the form is not reported as filled");
  assert.ok((await panel(page)).includes(PARTLY.en));
  assert.equal(await page.$$eval("input[type=text], input:not([type]), textarea", (els) => els.filter((e) => !e.value).length > 0), true, "a later field is left alone");
  await page.close();
});

test("the app cannot be asked in the middle of a form: it pauses with Retry, keeps what the user types, and goes on from where it stopped", { skip }, async () => {
  for (const locale of ["en", "zh_CN"]) {
    const { page } = await run({ wait: false, locale, extra: { __afterResume: true, __recheck: [{ blocked: "unconfirmed" }] } });
    await page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.querySelector("[data-retry]")), null, { timeout: 15000 });
    const text = await panel(page);
    // something is already in the form (the resume): the panel does not also say "this form was not filled"
    assert.ok(text.includes(PARTLY[locale]) && text.includes(RESUME_NOTE[locale]), text);
    assert.ok(text.includes(locale === "en" ? "Could not confirm what you allow." : "没能确认你的授权。"), text);
    assert.equal(text.includes("not filled") || text.includes("先没填"), false, "no contradiction: " + text);
    assert.equal((await filledState(page)).name, "");
    await page.fill("#first_name", "Typed");                 // the user types meanwhile
    await page.waitForTimeout(800);
    assert.equal((await filledState(page)).name, "Typed", "nothing is filled while it is paused");
    await clickRetry(page);
    await page.waitForFunction(() => window.__sent.some((m) => m.type === "filled"), null, { timeout: 25000 });
    const s = await filledState(page);
    assert.equal(s.name, "Typed", "what the person typed is not overwritten");
    assert.equal(s.email, "alex@example.com", "the rest was filled after the retry");
    assert.equal(s.files, 1, "the resume is not attached twice");
    assert.equal(await retryText(page), null);
    await page.close();
  }
});

test("revoked while a place box is waiting for its suggestions: no suggestion is clicked, nothing is written after the stop, and the stop comes at once", { skip }, async () => {
  const { page } = await run({ query: "?places=2500", wait: false, extra: { __revokeOnTyped: "#candidate-location" } });
  await said2(page, REVOKED.en.slice(0, 12));
  await page.waitForTimeout(3500);                          // the suggestions came at 2.5 s: they must not be taken
  assert.equal(await page.$eval("#candidate-location", (e) => e.parentElement.querySelector(".select__single-value").textContent), "", "no suggestion was clicked");
  assert.equal(await page.evaluate(() => window.__sent.some((m) => m.type === "filled")), false);
  assert.equal(await page.$eval("#email", (e) => e.value) !== "", true, "what was filled before the stop stays");
  // nothing after the stop: no later box has been written
  assert.equal(await page.$eval("#q_sp", (e) => e.value), "", "a later question is not answered");
  // the half word the extension itself typed is taken out again (the only write allowed after a stop: it can only empty), and the list is closed
  assert.equal(await page.$eval("#candidate-location", (e) => e.value), "", "the half-typed city is cleared");
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('[role="option"], .dropdown-location')].filter((o) => o.offsetWidth || o.offsetHeight).length), 0, "no suggestion list is left open");
  await page.close();
});

test("a place box the extension typed in and was stopped at: what the person typed there themselves is not touched", { skip }, async () => {
  const { page } = await run({ query: "?places=2500", wait: false, extra: { __revokeOnTyped: "#candidate-location" } });
  await page.waitForFunction(() => document.querySelector("#candidate-location").value !== "", null, { timeout: 15000, polling: 10 });
  await page.evaluate(() => { const i = document.querySelector("#candidate-location"); i.value = i.value + " Heights"; i.dispatchEvent(new Event("input", { bubbles: true })); });
  await said2(page, REVOKED.en.slice(0, 12));
  await page.waitForTimeout(500);
  assert.match(await page.$eval("#candidate-location", (e) => e.value), / Heights$/, "the person's own words stay");
  await page.close();
});

test("after a pause the fill goes on exactly as one fill would: what the person chose meanwhile is kept (select, radio), the rest is filled and counted as before", { skip }, async () => {
  const baseline = (await run()).report;
  const base = { filled: baseline.filled, failed: baseline.failed.length, left: baseline.left, check: baseline.check };
  for (const touch of [false, true]) {
    const { page } = await run({ wait: false, extra: { __afterResume: true, __recheck: [{ blocked: "unconfirmed" }] } });
    await page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.querySelector("[data-retry]")), null, { timeout: 15000 });
    if (touch) {
      await page.selectOption("#q_sp", { label: "No" });    // the sponsorship answer the person chose themselves
      await page.check('input[name="race"][value="2"]');   // and a radio
    }
    await clickRetry(page);
    await page.waitForFunction(() => window.__sent.some((m) => m.type === "filled"), null, { timeout: 25000 });
    const rep = await page.evaluate(() => window.__sent.find((m) => m.type === "filled").data);
    const got = { filled: rep.filled, failed: rep.failed.length, left: rep.left, check: rep.check };
    const state = await page.evaluate(() => ({ sp: document.querySelector("#q_sp").selectedOptions[0].text, race: document.querySelector('input[name="race"]:checked')?.value ?? null,
      gender: document.querySelector("#gender").selectedOptions[0].text }));
    if (!touch) {
      assert.deepEqual(got, base, "a pause nobody touched fills the same as one fill, with the same counts");
      assert.equal(state.sp, "Yes");
      assert.equal(state.race, "3", "the radio nobody touched is filled");
    } else {
      assert.equal(state.sp, "No", "the sponsorship answer the person chose is not changed back");
      assert.equal(state.race, "2", "the radio the person chose is kept");
      assert.equal(state.gender, "Decline To Self Identify", "other questions are filled");
      assert.deepEqual(got, { ...base, filled: base.filled - 2, check: base.check - 2 }, "the two the person took over are not counted as filled by the extension");
    }
    await page.close();
  }
});

test("Retry pressed 1, 2 or 3 times (the app not back yet): everything the person changed in between is kept, whatever comes after", { skip }, async () => {
  const edits = [
    (p) => p.selectOption("#q_sp", { label: "No" }),
    (p) => p.check('input[name="race"][value="2"]'),
    (p) => p.selectOption("#gender", { value: "1" }),
  ];
  for (const presses of [1, 2, 3]) {
    const { page } = await run({ wait: false, extra: { __afterResume: true, __recheck: [{ blocked: "unconfirmed" }] } });
    const hasRetry = () => page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.querySelector("[data-retry]")), null, { timeout: 15000 });
    await hasRetry();
    await page.evaluate((n) => { window.__down = true; window.__blockGets = n - 1; }, presses);
    for (let i = 0; i < presses; i++) {
      await edits[i](page);                                  // the person changes one more box after every pause
      const seen = await page.evaluate(() => window.__sent.filter((m) => m.type === "get").length);
      await clickRetry(page);
      if (i < presses - 1) {
        await page.waitForFunction((n) => window.__sent.filter((m) => m.type === "get").length > n, seen);
        await hasRetry();
      }
    }
    await page.waitForFunction(() => window.__sent.some((m) => m.type === "filled"), null, { timeout: 25000 });
    const state = await page.evaluate(() => ({ sp: document.querySelector("#q_sp").selectedOptions[0].text, race: document.querySelector('input[name="race"]:checked')?.value ?? null,
      gender: document.querySelector("#gender").value }));
    assert.equal(state.sp, "No", `${presses} presses: the sponsorship answer the person chose is kept`);
    if (presses > 1) assert.equal(state.race, "2", `${presses} presses: the radio is kept`);
    if (presses > 2) assert.equal(state.gender, "1", `${presses} presses: the gender is kept`);
    await page.close();
  }
});

const MINE = { en: "You changed this", zh_CN: "你改成了" };
const rowsOf = (page) => page.evaluate(() => [...[...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelectorAll("li")].map((li) => li.textContent.replace(/\s+/g, " ").trim()));
const markOf = (page, sel) => page.$eval(sel, (e) => (e.closest(".field-wrapper") || e.parentElement).getAttribute("data-jh"));
test("a box the person changed after the fill is theirs: no mark of ours, not counted as filled, the panel says 'you changed this' and shows what the form holds now", { skip }, async () => {
  for (const locale of ["en", "zh_CN"]) {
    const { page } = await run({ locale });
    const filledLine = (t) => Number((/(\d+)/.exec(t.slice(t.indexOf(locale === "en" ? "Fields filled" : "已填好"))) || [])[1]);
    const before = filledLine(await panel(page));
    assert.equal(await markOf(page, "#q_sp"), "check");
    assert.ok((await rowsOf(page)).some((r) => r.includes("Will you now") && r.includes("Yes")), "first it says what the profile gave");
    await page.focus("#q_sp");
    await page.keyboard.type("N");                           // the person chooses No themselves (a real key press: it counts, a script's event does not)
    await page.waitForFunction(() => document.querySelector("#q_sp").selectedOptions[0].text === "No");
    await page.waitForFunction((m) => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.textContent.includes(m), MINE[locale], { timeout: 3000 });
    assert.equal(await markOf(page, "#q_sp"), null, "our mark is gone");
    const row = (await rowsOf(page)).find((r) => r.includes("Will you now"));
    assert.ok(row.includes(MINE[locale]) && /No/.test(row) && !/Yes/.test(row), row);
    assert.equal(filledLine(await panel(page)), before - 1, "no longer counted as filled by the extension");
    // a box nobody touched keeps its yellow mark and its words
    assert.equal(await markOf(page, "#q_auth"), "check");
    // the page's own events (not the person's) change nothing
    await page.evaluate(() => { const s = document.querySelector("#gender"); s.dispatchEvent(new Event("change", { bubbles: true })); });
    await page.waitForTimeout(200);
    assert.equal(await markOf(page, "#gender"), "check");
    await page.close();
  }
});

test("the page replaces a question's whole node after the fill: the person's later change is still recognised (the box is found again by the question's id)", { skip }, async () => {
  const { page } = await run({ locale: "en" });
  await page.evaluate(() => {
    const w = document.querySelector("#q_sp").closest(".field-wrapper");
    const fresh = document.createElement("div"); fresh.className = "field-wrapper";
    fresh.innerHTML = w.innerHTML;                           // a new node; its select shows what the old one showed
    fresh.querySelector("select").value = w.querySelector("select").value;
    w.replaceWith(fresh);
  });
  assert.equal(await page.$eval("#q_sp", (e) => e.selectedOptions[0].text), "Yes");
  await page.focus("#q_sp");
  await page.keyboard.type("N");
  await page.waitForFunction(() => [...[...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelectorAll("li")].some((li) => li.textContent.includes("You changed this: No")), null, { timeout: 3000 });
  await page.close();
});

test("a box that is already 'changed by you' is read again when the person changes it again (typing is waited for about 300 ms); a lone checkbox says ticked / not ticked, never its value", { skip }, async () => {
  const { page } = await run({ locale: "en" });
  await page.focus("#q_sp");
  await page.keyboard.type("N");
  await page.waitForFunction(() => [...[...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelectorAll("li")].some((li) => li.textContent.includes("You changed this: No")), null, { timeout: 3000 });
  await page.waitForTimeout(1300);                           // (the page's type-ahead buffer forgets "N")
  await page.keyboard.type("Y");                             // changed again: now Yes
  await page.waitForFunction(() => [...[...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelectorAll("li")].some((li) => li.textContent.includes("You changed this: Yes")), null, { timeout: 3000 });
  assert.equal((await rowsOf(page)).some((r) => r.includes("You changed this: No")), false, "the old value is gone from the panel");
  const words = await page.evaluate(() => {
    const mk = (html) => { const d = document.createElement("div"); d.innerHTML = html; document.body.appendChild(d); return d; };
    const one = mk('<input type="checkbox" value="1">'), two = mk('<label><input type="checkbox" value="1"> Red</label><label><input type="checkbox" value="2"> Blue</label>');
    const out = [window.__jh.shownMine(one, "Ticked", "Not ticked")];
    one.querySelector("input").checked = true; out.push(window.__jh.shownMine(one, "Ticked", "Not ticked"));
    for (const i of two.querySelectorAll("input")) i.checked = true;
    out.push(window.__jh.shownMine(two, "Ticked", "Not ticked"));
    return out;
  });
  assert.deepEqual(words, ["Not ticked", "Ticked", "Red; Blue"]);
  await page.close();
});

test("after a pause, a box the person changed (even one filled before the pause) is theirs in the panel too, with what the form holds", { skip }, async () => {
  const { page } = await run({ wait: false, extra: { __afterResume: true, __recheck: [{ blocked: "unconfirmed" }] } });
  await page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.querySelector("[data-retry]")), null, { timeout: 15000 });
  await page.selectOption("#q_sp", { label: "No" });
  await page.check('input[name="race"][value="2"]');
  await clickRetry(page);
  await page.waitForFunction(() => window.__sent.some((m) => m.type === "filled"), null, { timeout: 25000 });
  await page.waitForFunction(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelectorAll("li").length > 3);
  const rows = await rowsOf(page);
  const sp = rows.find((r) => r.includes("Will you now")), race = rows.find((r) => /^Race/.test(r));
  assert.ok(sp && sp.includes(MINE.en) && sp.includes("No"), sp);
  assert.ok(race && race.includes(MINE.en) && race.includes("White"), race);
  assert.equal(await markOf(page, "#q_sp"), null);
  assert.equal(await panel(page).then((t) => t.includes("Changed by you: 2")), true, await panel(page));
  await page.close();
});

test("a question the app could not tell is about the person (hint code someone_else) says what the web page says; others say 'Yours to answer'", { skip }, async () => {
  const WEB = { en: "Not sure this asks about you, so please fill it in yourself.", zh_CN: "没能确定这是在问你本人，请自己填。" };
  for (const locale of ["en", "zh_CN"]) {
    const qs = QS.map((q) => (q.id === "q_why" ? { ...q, hint: "someone_else" } : q));
    const { page } = await run({ questions: qs, locale });
    const rows = await page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelectorAll("li")
      .length ? [...[...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelectorAll("li")].map((li) => li.textContent.replace(/\s+/g, " ").trim()) : []);
    const why = rows.find((r) => r.includes("Why do you want"));
    assert.ok(why && why.includes(WEB[locale]), `${locale}: ${why}`);
    const other = rows.find((r) => r.includes("Are you Hispanic"));
    assert.ok(other && !other.includes(WEB[locale]), "a question with no such hint keeps its own words");
    await page.close();
  }
});

test("a question the app says is a legal-status one (hint code legal) says what the web page says", { skip }, async () => {
  const WEB = { en: "A legal question your profile does not settle: answer it yourself, truthfully.", zh_CN: "这是法律身份方面的问题，档案里的信息不足以确定答案：请自己如实回答。" };
  for (const locale of ["en", "zh_CN"]) {
    const qs = QS.map((q) => (q.id === "q_why" ? { ...q, hint: "legal" } : q));
    const { page } = await run({ questions: qs, locale });
    const rows = await page.evaluate(() => [...[...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelectorAll("li")].map((li) => li.textContent.replace(/\s+/g, " ").trim()));
    const why = rows.find((r) => r.includes("Why do you want"));
    assert.ok(why && why.includes(WEB[locale]), `${locale}: ${why}`);
    await page.close();
  }
});

test("a question the app says is the F-1 one (hint code f1_work) says so, in red; an unknown hint code is ignored like none", { skip }, async () => {
  const WEB = { en: "You are on F-1 and have not confirmed that your CPT or OPT is approved: please answer this one yourself. You can answer it on the profile page, or tell your AI.", zh_CN: "你是 F-1 在读，还没确认 CPT 或 OPT 已批，请自己答这一题；可以在档案页回答，或者告诉你的 AI" };
  for (const locale of ["en", "zh_CN"]) {
    const qs = QS.map((q) => (q.id === "q_why" ? { ...q, hint: "f1_work" } : q.id === "q_odd" ? { ...q, hint: "something_new" } : q));
    const { page } = await run({ questions: qs, locale });
    const rows = await page.evaluate(() => [...[...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelectorAll("li")].map((li) => li.textContent.replace(/\s+/g, " ").trim()));
    const why = rows.find((r) => r.includes("Why do you want"));
    assert.ok(why && why.includes(WEB[locale]), `${locale}: ${why}`);
    assert.ok(!rows.some((r) => r.includes("something_new")), "an unknown code is never shown");
    await page.close();
  }
});

test("the red note under a long legal question is not cut off on the right, in English and Chinese: nothing in the panel overflows its row or the card", { skip }, async () => {
  for (const locale of ["en", "zh_CN"]) for (const hint of ["f1_work", "legal"]) {
    const qs = QS.map((q) => (q.id === "q_auth" ? { id: q.id, label: q.label, kind: "user", required: true, hint } : q));
    const { page } = await run({ questions: qs, locale });
    const r = await page.evaluate(() => {
      const sh = [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot, card = sh.querySelector(".c") || sh.firstElementChild;
      const box = card.getBoundingClientRect(), bad = [];
      for (const el of sh.querySelectorAll("li, li *, .c p")) {
        const b = el.getBoundingClientRect();
        if (el.closest("li.w") && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) bad.push(`${el.className || el.tagName}: scroll ${el.scrollWidth} > client ${el.clientWidth}`);
        if (b.width > 0 && b.right > box.right + 0.5) bad.push(`${el.className || el.tagName}: right ${Math.round(b.right)} > card ${Math.round(box.right)}`);
      }
      return { bad, tag: [...sh.querySelectorAll("li .t")].map((t) => t.textContent) };
    });
    assert.deepEqual(r.bad, [], `${locale} / ${hint}: ${JSON.stringify(r)}`);
    assert.ok(r.tag.some((t) => t.length > 20), "the long note is there");
    await page.close();
  }
});

test("a normal fill asks again about every 300 ms, not for every field, and takes no longer than a few tenths of a second more", { skip }, async () => {
  const t0 = Date.now();
  const { page, report } = await run();
  const s = await filledState(page);
  assert.ok(s.rechecks >= 2, `asked ${s.rechecks} times`);
  assert.ok(s.rechecks <= Math.ceil((report.ms + 2600) / 300) + 3, `asked ${s.rechecks} times in ${report.ms} ms: not more than about every 300 ms`);
  assert.equal(s.name, "Alex");
  console.log(`# fill took ${report.ms} ms with ${s.rechecks} rechecks (${Date.now() - t0} ms in all)`);
  await page.close();
});

test("the permission question is asked ahead while the page works: an app that needs 200 ms to answer adds well under a second (asking field by field would add 200 ms a field), and a no still stops within the 300 ms rule", { skip }, async () => {
  // (the test files run side by side and the machine is shared: the better of two runs is taken, for both)
  const base = Math.min((await run()).report.ms, (await run()).report.ms);
  const slowRun = await run({ extra: { __recheckDelay: 200 } });
  const slow = Math.min(slowRun.report.ms, (await run({ extra: { __recheckDelay: 200 } })).report.ms);
  console.log(`# fill ${base} ms with an instant answer, ${slow} ms when each answer takes 200 ms`);
  assert.ok(slow - base < 800, `${slow} vs ${base}`);
  // a no that arrives while the page works: nothing more is written after the next field
  const { page } = await run({ wait: false, extra: { __recheckDelay: 200, __revokeOnTyped: "#last_name" } });
  await page.waitForFunction((t) => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.textContent.includes(t)), REVOKED.en.slice(0, 12), { timeout: 15000 });
  // (the answer is never older than 300 ms, so one or two fields may still go in before the no is known; not the ones further on)
  assert.equal(await page.evaluate(() => document.querySelector("#q_sp")?.value ?? ""), "", "a field further on is not written");
  await page.close();
});

test("an app that always answers slower than 300 ms (350, 500, 1500 ms) still gets the form filled, and a no still stops it", { skip, timeout: 240000 }, async () => {
  for (const d of [350, 500, 1500]) {
    const { page } = await run({ wait: false, extra: { __recheckDelay: d } });
    await page.waitForFunction(() => window.__sent.some((m) => m.type === "filled"), null, { timeout: 100000 });
    const s = await filledState(page);
    assert.equal(s.name, "Alex", `${d} ms: filled`);
    assert.equal(s.files, 1, `${d} ms: resume attached once`);
    console.log(`# app answers in ${d} ms: the form was filled in ${await page.evaluate(() => window.__sent.find((m) => m.type === "filled").data.ms)} ms`);
    await page.close();
  }
  const { page } = await run({ wait: false, extra: { __recheckDelay: 500, __revokeOnTyped: "#last_name" } });
  await page.waitForFunction((t) => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.textContent.includes(t)), REVOKED.en.slice(0, 12), { timeout: 15000 });
  assert.equal(await page.evaluate(() => document.querySelector("#q_sp")?.value ?? ""), "", "stopped before the later fields");
  await page.close();
});

test("a question to the app that is never answered is a pause with Retry (not a hang)", { skip, timeout: 60000 }, async () => {
  const { page } = await run({ wait: false, extra: { __afterResume: true, __recheckDelay: 600000 } });
  await page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.querySelector("[data-retry]")), null, { timeout: 30000 });
  await page.close();
});

test("told 'revoked' while the pack is still on its way: the page does not fill even one box, whatever arrives after", { skip }, async () => {
  // (the notice is listened for before the pack is asked for; here it comes first and the pack follows)
  const { page } = await run({ wait: false, extra: { __revokeDuringGet: true } });
  await page.waitForFunction((t) => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.textContent.includes(t)), REVOKED.en.slice(0, 12));
  await page.waitForTimeout(1500);
  assert.equal(await page.$eval("#first_name", (e) => e.value), "");
  assert.equal(await page.$eval("#email", (e) => e.value), "");
  assert.equal(await page.evaluate(() => [...document.querySelectorAll("input[type=file]")].every((i) => !i.files.length)), true);
  assert.equal(await page.evaluate(() => window.__sent.some((m) => m.type === "filled")), false);
  await page.close();
});

test("the app cannot be asked: the form is not filled, the panel says why and gives a Retry button; after a retry that works it fills", { skip }, async () => {
  for (const locale of ["en", "zh_CN"]) {
    const { page } = await run({ wait: false, locale, extra: { __get: [{ blocked: "unconfirmed" }, { blocked: "unconfirmed" }] } });
    await page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.querySelector("[data-retry]")));
    assert.ok((await panel(page)).includes(NOT_CONFIRMED[locale]), await panel(page));
    assert.equal(await retryText(page), locale === "en" ? "Retry" : "重试");
    await page.waitForTimeout(1200);
    assert.equal(await page.$eval("#first_name", (e) => e.value), "", "nothing filled while it is unconfirmed");
    await clickRetry(page);                                           // still unconfirmed: the button comes back
    await page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.querySelector("[data-retry]")));
    assert.equal(await page.$eval("#first_name", (e) => e.value), "");
    await clickRetry(page);                                           // now the app answers
    await page.waitForFunction(() => window.__sent.some((m) => m.type === "filled"), null, { timeout: 25000 });
    assert.equal(await page.$eval("#first_name", (e) => e.value), "Alex");
    assert.equal(await retryText(page), null, "no Retry button once it is filling");
    await page.close();
  }
});

test("a form waiting behind another tab asks again when it is shown; a form that is filled at once does not ask twice", { skip }, async () => {
  const hiddenBatch = { batch: { defer: true }, __hidden: true, __info: INFO };
  const shown = (page) => page.evaluate(() => { window.__vis = "visible"; document.dispatchEvent(new Event("visibilitychange")); });
  // refused when it is shown: not filled
  const denied = await run({ wait: false, extra: { ...hiddenBatch, __confirm: [{ blocked: "revoked" }] } });
  await denied.page.waitForTimeout(1500);
  assert.equal(await denied.page.$eval("#first_name", (e) => e.value), "", "not filled while hidden");
  assert.equal(await denied.page.evaluate(() => window.__sent.filter((m) => m.type === "confirm").length), 0, "no question before it is shown");
  await shown(denied.page);
  await denied.page.waitForFunction((t) => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.textContent.includes(t)), REVOKED.en.slice(0, 12));
  await denied.page.waitForTimeout(1500);
  assert.equal(await denied.page.$eval("#first_name", (e) => e.value), "");
  assert.equal(await denied.page.evaluate(() => window.__sent.some((m) => m.type === "filled")), false);
  await denied.page.close();
  // cannot ask: Retry, then it fills
  const retry = await run({ wait: false, extra: { ...hiddenBatch, __confirm: [{ blocked: "unconfirmed" }] } });
  await shown(retry.page);
  await retry.page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.querySelector("[data-retry]")));
  assert.equal(await retry.page.$eval("#first_name", (e) => e.value), "");
  await clickRetry(retry.page);
  await retry.page.waitForFunction(() => window.__sent.some((m) => m.type === "filled"), null, { timeout: 25000 });
  assert.equal(await retry.page.$eval("#first_name", (e) => e.value), "Alex");
  await retry.page.close();
  // allowed: filled, with exactly one question when shown; a form in front asks nothing more than the hand-over itself
  const ok = await run({ wait: false, extra: hiddenBatch });
  await shown(ok.page);
  await ok.page.waitForFunction(() => window.__sent.some((m) => m.type === "filled"), null, { timeout: 25000 });
  assert.equal(await ok.page.evaluate(() => window.__sent.filter((m) => m.type === "confirm").length), 1);
  await ok.page.close();
  const front = await run({ extra: BATCH });
  assert.equal(await front.page.evaluate(() => window.__sent.filter((m) => m.type === "confirm").length), 0);
  await front.page.close();
});

const LONG = "I build data tools and your team ships them to people who use them every day. ".repeat(6).trim();
test("a text or long answer written by the AI is yellow too, with its own words, and a long one is cut in the panel", { skip }, async () => {
  const qs = [...QS.filter((q) => q.id !== "q_why"), { id: "q_why", label: "Why do you want to work here?", kind: "auto", check: "ai", type: "textarea", value: LONG, required: true }];
  const { page, report } = await run({ questions: qs });
  assert.equal(await mark(page, "#q_why"), "check");
  assert.equal(await page.$eval("#q_why", (e) => e.value), LONG, "the page has the whole text");
  assert.deepEqual(await style(page, "#q_why", "::after"), { content: '"Written by your AI, please check"', position: "absolute" });
  assert.equal(report.check, 6);
  const text = await panel(page);
  assert.match(text, /Answered for you, check before you submit: 6/);
  assert.equal(text.split("Written by your AI").length - 1, 1, "one small word on that row");
  assert.ok(!text.includes(LONG) && text.includes("I build data tools"), "the long text is cut in the panel");
  assert.match(text, /…/);
  await page.close();
  const zh = await run({ questions: qs, locale: "zh_CN" });
  assert.equal((await style(zh.page, "#q_why", "::after")).content, '"AI 写的，请核对"');
  assert.equal((await panel(zh.page)).split("AI 写的").length - 1, 1);
  await zh.page.close();
});

// ---- 2. the background's rules for a batch ---------------------------------------------------------------------------
/** background.js with a stand-in for Chrome: tabs that can be opened, found and closed, session storage, a clock.
 *  hidden: true runs the other way of filling (one form at a time, in the background), which the extension does not use
 *  now (FILL_HIDDEN is false) but keeps; its rules are tested all the same. */
function background({ hidden = false, quota = null } = {}) {
  const store = {}, tabs = new Map(), pushed = [], posted = [], clock = { t: 1_800_000_000_000 };
  let listener = null, nextId = 100;
  const removed = [], activated = [], updated = [];
  const chrome = {
    storage: { session: {
      // like Chrome's: null is everything, a list of names is those, one name is that one
      get: async (k) => (k === null ? { ...store } : Object.fromEntries([].concat(k).map((n) => [n, store[n]]))),
      // quota: room for that many packs ("job:..."); a write that does not fit throws and writes nothing, like Chrome's
      set: async (o) => {
        const fresh = Object.keys(o).filter((k) => k.startsWith("job:") && !(k in store)).length;
        if (quota != null && Object.keys(store).filter((k) => k.startsWith("job:")).length + fresh > quota) throw new Error("QUOTA_BYTES quota exceeded");
        Object.assign(store, structuredClone(o));
      },
      remove: async (ks) => { for (const k of [].concat(ks)) delete store[k]; },
    } },
    tabs: {
      create: async (o) => { const t = { id: nextId++, windowId: o.windowId ?? 1, url: o.url, active: !!o.active, order: tabs.size }; tabs.set(t.id, t); return t; },
      get: async (id) => { if (!tabs.has(id)) throw new Error("no tab"); return tabs.get(id); },
      update: async (id, o) => { if (!tabs.has(id)) throw new Error("no tab"); Object.assign(tabs.get(id), o); return tabs.get(id); },
      sendMessage: async (id, m) => { pushed.push({ id, m }); },
      onRemoved: { addListener: (f) => removed.push(f) }, onActivated: { addListener: (f) => activated.push(f) }, onUpdated: { addListener: (f) => updated.push(f) },
    },
    windows: { update: async () => ({}) },
    runtime: { onMessage: { addListener: (f) => { listener = f; } }, getManifest: () => ({ version: "0.5.0" }) },
  };
  class FakeDate extends Date { static now() { return clock.t; } }
  // gate.hold: the app's answer to a post is held back until gate.release() (a request that is still on its way)
  const gate = { hold: false, release: null };
  // the app's answer to "does the user still allow filling?" (POST /api/ext/allowed { token }): "yes" 200 { ok: true }, "no" 403,
  // "unauthorized" 401, "missing" 404, "error" 500, "empty" 200 without ok, "down" the connection fails, "hang" no answer at all
  // allow.hold: the answer is held back until allow.release() (the app has not answered yet); allow.waiting() waits for a held question
  const allow = { mode: "yes", asked: [], hold: false, release: null, waiting: async () => { for (let i = 0; !allow.release; i++) { if (i > 400) throw new Error("the app was never asked"); await new Promise((r) => setTimeout(r, 5)); } } };
  const fetch = async (url, init) => {
    if (url.endsWith("/api/ext/allowed")) {
      allow.asked.push({ url, method: init.method, body: JSON.parse(init.body), headers: init.headers });
      const m = allow.mode;
      if (allow.hold) { await new Promise((r) => { allow.release = () => { allow.release = null; r(); }; }); }
      if (m === "down") throw new TypeError("Failed to fetch");
      if (m === "hang") return new Promise(() => {});
      const status = { yes: 200, no: 403, card: 403, unauthorized: 401, missing: 404, error: 500, empty: 200 }[m];
      return { ok: status >= 200 && status < 300, status, json: async () => (m === "yes" ? { ok: true } : m === "no" ? { error: "fill_not_allowed" } : m === "card" ? { code: "card_stopped", card_id: allow.cardId } : {}) };
    }
    posted.push({ url, body: JSON.parse(init.body) });
    if (gate.hold) await new Promise((r) => { gate.release = r; });
    return { ok: true };
  };
  let src = read("background.js");
  if (hidden) {
    assert.ok(src.includes("FILL_HIDDEN = false"), "the switch is where the test expects it");
    src = src.replace("FILL_HIDDEN = false", "FILL_HIDDEN = true");
  }
  vm.runInNewContext(src, { chrome, fetch, URL, Date: FakeDate, console, structuredClone, Promise, setTimeout, clearTimeout, AbortController });
  // what comes out of the other realm is copied, so it compares like any object
  const send = (m, url, tab) => new Promise((ok) => { listener(m, { url, tab }, (v) => ok(v === undefined ? v : JSON.parse(JSON.stringify(v)))); });
  const close = async (id) => { tabs.delete(id); for (const f of removed) await f(id); };
  const settle = () => new Promise((r) => setTimeout(r, 20));
  return { send, store, tabs, pushed, posted, clock, close, settle, gate, allow };
}
const APP = "http://127.0.0.1:3450/apply";
const APP_TAB = { id: 7, windowId: 1 };
const pk = (n, over = {}) => ({ key: `greenhouse:acme${n}:10${n}`, card_id: n, token: `tok${n}`, company: `Acme ${n}`, apply_url: `https://job-boards.greenhouse.io/acme${n}/jobs/10${n}`,
  pdf: "JVBERi0=", questions: [{ id: "email", value: "alex@example.com" }], next_url: "http://127.0.0.1:3450/apply/next?from=" + n, profile_url: "http://127.0.0.1:3450/settings#form-answers", ...over });
const start = (x, packs) => x.send({ type: "batch-start", packs }, APP, APP_TAB);
const at = (n) => `https://job-boards.greenhouse.io/acme${n}/jobs/10${n}`;
const stateOf = async (x) => (await x.send({ type: "batch-get" }, APP, APP_TAB)).items.map((i) => i.state);
const tabOfForm = (n) => 100 + n - 1;     // the stand-in numbers tabs from 100 in the order they open

test("a batch: no limit on the number, 5 open at a time, in order; the first opens in front and fills, the others open behind and wait to be shown", async () => {
  const x = background();
  const r = await start(x, [1, 2, 3, 4, 5, 6].map((n) => pk(n)));
  assert.equal(r.ok, true);
  assert.deepEqual(r.rejected, []);
  assert.deepEqual(r.items.map((i) => [i.card_id, i.state]), [[1, "filling"], [2, "on_focus"], [3, "on_focus"], [4, "on_focus"], [5, "on_focus"], [6, "waiting"]]);
  assert.deepEqual(Object.keys(r.items[0]).sort(), ["captcha", "card_id", "check", "filled", "left", "marked", "state"], "no key, token, address or answer goes to the page");
  assert.deepEqual([...x.tabs.values()].map((t) => [t.url, t.active]), [1, 2, 3, 4, 5].map((n) => [at(n), n === 1]));
  // the form pages learn whether to fill now or when shown
  const get = (n) => x.send({ type: "get", key: `greenhouse:acme${n}:10${n}` }, at(n), { id: tabOfForm(n) });
  assert.deepEqual((await get(1)).batch, { defer: false });
  assert.deepEqual((await get(2)).batch, { defer: true });
  // form 1 reports: the app's page is told
  const rep = (n, data) => x.send({ type: "filled", key: `greenhouse:acme${n}:10${n}`, data }, at(n), { id: tabOfForm(n) });
  await rep(1, { filled: 9, failed: [], left: 1, check: 5, captcha: false, resume: true, ms: 500 });
  const s = await x.send({ type: "batch-get" }, APP, APP_TAB);
  assert.deepEqual(s.items.slice(0, 2).map((i) => i.state), ["filled", "on_focus"]);
  assert.deepEqual(s.items[0], { card_id: 1, state: "filled", filled: 9, left: 1, check: 5, captcha: false, marked: false });
  assert.ok(x.pushed.some((p) => p.id === 7 && p.m.type === "batch-state-push"));
  // the user switches to form 2: its page says it is filling, then reports
  await x.send({ type: "batch-progress", key: "greenhouse:acme2:102", state: "filling" }, at(2), { id: tabOfForm(2) });
  assert.equal((await stateOf(x))[1], "filling");
  await x.send({ type: "captcha", key: "greenhouse:acme2:102", on: true }, at(2), { id: tabOfForm(2) });
  assert.equal((await x.send({ type: "batch-get" }, APP, APP_TAB)).items[1].captcha, true);
  await rep(2, { filled: 8, left: 2, check: 5, captcha: true });
  assert.equal((await stateOf(x))[1], "filled");
});

const keyOf = (n) => `greenhouse:acme${n}:10${n}`;
const add = (x, packs) => x.send({ type: "batch-add", packs }, APP, APP_TAB);
const urls = (x) => [...x.tabs.values()].map((t) => t.url);

test("7 packs: only 5 forms open; when one is submitted, closed, stopped, has no form or is marked applied, the next opens behind", async () => {
  const x = background();
  const r = await start(x, [1, 2, 3, 4, 5, 6, 7].map((n) => pk(n)));
  assert.deepEqual(r.rejected, []);
  assert.deepEqual(r.items.map((i) => i.state), ["filling", "on_focus", "on_focus", "on_focus", "on_focus", "waiting", "waiting"]);
  assert.deepEqual(urls(x), [1, 2, 3, 4, 5].map(at));
  // a form that is only filled still holds its place
  await x.send({ type: "filled", key: keyOf(1), data: { filled: 3 } }, at(1), { id: 100 });
  assert.equal(x.tabs.size, 5);
  // submitted: the sixth opens, behind
  await x.send({ type: "applied", key: keyOf(1), how: "auto" }, at(1), { id: 100 });
  assert.equal((await stateOf(x))[0], "submitted");
  assert.deepEqual(urls(x), [1, 2, 3, 4, 5, 6].map(at));
  assert.equal([...x.tabs.values()][5].active, false);
  assert.deepEqual((await stateOf(x)).slice(5), ["on_focus", "waiting"]);
  // closed: the seventh opens
  await x.close(101);
  assert.deepEqual(await stateOf(x), ["submitted", "closed", "on_focus", "on_focus", "on_focus", "on_focus", "on_focus"]);
  assert.equal(x.tabs.size, 6, "(the submitted form's tab is still there, but it is not counted as open)");
  // no more waiting: nothing else opens
  await x.close(102);
  assert.equal(x.tabs.size, 5);
  // marked applied on the app's page frees a place too
  const y = background();
  await start(y, [1, 2, 3, 4, 5, 6].map((n) => pk(n)));
  await y.send({ type: "batch-mark", card_id: 2, applied: true }, APP, APP_TAB);
  assert.deepEqual((await stateOf(y)).slice(1, 2).concat((await stateOf(y))[5]), ["submitted", "on_focus"]);
  // stopped (one job's AI) and no_form also free a place
  const z = background();
  await start(z, [1, 2, 3, 4, 5, 6, 7].map((n) => pk(n)));
  await z.send({ type: "batch-progress", key: keyOf(2), state: "no_form" }, at(2), { id: 101 });
  assert.equal((await stateOf(z))[5], "on_focus");
  assert.equal(z.tabs.size, 6);
});

test("batch-add: more packs join the batch going on, wait their turn, and the checks are the same as batch-start", async () => {
  const x = background();
  await start(x, [1, 2, 3, 4, 5].map((n) => pk(n)));
  const r = await add(x, [pk(6), pk(7), pk(3), pk(8, { apply_url: "https://evil.example.com/x" }), pk(6)]);
  assert.equal(r.ok, true);
  assert.deepEqual(r.rejected, [{ card_id: 3, reason: "duplicate" }, { card_id: 8, reason: "bad_url" }, { card_id: 6, reason: "duplicate" }]);
  assert.deepEqual(r.items.map((i) => i.card_id), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(r.items.slice(5).map((i) => i.state), ["waiting", "waiting"]);
  assert.equal(x.tabs.size, 5, "no room: nothing new is opened");
  assert.ok(x.store["job:" + keyOf(6)] && x.store["job:" + keyOf(7)], "their packs are kept for the pages");
  await x.close(100);
  assert.equal((await stateOf(x))[5], "on_focus");
  // room at once: an added pack opens straight away, behind
  const y = background();
  await start(y, [pk(1)]);
  const r2 = await add(y, [pk(2)]);
  assert.deepEqual(r2.items.map((i) => i.state), ["filling", "on_focus"]);
  assert.equal([...y.tabs.values()][1].active, false);
  // with no batch going on it is a batch-start; from another origin it is not the same batch
  const z = background();
  const r3 = await add(z, [pk(1), pk(2)]);
  assert.deepEqual(r3.items.map((i) => i.state), ["filling", "on_focus"]);
  assert.notEqual((await z.send({ type: "batch-add", packs: [pk(9)] }, "https://evil.example.com/", APP_TAB))?.ok, true);
  // a stale pack (issued before a revoke) is refused
  await z.send({ type: "revoke" }, APP, APP_TAB);
  const r4 = await add(z, [pk(3, { issued_at: 1 })]);
  assert.deepEqual(r4.rejected, [{ card_id: 3, reason: "revoked" }]);
});

test("a form that is submitted or marked applied gives up its resume and answers: room for the queue; the batch row stays", async () => {
  const x = background({ quota: 5 });
  const r = await start(x, [1, 2, 3, 4, 5, 6].map((n) => pk(n)));
  assert.deepEqual(r.rejected, [{ card_id: 6, reason: "too_many" }], "full");
  await x.send({ type: "applied", key: keyOf(1), how: "auto" }, at(1), { id: 100 });
  const kept = x.store["job:" + keyOf(1)];
  assert.deepEqual(Object.keys(kept).sort(), ["applied", "at", "card_id", "key", "next_url", "profile_url", "site", "token"], "no pdf, no answers");
  assert.equal(kept.applied, true);
  assert.equal((await x.send({ type: "applied", key: keyOf(1), how: "confirmation" }, at(1), { id: 100 })).ok, true, "a confirmation page still gets its answer");
  // the stub still takes a place in the quota here (the test counts packs); marking form 2 removes one outright
  await x.send({ type: "batch-mark", card_id: 2, applied: true }, APP, APP_TAB);
  assert.ok(!x.store["job:" + keyOf(2)]);
  const r2 = await add(x, [pk(6)]);
  assert.deepEqual(r2.rejected, [], "it fits now");
  assert.deepEqual(r2.items.map((i) => i.card_id), [1, 2, 3, 4, 5, 6]);
  assert.equal(r2.items[1].state, "submitted", "the row stays for the page");
  assert.equal((await stateOf(x))[5], "on_focus", "and the queue went on, room having been made");
  // revoke still clears everything that is left
  await x.send({ type: "revoke" }, APP, APP_TAB);
  assert.ok(![...Object.keys(x.store)].some((k) => k.startsWith("job:")));
});

test("batch-info: a queued form is not 'next' and not 'left'; how many are lined up is told", async () => {
  const x = background();
  await start(x, [1, 2, 3, 4, 5, 6, 7].map((n) => pk(n)));
  const info = await x.send({ type: "batch-info", key: keyOf(5) }, at(5), { id: tabOfForm(5) });
  assert.deepEqual(info, { pos: 5, total: 7, next: null, left: 4, queued: 2, back: "http://127.0.0.1:3450/apply" });
});

test("revoke clears the queued forms too; stopping one job leaves the queue to go on", async () => {
  const x = background();
  await start(x, [1, 2, 3, 4, 5, 6, 7].map((n) => pk(n)));
  await x.send({ type: "revoke" }, APP, APP_TAB);
  assert.equal(x.store.batch, undefined);
  assert.ok(![...Object.keys(x.store)].some((k) => k.startsWith("job:")), "no pack is left, queued ones included");
  await x.close(100);
  assert.equal(x.tabs.size, 4, "nothing opens after a revoke");
  const y = background();
  await start(y, [1, 2, 3, 4, 5, 6, 7].map((n) => pk(n)));
  // the app says only job 2's AI is stopped: that row is "stopped", the queue goes on, the rest keep their packs
  y.allow.mode = "card"; y.allow.cardId = 2;
  assert.deepEqual(await y.send({ type: "get", key: keyOf(2) }, at(2), { id: 101 }), { blocked: "revoked", scope: "card" });
  y.allow.mode = "yes";
  assert.deepEqual(await stateOf(y), ["filling", "stopped", "on_focus", "on_focus", "on_focus", "on_focus", "waiting"], "the sixth opened; the seventh waits (the stopped form is not open)");
  await y.close(100);
  assert.equal((await stateOf(y))[6], "on_focus");
  assert.ok(y.store["job:" + keyOf(7)] && y.store["job:" + keyOf(3)]);
});

test("a pack that does not fit in the session storage is rejected as too_many; the ones kept go on", async () => {
  const x = background({ quota: 6 });
  const r = await start(x, [1, 2, 3, 4, 5, 6, 7, 8].map((n) => pk(n)));
  assert.equal(r.ok, true);
  assert.deepEqual(r.rejected, [{ card_id: 7, reason: "too_many" }, { card_id: 8, reason: "too_many" }]);
  assert.deepEqual(r.items.map((i) => i.state), ["filling", "on_focus", "on_focus", "on_focus", "on_focus", "waiting"]);
  assert.ok(!x.store["job:" + keyOf(7)], "a rejected pack leaves nothing behind");
  const r2 = await add(x, [pk(9)]);
  assert.deepEqual(r2.rejected, [{ card_id: 9, reason: "too_many" }]);
  assert.equal(r2.ok, false);
  assert.equal(r2.items.length, 6, "the batch itself is untouched");
  const y = background({ quota: 0 });
  assert.equal((await start(y, [pk(1)])).ok, false);
});

test("a form nobody switches to waits as long as it takes; it never times out", async () => {
  const x = background();
  await start(x, [pk(1), pk(2)]);
  x.clock.t += 3 * 3600 * 1000;
  assert.deepEqual(await stateOf(x), ["timeout", "on_focus"]);
});

test("one form at a time in the background (the other way of filling): the next opens when one is filled", async () => {
  const x = background({ hidden: true });
  const r = await start(x, [1, 2, 3].map((n) => pk(n)));
  assert.deepEqual(r.items.map((i) => i.state), ["filling", "waiting", "waiting"]);
  assert.deepEqual([...x.tabs.values()].map((t) => [t.url, t.active]), [[at(1), true]]);
  await x.send({ type: "filled", key: "greenhouse:acme1:101", data: { filled: 9 } }, at(1), { id: 100 });
  assert.deepEqual((await stateOf(x)).slice(0, 3), ["filled", "filling", "waiting"]);
  assert.deepEqual([...x.tabs.values()].map((t) => t.active), [true, false]);
});

test("a form that never loads times out when the app's page asks; the next form opens then, not before", async () => {
  const x = background({ hidden: true });
  await start(x, [1, 2, 3].map((n) => pk(n)));
  // form 1's tab never loads: no message ever comes from it; the app's page asks now and then
  x.clock.t += 100 * 1000;
  assert.deepEqual(await stateOf(x), ["filling", "waiting", "waiting"]);
  assert.equal(x.tabs.size, 1);
  x.clock.t += 141 * 1000;
  assert.deepEqual(await stateOf(x), ["timeout", "filling", "waiting"], "state is kept in storage, so no timer is needed");
  assert.equal(x.tabs.size, 2);
  // and the same again for the second one
  x.clock.t += 241 * 1000;
  assert.deepEqual(await stateOf(x), ["timeout", "timeout", "filling"]);
  assert.equal(x.tabs.size, 3);
  // the page asks only the app's own origin: a hiring system's page cannot move the batch on
  x.clock.t += 241 * 1000;
  await x.send({ type: "batch-get" }, at(3), { id: 102 });
  assert.equal(x.store.batch.items[2].state, "filling", "a form's page cannot time another form out");
});

test("a batch opens only the three systems' own https application pages, each the one its key names", async () => {
  const x = background();
  const bad = [
    pk(1, { apply_url: "https://evil.example.com/acme1/jobs/101" }),
    pk(2, { apply_url: "http://job-boards.greenhouse.io/acme2/jobs/102" }),
    pk(3, { apply_url: "https://job-boards.greenhouse.io.evil.example.com/acme3/jobs/103" }),
    pk(4, { apply_url: "https://acme.wd5.myworkdayjobs.com/en-US/X/job/Y/Z_1/apply" }),
    pk(5, { apply_url: at(9) }),                                   // another job's page
    pk(6, { apply_url: "javascript:alert(1)" }),
    { ...pk(7), card_id: "7" }, { ...pk(8), token: 5 }, null,
  ];
  const r = await start(x, bad);
  assert.equal(r.ok, false);
  assert.equal(x.tabs.size, 0, "no tab was opened");
  assert.equal(r.rejected.length, 9);
  assert.equal(r.rejected.filter((e) => e.reason === "bad_pack").length, 3);
  assert.equal(r.rejected.filter((e) => e.reason === "bad_url").length, 6);
  // one good one among them is the only one opened
  const r2 = await start(x, [...bad, pk(1)]);
  assert.equal(r2.ok, true);
  assert.deepEqual([...x.tabs.values()].map((t) => t.url), [at(1)]);
  // Ashby and Lever are fine
  const y = background();
  await start(y, [{ ...pk(1), key: "lever:acme:abc-1", apply_url: "https://jobs.lever.co/acme/abc-1/apply" }]);
  assert.deepEqual([...y.tabs.values()].map((t) => t.url), ["https://jobs.lever.co/acme/abc-1/apply"]);
});

test("only the local app's page can start, read, focus or end a batch, and only the one that started it", async () => {
  const x = background();
  for (const from of ["https://evil.example.com/", "https://jobs.lever.co/acme/1", "http://localhost.evil.example.com/", "https://127.0.0.1:3450/apply"]) {
    assert.notEqual((await x.send({ type: "batch-start", packs: [pk(1)] }, from, APP_TAB))?.ok, true, from);
  }
  assert.equal(x.tabs.size, 0);
  await start(x, [pk(1), pk(2)]);
  assert.equal(x.tabs.size, 2);
  const other = "http://127.0.0.1:3999/apply";      // another local server: not the app that started it
  assert.deepEqual((await x.send({ type: "batch-get" }, other, { id: 9 })).items, []);
  await x.send({ type: "batch-end" }, other, { id: 9 });
  assert.equal((await x.send({ type: "batch-get" }, APP, APP_TAB)).items.length, 2, "another origin cannot end it");
  const f = await x.send({ type: "batch-focus", card_id: 2 }, other, { id: 9 });
  assert.equal(f.ok, true);
  assert.equal(x.tabs.get(tabOfForm(2)).active, false, "and cannot switch anything");
  // the hiring system's pages cannot ask about the batch as the app can
  assert.notEqual((await x.send({ type: "batch-get" }, at(1), { id: 100 })).ok, true);
  await x.send({ type: "batch-end" }, APP, APP_TAB);
  assert.deepEqual((await x.send({ type: "batch-get" }, APP, APP_TAB)).items, []);
  assert.equal(x.tabs.size, 2, "ending a batch closes no tab");
});

test("a tab the user closes is 'closed'; focus opens it again; a form that is filling and never reports times out", async () => {
  const x = background();
  await start(x, [pk(1), pk(2), pk(3)]);
  await x.close(100);                                              // the user closes form 1 while it fills
  assert.deepEqual(await stateOf(x), ["closed", "on_focus", "on_focus"]);
  // focus a closed one: it opens again in front, and is filling
  const f = await x.send({ type: "batch-focus", card_id: 1 }, APP, APP_TAB);
  assert.equal(f.ok, true);
  assert.equal(f.items[0].state, "filling");
  assert.equal([...x.tabs.values()].at(-1).url, at(1));
  assert.equal([...x.tabs.values()].at(-1).active, true);
  // focus an open one: only switches
  const n = x.tabs.size;
  await x.send({ type: "batch-focus", card_id: 2 }, APP, APP_TAB);
  assert.equal(x.tabs.size, n);
  assert.equal(x.tabs.get(tabOfForm(2)).active, true);
  // form 2 starts filling and, like form 1, never reports: after the time limit both are 'timeout'; form 3 was not touched
  await x.send({ type: "batch-progress", key: "greenhouse:acme2:102", state: "filling" }, at(2), { id: tabOfForm(2) });
  x.clock.t += 241 * 1000;
  assert.deepEqual(await stateOf(x), ["timeout", "timeout", "on_focus"]);
  // a late report still counts
  await x.send({ type: "filled", key: "greenhouse:acme2:102", data: { filled: 4 } }, at(2), { id: tabOfForm(2) });
  assert.equal((await x.send({ type: "batch-get" }, APP, APP_TAB)).items[1].state, "filled");
});

test("the panel's 'next' switches to a tab that is already open and 'submitted' sticks; nothing is closed", async () => {
  const x = background();
  await start(x, [pk(1), pk(2), pk(3)]);
  await x.send({ type: "filled", key: "greenhouse:acme1:101", data: { filled: 3 } }, at(1), { id: 100 });
  await x.send({ type: "filled", key: "greenhouse:acme2:102", data: { filled: 3 } }, at(2), { id: 101 });
  assert.deepEqual(await x.send({ type: "batch-info", key: "greenhouse:acme1:101" }, at(1), { id: 100 }),
    { pos: 1, total: 3, next: { company: "Acme 2" }, left: 2, back: "http://127.0.0.1:3450/apply" });
  assert.equal((await x.send({ type: "applied", key: "greenhouse:acme1:101", how: "message" }, at(1), { id: 100 })).ok, true);
  assert.equal(x.posted.at(-1).url, "http://127.0.0.1:3450/api/ext/applied");
  const info = await x.send({ type: "batch-info", key: "greenhouse:acme1:101" }, at(1), { id: 100 });
  assert.equal(info.left, 2);
  const n = x.tabs.size;
  assert.deepEqual(await x.send({ type: "batch-next", key: "greenhouse:acme1:101" }, at(1), { id: 100 }), { ok: true });
  assert.equal(x.tabs.size, n, "no new tab, no closed tab");
  assert.equal(x.tabs.get(101).active, true);
  // the one after the last is the end of the batch
  const last = await x.send({ type: "batch-info", key: "greenhouse:acme3:103" }, at(3), { id: 102 });
  assert.equal(last.next, null);
  // a submitted form whose tab is closed stays submitted
  await x.close(100);
  assert.equal((await x.send({ type: "batch-get" }, APP, APP_TAB)).items[0].state, "submitted");
});

test("batch-mark: marking a form applied on the web page counts it as submitted without reporting again; undo restores what it was", async () => {
  const x = background();
  await start(x, [pk(1), pk(2), pk(3)]);
  await x.send({ type: "filled", key: "greenhouse:acme3:103", data: { filled: 3 } }, at(3), { id: tabOfForm(3) });
  const mark = (card_id, applied, from = APP, tab = APP_TAB) => x.send({ type: "batch-mark", card_id, applied }, from, tab);
  const info = (n) => x.send({ type: "batch-info", key: `greenhouse:acme${n}:10${n}` }, at(n), { id: tabOfForm(n) });
  const posts = x.posted.length;
  // form 2 (never opened by the user) is marked applied: submitted, nothing reported, out of "left" and skipped by "next"
  let r = await mark(2, true);
  assert.equal(r.ok, true);
  assert.deepEqual(r.items.map((i) => i.state), ["filling", "submitted", "filled"]);
  assert.equal(x.posted.length, posts, "the app already knows; it is not told twice");
  assert.deepEqual(await info(1), { pos: 1, total: 3, next: { company: "Acme 3" }, left: 1, back: "http://127.0.0.1:3450/apply" });
  assert.ok(x.pushed.some((p) => p.id === 7 && p.m.type === "batch-state-push" && p.m.items[1].state === "submitted"), "the app's page is told");
  // the app's page can tell that the user marked it (so it can offer "undo"), also after a reload (batch-get)
  assert.deepEqual(r.items.map((i) => i.marked), [false, true, false]);
  assert.deepEqual((await x.send({ type: "batch-get" }, APP, APP_TAB)).items.map((i) => i.marked), [false, true, false]);
  assert.ok(!x.store["job:" + keyOf(2)], "a marked form's pack goes, to make room");
  // undo: the pack is gone, so the row is 'closed' (the app can hand it over again), not a form that cannot be filled
  r = await mark(2, false);
  assert.deepEqual(r.items.map((i) => i.marked), [false, false, false]);
  assert.deepEqual(r.items.map((i) => i.state), ["filling", "closed", "filled"]);
  assert.equal((await info(1)).left, 2);
  // marking twice changes nothing more
  await mark(3, true); await mark(3, true);
  assert.equal((await stateOf(x))[2], "submitted");
  await mark(3, false);
  assert.equal((await stateOf(x))[2], "closed");
  // the tab was closed while it was marked: undo gives 'closed', not a tab that is gone
  await mark(1, true);
  await x.close(tabOfForm(1));
  assert.equal((await stateOf(x))[0], "submitted", "a submitted form whose tab closes stays submitted");
  r = await mark(1, false);
  assert.equal(r.items[0].state, "closed");
  // anything else is ignored: not the app's page, a card that is not in the batch, a value that is not true or false
  const before = JSON.stringify(await stateOf(x));
  for (const [from, id, val] of [[at(2), 2, true], ["https://evil.example.com/", 2, true], ["http://127.0.0.1:3999/apply", 2, true], [APP, 99, true], [APP, "2", true], [APP, 2, "yes"], [APP, 2, undefined]]) {
    const out = await mark(id, val, from, { id: 9 });
    assert.notEqual(out?.ok && out.items.length && JSON.stringify(out.items.map((i) => i.state)) !== before, true, `${from} ${id} ${val}`);
    assert.equal(JSON.stringify(await stateOf(x)), before, `${from} ${id} ${val}`);
  }
  assert.equal(x.posted.length, posts);
});

test("submitted by the extension itself is not 'marked'; marking such a form changes nothing", async () => {
  const x = background();
  await start(x, [pk(1), pk(2)]);
  await x.send({ type: "applied", key: "greenhouse:acme1:101", how: "message" }, at(1), { id: 100 });
  let items = (await x.send({ type: "batch-get" }, APP, APP_TAB)).items;
  assert.deepEqual(items.map((i) => [i.state, i.marked]), [["submitted", false], ["on_focus", false]]);
  items = (await x.send({ type: "batch-mark", card_id: 1, applied: true }, APP, APP_TAB)).items;
  assert.deepEqual(items.map((i) => [i.state, i.marked]), [["submitted", false], ["on_focus", false]], "the extension saw it first");
});

test("revoke while an 'applied' request is still on its way: the pack is not written back", async () => {
  const x = background();
  await x.send({ type: "handoff", payload: pk(1) }, APP, APP_TAB);
  x.gate.hold = true;
  const applied = x.send({ type: "applied", key: "greenhouse:acme1:101", how: "message" }, at(1), { id: 100 });
  await x.settle();
  assert.equal(x.posted.length, 1, "the request is on its way");
  assert.equal((await x.send({ type: "revoke" }, APP, APP_TAB)).ok, true);
  x.gate.release();
  await applied;
  await x.settle();
  assert.deepEqual(Object.keys(x.store).filter((k) => k.startsWith("job:") || k === "last"), [], "nothing came back after the revoke");
  assert.deepEqual(await x.send({ type: "get", key: "greenhouse:acme1:101" }, at(1), { id: 100 }), { blocked: "revoked" }, "no pack, only the reason");
});

test("a pack that was issued before a revoke is refused when it arrives after it; a newer one is taken; one with no time is refused after a revoke and taken before any", async () => {
  const x = background();
  const before = x.clock.t - 5000;
  assert.equal((await x.send({ type: "revoke" }, APP, APP_TAB)).ok, true);
  // a hand-over (single or batch) that was made before the revoke and only arrived now
  const r1 = await x.send({ type: "handoff", payload: pk(1, { issued_at: before }) }, APP, APP_TAB);
  assert.equal(r1.ok, false);
  assert.equal(x.store["job:greenhouse:acme1:101"], undefined);
  const r2 = await start(x, [pk(2, { issued_at: before })]);
  assert.equal(r2.ok, false);
  assert.deepEqual(r2.rejected, [{ card_id: 2, reason: "revoked" }]);
  assert.equal(x.tabs.size, 0, "no tab was opened");
  // the user allowed it again: a pack issued after the revoke is taken, and so is one that carries no time (the older app)
  x.clock.t += 2000;
  assert.equal((await x.send({ type: "handoff", payload: pk(3, { issued_at: x.clock.t }) }, APP, APP_TAB)).ok, true);
  assert.equal((await start(x, [pk(4, { issued_at: x.clock.t })])).ok, true);
  // after a revoke a pack with no time is refused too (it cannot be told from a stale one)
  const r5 = await x.send({ type: "handoff", payload: pk(5) }, APP, APP_TAB);
  assert.deepEqual([r5.ok, r5.reason], [false, "revoked"]);
  assert.equal((await start(x, [pk(6)])).ok, false);
  // never revoked: no time is fine
  const y = background();
  assert.equal((await y.send({ type: "handoff", payload: pk(5) }, APP, APP_TAB)).ok, true);
  assert.equal((await start(y, [pk(6)])).ok, true);
  // the time of a revoke is itself kept only for a while and does not touch other packs
  assert.ok(x.store["job:greenhouse:acme3:103"]);
});

test("site.js tells the page why a single pack was refused (reason only when there is one)", async () => {
  const posted = [];
  let listener;
  const win = { addEventListener: (t, f) => { listener = f; }, postMessage: (m) => posted.push(m), location: { origin: "http://127.0.0.1:3450" } };
  win.window = win;
  const reply = { value: null };
  const chrome = { runtime: { lastError: null, getManifest: () => ({ version: "9" }), sendMessage: (m, cb) => cb(reply.value), onMessage: { addListener() {} } }, storage: { local: { set() {} } } };
  const doc = { documentElement: { dataset: {} } };
  vm.runInNewContext(read("site.js"), { window: win, chrome, document: doc, location: win.location, console, MutationObserver: class { observe() {} } });
  const ask = (res) => { reply.value = res; posted.length = 0; listener({ source: win, origin: win.location.origin, data: { source: "jh-page", type: "handoff", payload: { key: "k" } } }); return posted.find((p) => p.type === "handoff-ok"); };
  const refused = ask({ ok: false, reason: "revoked" });
  assert.deepEqual(JSON.parse(JSON.stringify(refused)), { source: "jh-ext", type: "handoff-ok", ok: false, reason: "revoked" });
  const taken = JSON.parse(JSON.stringify(ask({ ok: true, key: "k" })));
  assert.equal("reason" in taken, false);
  assert.equal(taken.ok, true);
  assert.equal("reason" in JSON.parse(JSON.stringify(ask(null))), false);
});

test("before a pack goes to a form page the app is asked (POST /api/ext/allowed { token }): yes hands it over, no ends everything", async () => {
  const x = background();
  await start(x, [pk(1), pk(2)]);
  const get = (n) => x.send({ type: "get", key: `greenhouse:acme${n}:10${n}` }, at(n), { id: 40 + n });
  assert.equal((await get(1)).token, "tok1");
  assert.deepEqual(x.allow.asked.map((a) => [a.url, a.method, a.body]), [["http://127.0.0.1:3450/api/ext/allowed", "POST", { token: "tok1" }]]);
  // the answer is no (403): treated like a revoke: every pack and the batch go, the open forms are told, the form gets nothing
  x.allow.mode = "no";
  assert.deepEqual(await get(2), { blocked: "revoked" });
  assert.equal(Object.keys(x.store).some((k) => k.startsWith("job:") || k === "batch"), false);
  assert.ok(x.pushed.some((p) => p.m.type === "revoked" && p.id === 41), "the form that was handed a pack is told to stop");
  x.allow.mode = "yes";
  assert.deepEqual(await get(1), { blocked: "revoked" }, "and no pack comes back afterwards, only the reason");
  assert.equal(await x.send({ type: "batch-get" }, APP, APP_TAB).then((r) => r.active), false);
});

test("the app cannot be reached, answers 401, 404, 500, answers without ok, or does not answer in 2 seconds: no pack, the pack is kept, a retry works", async () => {
  for (const mode of ["down", "unauthorized", "missing", "error", "empty", "hang"]) {
    const x = background();
    await start(x, [pk(1)]);
    const key = "greenhouse:acme1:101";
    x.allow.mode = mode;
    const t0 = Date.now();
    const r = await x.send({ type: "get", key }, at(1), { id: 41 });
    assert.deepEqual(r, { blocked: "unconfirmed" }, mode);
    if (mode === "hang") assert.ok(Date.now() - t0 >= 1900 && Date.now() - t0 < 3500, `gives up after about 2 s, took ${Date.now() - t0}`);
    assert.ok(x.store["job:" + key], "the pack is kept: " + mode);
    assert.ok(x.store.batch, "the batch goes on: " + mode);
    assert.equal(x.pushed.some((p) => p.m.type === "revoked"), false, mode);
    x.allow.mode = "yes";
    assert.equal((await x.send({ type: "get", key }, at(1), { id: 41 })).token, "tok1", "a retry hands it over: " + mode);
  }
});

test("every way to a pack asks: a form shown after waiting behind another tab ('confirm'), a panel 'Next', a refreshed form", async () => {
  const x = background();
  await start(x, [pk(1), pk(2)]);
  const get = (n) => x.send({ type: "get", key: `greenhouse:acme${n}:10${n}` }, at(n), { id: 40 + n });
  const confirm = (n) => x.send({ type: "confirm", key: `greenhouse:acme${n}:10${n}` }, at(n), { id: 40 + n });
  await get(2);
  x.allow.asked.length = 0;
  assert.deepEqual(await confirm(2), { ok: true });
  assert.equal(x.allow.asked.length, 1, "shown: asked once");
  x.allow.mode = "down";
  assert.deepEqual(await confirm(2), { blocked: "unconfirmed" });
  assert.deepEqual(await get(2), { blocked: "unconfirmed" }, "a refresh of the form asks again");
  x.allow.mode = "no";
  assert.deepEqual(await confirm(2), { blocked: "revoked" });
  assert.equal(Object.keys(x.store).some((k) => k.startsWith("job:")), false);
  // another company's page cannot ask about this pack, and nothing is asked for a pack that is gone
  x.allow.asked.length = 0;
  x.allow.mode = "yes";
  assert.equal(await x.send({ type: "confirm", key: "greenhouse:acme2:102" }, at(1), { id: 41 }), null);
  assert.deepEqual(await confirm(2), { blocked: "revoked" }, "no pack, but it is told why");
  assert.equal(x.allow.asked.length, 0);
});

// ---- the app's answer is on its way while something else happens: what the page gets is judged when the answer is in ----
const KEY1 = "greenhouse:acme1:101";
const hand = (x, over = {}) => x.send({ type: "handoff", payload: pk(1, over) }, APP, APP_TAB);
const answer = (x) => { x.allow.hold = false; x.allow.release(); };
const holds = (r) => !!(r && (r.pdf || r.questions || r.token));

test("revoke while the app is still being asked: the answer is yes, but the pack is gone and the page gets nothing (get and confirm)", async () => {
  for (const type of ["get", "confirm"]) {
    const x = background();
    await hand(x);
    const got = (async () => { x.allow.hold = true; return x.send({ type, key: KEY1 }, at(1), { id: 41 }); })();
    await x.allow.waiting();
    x.clock.t += 5;
    await x.send({ type: "revoke" }, APP, APP_TAB);
    answer(x);
    const r = await got;
    assert.deepEqual(r, { blocked: "revoked" }, type);
    assert.equal(holds(r), false);
    assert.equal(x.store["job:" + KEY1], undefined);
  }
});

test("revoke, then the user allows again and a new pack arrives, while an old question is still open: the old page does not get the new pack either", async () => {
  const x = background();
  await hand(x, { token: "old" });
  x.allow.hold = true;
  const got = x.send({ type: "get", key: KEY1 }, at(1), { id: 41 });
  await x.allow.waiting();
  x.clock.t += 5;
  await x.send({ type: "revoke" }, APP, APP_TAB);
  x.clock.t += 5;
  assert.equal((await hand(x, { token: "new", issued_at: x.clock.t })).ok, true);
  answer(x);
  const r = await got;
  assert.deepEqual(r, { blocked: "revoked" }, "the answer was for the old token: nothing is handed over");
  assert.equal(x.store["job:" + KEY1].token, "new", "the new pack is kept for the next ask");
  x.allow.hold = false;
  assert.equal((await x.send({ type: "get", key: KEY1 }, at(1), { id: 41 })).token, "new");
  // two revokes at the same moment are still two revokes
  const y = background();
  await hand(y);
  y.allow.hold = true;
  const g2 = y.send({ type: "get", key: KEY1 }, at(1), { id: 41 });
  await y.allow.waiting();
  await y.send({ type: "revoke" }, APP, APP_TAB);
  answer(y);
  assert.deepEqual(await g2, { blocked: "revoked" });
});

test("the same pack handed over again while the question is open (no revoke): the answer was for the old token, so nothing is handed over", async () => {
  const x = background();
  await hand(x, { token: "old" });
  x.allow.hold = true;
  const got = x.send({ type: "get", key: KEY1 }, at(1), { id: 41 });
  await x.allow.waiting();
  await hand(x, { token: "new" });
  answer(x);
  assert.deepEqual(await got, { blocked: "unconfirmed" });
  x.allow.hold = false;
  assert.equal((await x.send({ type: "get", key: KEY1 }, at(1), { id: 41 })).token, "new");
});

test("a batch ended, started again with other forms, or its form's tab changed while the question is open: what is handed over is always what is stored now", async () => {
  // batch-end: the packs stay (a form may still be filled on its own), so the page gets exactly the stored pack
  const x = background();
  await start(x, [pk(1), pk(2)]);
  x.allow.hold = true;
  let got = x.send({ type: "get", key: KEY1 }, at(1), { id: 41 });
  await x.allow.waiting();
  await x.send({ type: "batch-end" }, APP, APP_TAB);
  answer(x);
  let r = await got;
  assert.equal(r.token, x.store["job:" + KEY1].token);
  assert.equal(r.batch, undefined, "no batch any more: no 'fill when shown' flag from the old one");
  // a new batch without this form replaces the old one while the question is open
  const y = background();
  await start(y, [pk(1), pk(2)]);
  y.allow.hold = true;
  got = y.send({ type: "get", key: KEY1 }, at(1), { id: 41 });
  await y.allow.waiting();
  await y.send({ type: "batch-end" }, APP, APP_TAB);
  await start(y, [pk(3)]);
  answer(y);
  r = await got;
  assert.equal(r.batch, undefined, "form 1 is not in the new batch");
  assert.equal(r.token, y.store["job:" + KEY1].token);
  // the form is closed (its tab goes) while the question is open: still the stored pack, never more
  const z = background();
  await start(z, [pk(1), pk(2)]);
  z.allow.hold = true;
  got = z.send({ type: "get", key: KEY1 }, at(1), { id: 41 });
  await z.allow.waiting();
  await z.close([...z.tabs.keys()][0]);
  answer(z);
  r = await got;
  assert.ok(!holds(r) || r.token === z.store["job:" + KEY1].token);
});

test("after a revoke a form that had a pack and is refreshed still says why (only its job key is remembered); a page that never had one stays silent; a new pack works again", async () => {
  const x = background();
  await start(x, [pk(1), pk(2)]);
  await x.send({ type: "revoke" }, APP, APP_TAB);
  x.clock.t += 10;
  const get = (n, url = at(n)) => x.send({ type: "get", key: `greenhouse:acme${n}:10${n}` }, url, { id: 40 + n });
  assert.deepEqual(await get(1), { blocked: "revoked" }, "a refreshed form that had a pack");
  assert.deepEqual(await get(2), { blocked: "revoked" });
  assert.equal(await get(3), null, "a page that never had a pack: nothing, no panel");
  assert.equal(await get(1, at(2)), null, "another company's page learns nothing about this job");
  assert.deepEqual(await x.send({ type: "confirm", key: "greenhouse:acme1:101" }, at(1), { id: 41 }), { blocked: "revoked" });
  // only the key is kept: no pack, no token, no answer, no resume in storage
  const kept = JSON.stringify(x.store);
  for (const secret of ["tok1", "alex@example.com", "JVBERi0=", "Acme 1"]) assert.equal(kept.includes(secret), false, secret);
  // the user allows again and a new pack comes: the form is filled as usual
  assert.equal((await hand(x, { issued_at: x.clock.t })).ok, true);
  assert.equal((await get(1)).token, "tok1");
  assert.deepEqual(await get(2), { blocked: "revoked" }, "the other one is still told");
  // after a while the memory goes
  x.clock.t += 7 * 3600 * 1000;
  assert.equal(await get(2), null);
});

test("'recheck': a form that already has its pack asks again before it attaches the resume and between fields; it gets ok / revoked / unconfirmed and never a pack", async () => {
  const x = background();
  await hand(x);
  const re = () => x.send({ type: "recheck", key: KEY1 }, at(1), { id: 41 });
  assert.equal((await x.send({ type: "get", key: KEY1 }, at(1), { id: 41 })).token, "tok1");   // the form has its pack (and its tab is known)
  x.allow.asked.length = 0;
  assert.deepEqual(await re(), { ok: true });
  assert.equal(x.allow.asked.length, 1);
  assert.deepEqual(x.allow.asked[0].body, { token: "tok1" });
  // unreachable, no answer, odd answers: unconfirmed, and the pack is kept for the retry
  for (const mode of ["down", "unauthorized", "error", "empty", "hang"]) {
    x.allow.mode = mode;
    assert.deepEqual(await re(), { blocked: "unconfirmed" }, mode);
    assert.ok(x.store["job:" + KEY1], "kept: " + mode);
  }
  // another company's page, or a key with no pack: nothing
  x.allow.mode = "yes";
  assert.equal(await x.send({ type: "recheck", key: KEY1 }, at(2), { id: 42 }), null);
  // the user revoked in another browser: 403, same as a revoke; the reply carries no pack
  x.allow.mode = "no";
  const r = await re();
  assert.deepEqual(r, { blocked: "revoked" });
  assert.equal(Object.keys(x.store).some((k) => k.startsWith("job:")), false);
  assert.ok(x.pushed.some((p) => p.m.type === "revoked"), "the open forms are told");
  // the pack is gone (revoked earlier): the form that asks is told to stop
  x.allow.mode = "yes";
  assert.deepEqual(await re(), { blocked: "revoked" });
});

test("'recheck' while the app is answering: a revoke in between wins, and a replaced pack is not vouched for", async () => {
  const x = background();
  await hand(x, { token: "old" });
  x.allow.hold = true;
  const got = x.send({ type: "recheck", key: KEY1 }, at(1), { id: 41 });
  await x.allow.waiting();
  x.clock.t += 5;
  await x.send({ type: "revoke" }, APP, APP_TAB);
  answer(x);
  assert.deepEqual(await got, { blocked: "revoked" });
  const y = background();
  await hand(y, { token: "old" });
  y.allow.hold = true;
  const g2 = y.send({ type: "recheck", key: KEY1 }, at(1), { id: 41 });
  await y.allow.waiting();
  await hand(y, { token: "new" });
  answer(y);
  assert.deepEqual(await g2, { blocked: "unconfirmed" });
});

test("the question to the app carries only the token, goes only to the app that handed the pack over, and a 'Next' to the following form asks before it opens", async () => {
  const x = background();
  await start(x, [pk(1), pk(2)]);
  x.allow.mode = "down";
  // the panel's Next on form 1 hands nothing over: the next form's own get asks again
  await x.send({ type: "get", key: "greenhouse:acme1:101" }, at(1), { id: 41 });
  assert.deepEqual(x.allow.asked.map((a) => Object.keys(a.body)), [["token"]]);
  assert.ok(x.allow.asked.every((a) => a.url.startsWith("http://127.0.0.1:3450/api/ext/")));
  x.allow.mode = "yes";
  x.allow.asked.length = 0;
  const r = await x.send({ type: "batch-next", key: "greenhouse:acme1:101" }, at(1), { id: 41 });
  assert.equal(r.ok, true);
  assert.equal(x.allow.asked.length, 0, "no pack goes anywhere on a Next: the next form's own get asks");
});

test("a company's page gets only its own pack; the report carries counts and ids, never an answer", async () => {
  const x = background();
  await start(x, [pk(1), pk(2)]);
  const get = (key, url) => x.send({ type: "get", key }, url, { id: 1 });
  assert.equal((await get("greenhouse:acme1:101", at(1))).token, "tok1");
  assert.deepEqual((await get("greenhouse:acme1:101", at(1))).batch, { defer: false });
  // another company's page, another system's page, another job of the same board: nothing
  assert.equal(await get("greenhouse:acme1:101", at(2)), null);
  assert.equal(await get("greenhouse:acme1:101", "https://jobs.lever.co/acme1/101"), null);
  assert.equal(await get("greenhouse:acme1:101", "https://job-boards.greenhouse.io/acme1/jobs/999"), null);
  assert.equal(await get("greenhouse:acme1:101", "https://evil.example.com/acme1/jobs/101"), null);
  assert.equal(await get("greenhouse:acme1:101", "https://job-boards.greenhouse.io.evil.example.com/acme1/jobs/101"), null);
  // they cannot write to its result either
  assert.deepEqual(await x.send({ type: "filled", key: "greenhouse:acme1:101", data: { filled: 1 } }, at(2), { id: 1 }), { ok: false });
  assert.deepEqual(await x.send({ type: "applied", key: "greenhouse:acme1:101", how: "x" }, "https://jobs.lever.co/zzz/1", { id: 1 }), { ok: false });
  assert.equal(x.posted.length, 0);
  // a report with an extra field the extension never sends is cut to counts and ids
  await x.send({ type: "filled", key: "greenhouse:acme1:101", data: { ats: "greenhouse", filled: 9, failed: ["q_odd", 5], left: 1, check: 5, captcha: true, resume: true, ms: 900, values: ["Decline"], gender: "Decline" } }, at(1), { id: 100 });
  await x.settle();
  const body = x.posted.at(-1).body;
  assert.deepEqual(Object.keys(body).sort(), ["ats", "captcha", "check", "failed", "filled", "ms", "left", "resume", "token", "version"].sort());
  assert.deepEqual(body.failed, ["q_odd"]);
  assert.ok(x.posted.every((p) => p.url.startsWith("http://127.0.0.1:3450/api/ext/") && p.body.token === "tok1"));
  // the links kept with a pack lead back to the app that handed it over, or nowhere
  await x.send({ type: "handoff", payload: pk(3, { next_url: "https://evil.example.com/", profile_url: "http://127.0.0.1:3999/profile" }) }, APP, APP_TAB);
  const kept = x.store["job:greenhouse:acme3:103"];
  assert.equal(kept.next_url, null);
  assert.equal(kept.profile_url, null);
});

test("revoke: only the local app can send it; it clears every unused pack and the batch, tells the open forms, opens nothing new, closes nothing", async () => {
  const x = background({ hidden: true });                          // one at a time: forms 2 and 3 are still to be opened
  await start(x, [pk(1), pk(2), pk(3)]);
  await x.send({ type: "handoff", payload: pk(9) }, APP, APP_TAB);   // a single job handed over on its own
  assert.equal((await x.send({ type: "get", key: "greenhouse:acme9:109" }, at(9), { id: 55 })).token, "tok9");
  // not from a hiring system's page, nor from another site: nothing is cleared
  for (const from of [at(1), "https://evil.example.com/", "https://127.0.0.1:3450/apply"]) {
    assert.notEqual((await x.send({ type: "revoke" }, from, { id: 1 }))?.ok, true, from);
  }
  assert.ok(Object.keys(x.store).some((k) => k.startsWith("job:")));
  assert.ok(x.store.batch);
  const tabs = x.tabs.size;
  assert.equal((await x.send({ type: "revoke" }, APP, APP_TAB)).ok, true);
  assert.deepEqual(Object.keys(x.store).filter((k) => k.startsWith("job:") || k === "batch" || k === "last"), []);
  // the forms that are open are told; the tab of form 1, and the tab of the job handed over alone
  const told = x.pushed.filter((p) => p.m.type === "revoked").map((p) => p.id).sort((a, b) => a - b);
  assert.deepEqual(told, [55, 100]);
  // no new tab, no closed tab, now or when the clock runs on and the app's page asks
  x.clock.t += 3600 * 1000;
  assert.deepEqual((await x.send({ type: "batch-get" }, APP, APP_TAB)).items, []);
  assert.equal(x.tabs.size, tabs);
  // a page gets no pack, and cannot report or record anything
  // (no pack comes back; the forms that had one are told why: only their job key is remembered)
  assert.deepEqual(await x.send({ type: "get", key: "greenhouse:acme1:101" }, at(1), { id: 100 }), { blocked: "revoked" });
  assert.deepEqual(await x.send({ type: "get", key: "greenhouse:acme9:109" }, at(9), { id: 55 }), { blocked: "revoked" });
  assert.deepEqual(await x.send({ type: "filled", key: "greenhouse:acme1:101", data: { filled: 3 } }, at(1), { id: 100 }), { ok: false });
  assert.deepEqual(await x.send({ type: "applied", key: "greenhouse:acme1:101", how: "message" }, at(1), { id: 100 }), { ok: false });
  assert.deepEqual(await x.send({ type: "last" }, at(1), { id: 100 }), null);
  await x.settle();
  assert.equal(x.posted.length, 0, "nothing was sent to the app");
  // a batch that is started again afterwards works as before (the user may allow it again)
  // (the app stamps every pack with the time it was made; one made after the revoke is taken)
  assert.equal((await start(x, [pk(4, { issued_at: x.clock.t })])).ok, true);
});

// ---- 3. the real extension in Chromium, several forms at once ----------------------------------------------------------
// The extension is loaded for real (a Chromium window with --load-extension) and opens made-up forms through its own
// background. Nothing leaves this computer: the hiring system's host name is mapped to a local server with a throw-away
// certificate and every other name does not resolve. Skipped when the browser, openssl or the extension cannot be loaded.
const EXT_DIR = path.join(ROOT, "extension");
const HOST_RULES = (fakePort) => `--host-resolver-rules=MAP job-boards.greenhouse.io 127.0.0.1:${fakePort}, MAP * ~NOTFOUND , EXCLUDE 127.0.0.1, EXCLUDE localhost`;
const listen = (srv, from) => new Promise((ok, no) => {
  let port = from;
  srv.on("error", (e) => { if (e.code === "EADDRINUSE" && port < from + 80) srv.listen(++port, "127.0.0.1"); else no(e); });
  srv.listen(port, "127.0.0.1", () => ok(srv.address().port));
});
/** A local stand-in for the Open JobHunt app (it records what the extension posts) and for the hiring system's https
 *  host, with a throw-away certificate. Every request the fake host gets is logged with its Host header. */
async function servers(tmp) {
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", `${tmp}/k.pem`, "-out", `${tmp}/c.pem`, "-subj", "/CN=job-boards.greenhouse.io", "-days", "1"], { stdio: "ignore" });
  const posts = [], hits = [], allow = { mode: "yes" };
  const app = http.createServer((req, res) => {
    let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => {
      if (req.method === "POST") {
        posts.push({ url: req.url, body: JSON.parse(b || "{}") }); res.setHeader("content-type", "application/json");
        // "does the user still allow filling?": allow.mode "yes" 200, "no" 403, "down" 503
        if (req.url === "/api/ext/allowed" && allow.mode !== "yes") { res.statusCode = allow.mode === "no" ? 403 : 503; return res.end(allow.mode === "no" ? '{"error":"fill_not_allowed"}' : "{}"); }
        return res.end('{"ok":true}');
      }
      res.setHeader("content-type", "text/html"); res.end("<!doctype html><html><body>app</body></html>");
    });
  });
  const form = fs.readFileSync(path.join(FIX, "handsoff-greenhouse.html"), "utf8");
  const fake = https.createServer({ key: fs.readFileSync(`${tmp}/k.pem`), cert: fs.readFileSync(`${tmp}/c.pem`) }, (req, res) => { hits.push(req.headers.host || ""); res.setHeader("content-type", "text/html"); res.end(form); });
  const appPort = await listen(app, 3450), fakePort = await listen(fake, 3470);
  return { posts, hits, allow, appPort, fakePort, site: `http://127.0.0.1:${appPort}`, stop: () => { app.close(); fake.close(); } };
}

let real = null;
async function startReal() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oj-ext-"));
  const s = await servers(tmp);
  const requested = [];
  const ctx = await chromium.launchPersistentContext(path.join(tmp, "profile"), { channel: "chromium", headless: true,
    args: [HOST_RULES(s.fakePort), "--ignore-certificate-errors", `--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`, ...SAFE] });
  ctx.on("request", (r) => requested.push(r.url()));
  let sw = ctx.serviceWorkers()[0];
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 10000 });
  return { ctx, sw, requested, ...s, close: async () => { await ctx.close(); s.stop(); } };
}
try { real = browser && process.env.OJ_NO_REAL_EXT !== "1" ? await startReal() : null; } catch { real = null; }
test.after(() => real?.close());
const skipReal = real ? false : "Chromium with the extension loaded (and openssl) is not available";

const realPacks = (site, n, ok = false) => Array.from({ length: n }, (_, i) => ({ key: `greenhouse:acme${i + 1}:10${i + 1}`, card_id: i + 1, token: "tok" + i, company: "Acme " + (i + 1),
  apply_url: `https://job-boards.greenhouse.io/acme${i + 1}/jobs/10${i + 1}${ok ? "?success=1" : ""}`, pdf: PDF, file_name: "Resume.pdf",
  questions: QS.filter((q) => !["q_odd", "hispanic", "orientation", "consent"].includes(q.id)), next_url: `${site}/apply/next?from=${i + 1}`, profile_url: `${site}/settings#form-answers` }));

/** What a filled form shows, read from the page. */
const FORM_STATE = () => ({
  auth: document.querySelector("#q_auth").closest(".field-wrapper").querySelector(".select__single-value")?.textContent,   // a searchable dropdown
  sp: document.querySelector("#q_sp").selectedOptions[0].text,                                                           // a select
  gender: document.querySelector("#gender").selectedOptions[0].text,
  race: document.querySelector("[name=race]:checked")?.nextSibling.textContent.trim(),                                   // radios
  vet: document.querySelector("#veteran").closest(".field-wrapper").querySelector(".select__single-value")?.textContent,
  loc: document.querySelector("#candidate-location").closest(".field-wrapper").querySelector(".select__single-value")?.textContent,   // a place search
  first: document.querySelector("#first_name").value, email: document.querySelector("#email").value, file: document.querySelector("#resume").files.length,
  why: document.querySelector("#q_why").value, marks: [...document.querySelectorAll("[data-jh]")].map((e) => e.getAttribute("data-jh")).sort().join(),
  untrusted: window.__untrusted, submitClicks: window.__submitClicks || 0, submitted: window.__submitted || 0, consent: document.querySelector("#consent").checked });
const FILLED = { auth: "Yes", sp: "Yes", gender: "Decline To Self Identify", race: "Decline To Self Identify", vet: "I don't wish to answer", loc: "Seattle",
  first: "Alex", email: "alex@example.com", file: 1, why: "", marks: "check,check,check,check,check,consent,need", untrusted: [], submitClicks: 0, submitted: 0, consent: false };

test("the real extension: a batch of 5 forms opens at once, every form is filled in full, nothing is submitted", { skip: skipReal }, async () => {
  const { ctx, site, posts } = real;
  posts.length = 0;
  const app = await ctx.newPage();
  await app.goto(site + "/apply");
  await app.waitForFunction(() => document.documentElement.dataset.jhExt, null, { timeout: 10000 });
  assert.equal(await app.evaluate(() => document.documentElement.dataset.jhExt), JSON.parse(read("manifest.json")).version);
  await app.evaluate(() => { window.__states = []; window.addEventListener("message", (e) => { if (e.data?.source === "jh-ext" && e.data.type === "batch-state") window.__states.push(e.data); }); });
  await app.evaluate((packs) => window.postMessage({ source: "jh-page", type: "batch-start", payload: { packs } }, location.origin), realPacks(site, 5));
  // Playwright shows every tab as visible, so here the background forms fill at once too; the real slowing of a hidden
  // tab is tested in the next part. Wait until all five are filled.
  const end = Date.now() + 120000;
  for (;;) {
    const st = await app.evaluate(() => window.__states.at(-1));
    if (st && st.items.length === 5 && st.items.every((i) => i.state === "filled")) break;
    assert.ok(Date.now() < end, "all five forms were filled in time: " + JSON.stringify(st && st.items.map((i) => i.state)));
    await app.waitForTimeout(500);
  }
  const forms = ctx.pages().filter((p) => p.url().includes("greenhouse.io"));
  assert.equal(forms.length, 5);
  for (const p of forms) assert.deepEqual(await p.evaluate(FORM_STATE), FILLED, p.url());
  // one report per form reached the app, with counts only
  const reports = posts.filter((p) => p.url === "/api/ext/report");
  assert.equal(reports.length, 5);
  assert.ok(reports.every((r) => r.body.filled === 9 && r.body.check === 5 && r.body.left === 1 && !JSON.stringify(r.body).includes("Decline")));
  await app.close();
  for (const p of forms) await p.close();
});

test("the real extension: closing a tab marks it closed, focus reopens it; 'next' in the panel switches tabs; another company's page is not filled", { skip: skipReal }, async () => {
  const { ctx, site, posts, sw } = real;
  posts.length = 0;
  const app = await ctx.newPage();
  await app.goto(site + "/apply");
  await app.waitForFunction(() => document.documentElement.dataset.jhExt, null, { timeout: 10000 });
  await app.evaluate(() => { window.__states = []; window.addEventListener("message", (e) => { if (e.data?.source === "jh-ext" && e.data.type === "batch-state") window.__states.push(e.data); }); });
  const states = () => app.evaluate(() => window.__states.at(-1)?.items.map((i) => i.state).join(","));
  const waitStates = async (want) => { const end = Date.now() + 90000; while ((await states()) !== want) { assert.ok(Date.now() < end, `wanted ${want}, have ${await states()}; seen ${await app.evaluate(() => [...new Set(window.__states.map((s) => s.for + ":" + s.items.map((i) => i.state).join(",")))].join(" | "))}`); await app.waitForTimeout(400); } };
  const send = (type, payload) => app.evaluate(([t, p]) => window.postMessage({ source: "jh-page", type: t, payload: p }, location.origin), [type, payload]);
  await send("batch-start", { packs: realPacks(site, 3, true) });
  await waitStates("filled,filled,filled");
  const tabOf = (n) => ctx.pages().find((p) => p.url().includes(`/acme${n}/jobs/`));
  // another company's page (not in the batch) is not touched: no panel, nothing typed
  const stranger = await ctx.newPage();
  await stranger.goto("https://job-boards.greenhouse.io/stranger/jobs/999");
  await stranger.waitForTimeout(2500);
  assert.equal(await stranger.evaluate(() => document.querySelector("#first_name").value), "");
  assert.equal(await stranger.evaluate(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot)), false);
  await stranger.close();
  // the user closes form 2: closed; focus on it opens it again, and it fills again
  await tabOf(2).close();
  await waitStates("filled,closed,filled");
  await send("batch-focus", { card_id: 2 });
  await waitStates("filled,filled,filled");
  assert.ok(tabOf(2), "reopened");
  // the user's own Submit on form 1: the page's success text shows, the app is told, the panel offers the next form
  const one = tabOf(1);
  await one.bringToFront();
  await one.click("#submit");
  await one.waitForSelector("button[data-next]", { timeout: 20000 });
  assert.match(await one.locator("button[data-next]").innerText(), /Next: Acme 2 →/);
  assert.equal(posts.filter((p) => p.url === "/api/ext/applied").length, 1);
  await waitStates("submitted,filled,filled");
  const tabsBefore = ctx.pages().length;
  await one.locator("button[data-next]").click();
  await app.waitForTimeout(800);
  const activeUrl = await sw.evaluate(async () => { const w = await chrome.windows.getLastFocused({ populate: true }); return w.tabs.find((t) => t.active)?.id; });
  const two = await sw.evaluate(async () => (await chrome.storage.session.get("batch")).batch.items[1].tabId);
  assert.equal(activeUrl, two, "the next form's tab is the one shown");
  assert.equal(ctx.pages().length, tabsBefore, "no tab opened or closed by 'next'");
  assert.ok(tabOf(1), "the submitted form's tab stays open");
  // the user ends the batch: tabs stay
  await send("batch-end");
  await waitStates("");
  assert.equal(ctx.pages().length, tabsBefore);
  for (const p of ctx.pages()) if (p.url().includes("greenhouse.io")) await p.close();
  await app.close();
});

test("the real extension: revoke clears the packs, stops the open forms and leaves their tabs open; the page says so in two languages", { skip: skipReal }, async () => {
  const { ctx, site, posts } = real;
  posts.length = 0;
  const app = await ctx.newPage();
  await app.goto(site + "/apply");
  await app.waitForFunction(() => document.documentElement.dataset.jhExt, null, { timeout: 10000 });
  await app.evaluate(() => { window.__states = []; window.addEventListener("message", (e) => { if (e.data?.source === "jh-ext" && e.data.type === "batch-state") window.__states.push(e.data); }); });
  const send = (type, payload) => app.evaluate(([t, p]) => window.postMessage({ source: "jh-page", type: t, payload: p }, location.origin), [type, payload]);
  await send("batch-start", { packs: realPacks(site, 2, true) });
  await until(() => app.evaluate(() => window.__states.at(-1)?.items.every((i) => i.state === "filled") && window.__states.at(-1).items.length === 2), 90000, "both forms filled");
  const forms = () => ctx.pages().filter((p) => p.url().includes("greenhouse.io"));
  const n = ctx.pages().length;
  await send("revoke");
  await until(() => app.evaluate(() => window.__states.at(-1)?.for === "revoke"), 10000, "the page was answered");
  assert.deepEqual(await app.evaluate(() => window.__states.at(-1).items), []);
  for (const p of forms()) await p.waitForFunction((t) => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.textContent.includes(t)), "You changed what you allow", { timeout: 10000 });
  assert.equal(ctx.pages().length, n, "no tab closed or opened");
  assert.deepEqual(await real.sw.evaluate(async () => Object.keys(await chrome.storage.session.get(null)).filter((k) => k.startsWith("job:") || k === "batch")), []);
  // the user submits form 1 anyway: it is not recorded by the extension
  const one = forms().find((p) => p.url().includes("/acme1/"));
  await one.click("#submit");
  await one.waitForTimeout(3000);
  assert.equal(posts.filter((p) => p.url === "/api/ext/applied").length, 0);
  // a form opened by hand after the revoke gets no pack and is left alone
  const fresh = await ctx.newPage();
  await fresh.goto("https://job-boards.greenhouse.io/acme1/jobs/101");
  // (it had a pack before the revoke, so the panel says why it is not filled)
  await fresh.waitForFunction((t) => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.textContent.includes(t)), "You changed what you allow", { timeout: 15000 });
  await fresh.waitForTimeout(2000);
  assert.equal(await fresh.evaluate(() => document.querySelector("#first_name").value), "");
  await fresh.close();
  for (const p of forms()) await p.close();
  await app.close();
});

test("the real extension: the app says the user no longer allows it (403) or cannot be reached: the form gets no name, no email, no resume; after a retry it fills", { skip: skipReal }, async () => {
  const { ctx, site, posts, allow } = real;
  const app = await ctx.newPage();
  await app.goto(site + "/apply");
  await app.waitForFunction(() => document.documentElement.dataset.jhExt, null, { timeout: 10000 });
  const send = (type, payload) => app.evaluate(([t, p]) => window.postMessage({ source: "jh-page", type: t, payload: p }, location.origin), [type, payload]);
  const fresh = () => realPacks(site, 1, false).map((p) => ({ ...p, issued_at: Date.now() + 1000 }));   // earlier tests revoked: a pack needs its time
  const forms = () => ctx.pages().filter((p) => p.url().includes("greenhouse.io"));
  const said = (p, t) => p.waitForFunction((x) => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.textContent.includes(x)), t, { timeout: 15000 });
  const fields = (p) => p.evaluate(() => ({ name: document.querySelector("#first_name").value, email: document.querySelector("#email").value,
    files: [...document.querySelectorAll("input[type=file]")].reduce((n, i) => n + i.files.length, 0) }));
  // the answer is 403: nothing is typed, nothing is uploaded, the panel says the permission changed
  allow.mode = "no"; posts.length = 0;
  await send("batch-start", { packs: fresh() });
  await until(() => forms().length === 1, 20000, "the form opened");
  await said(forms()[0], "You changed what you allow");
  await forms()[0].waitForTimeout(2500);
  assert.deepEqual(await fields(forms()[0]), { name: "", email: "", files: 0 });
  assert.ok(posts.some((p) => p.url === "/api/ext/allowed" && p.body.token === "tok0"));
  assert.equal(posts.some((p) => p.url === "/api/ext/report"), false);
  for (const p of forms()) await p.close();
  // the app cannot be reached (503): not filled, Retry; the app is back: Retry fills
  allow.mode = "down"; posts.length = 0;
  await send("revoke");                                                    // a fresh start: the 403 above ended the batch
  await send("batch-start", { packs: fresh() });
  await until(() => forms().length === 1, 20000, "the form opened again");
  await said(forms()[0], "Could not confirm what you allow");
  await forms()[0].waitForTimeout(2500);
  assert.deepEqual(await fields(forms()[0]), { name: "", email: "", files: 0 });
  allow.mode = "yes";
  await forms()[0].evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelector("[data-retry]").click());
  await forms()[0].waitForFunction(() => document.querySelector("#first_name").value !== "", null, { timeout: 30000 });
  assert.equal((await fields(forms()[0])).files, 1, "the resume is uploaded once it is allowed");
  // what the extra question costs: one round trip to the app, measured from the background
  const ms = await real.sw.evaluate(async (u) => { const t = performance.now(); for (let i = 0; i < 20; i++) await fetch(u + "/api/ext/allowed", { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"token":"x"}' }); return (performance.now() - t) / 20; }, site);
  console.log(`# the allowed? question: ${ms.toFixed(1)} ms per round trip to the local app`);
  assert.ok(ms < 200, `one question takes ${ms} ms`);
  for (const p of forms()) await p.close();
  await app.close();
});

test("the real extension: the permission is taken away in another browser while a form is being filled (the page already has its pack): it stops at the next field and says the resume is in", { skip: skipReal }, async () => {
  const { ctx, site, allow } = real;
  const app = await ctx.newPage();
  await app.goto(site + "/apply");
  await app.waitForFunction(() => document.documentElement.dataset.jhExt, null, { timeout: 10000 });
  const send = (type, payload) => app.evaluate(([t, p]) => window.postMessage({ source: "jh-page", type: t, payload: p }, location.origin), [type, payload]);
  const forms = () => ctx.pages().filter((p) => p.url().includes("greenhouse.io"));
  await send("revoke");
  allow.mode = "yes";
  await send("batch-start", { packs: realPacks(site, 1, false).map((p) => ({ ...p, issued_at: Date.now() + 1000 })) });
  await until(() => forms().length === 1, 20000, "the form opened");
  const form = forms()[0];
  await until(() => form.evaluate(() => [...document.querySelectorAll("input[type=file]")].some((i) => i.files.length)), 20000, "the resume went in");
  allow.mode = "no";                                        // the app (another browser) now says no; this page already has its pack
  const flipped = Date.now();
  await form.waitForFunction((t) => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.textContent.includes(t)), "You changed what you allow", { timeout: 15000, polling: 50 });
  const took = Date.now() - flipped;                        // (the page was in its wait after the resume went in, which used to be 2.5 s long)
  console.log(`# panel says 'You changed what you allow' ${took} ms after the permission was taken away (waiting step)`);
  assert.ok(took < 1200, `took ${took} ms`);
  await form.waitForTimeout(1500);
  const text = await form.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.textContent.replace(/\s+/g, " "));
  assert.ok(text.includes("only partly filled"), text);
  assert.ok(text.includes("The resume was already attached"), text);
  assert.equal(await form.evaluate(() => document.querySelector("#first_name").value), "", "not a field after the stop");
  assert.equal(await form.evaluate(() => [...document.querySelectorAll("input[type=file]")].reduce((n, i) => n + i.files.length, 0)), 1, "nothing is cleared");
  allow.mode = "yes";
  for (const p of forms()) await p.close();
  await app.close();
});

// ---- 4. a Chromium of its own: what a tab that is not shown really does ------------------------------------------------
// Started by this test, not through Playwright, and only read over the DevTools protocol (Runtime.evaluate on a page, the
// list of tabs, and the browser's own "bring this tab to the front" address). Nothing emulates focus on a tab that is not the shown
// one, so it reports document.visibilityState "hidden" and is slowed the way a person's browser slows it.
let native = null;
/** The command line of the Chromium this part starts. */
const nativeArgs = (tmp, fakePort, startUrl) => ["--remote-debugging-port=0", `--user-data-dir=${tmp}/profile`, "--no-first-run", "--no-default-browser-check",
  "--headless=new", ...SAFE, "--disable-features=DisableLoadExtensionCommandLineSwitch", HOST_RULES(fakePort), "--ignore-certificate-errors",
  `--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`,
  // on Linux (CI) a Chromium started by hand cannot make its sandbox (Ubuntu does not let it): Playwright's own starts turn it
  // off the same way. This browser only ever reaches the two local servers (HOST_RULES).
  ...(process.platform === "linux" ? ["--no-sandbox"] : []), startUrl];
test("browser flags: no window, a temporary profile folder, no system keychain, on every start", () => {
  const args = nativeArgs(path.join(os.tmpdir(), "oj-native-x"), 3470, "http://127.0.0.1:3450/apply");
  for (const need of ["--headless=new", "--use-mock-keychain", "--password-store=basic"]) assert.ok(args.includes(need), need);
  assert.ok(args.some((a) => a.startsWith("--user-data-dir=" + os.tmpdir())), "a profile folder inside the temporary folder");
  assert.ok(SAFE.includes("--use-mock-keychain") && SAFE.includes("--password-store=basic"));
  // the two Playwright starts of this file pass SAFE too (and ask for headless: true)
  const me = fs.readFileSync(import.meta.filename, "utf8");
  assert.equal((me.match(/\.\.\.SAFE/g) || []).length, 3, "SAFE in the three starts: launch, launchPersistentContext, the Chromium of its own");
  assert.ok((me.match(/\{ headless: true|headless: true, args/g) || []).length >= 2);
  assert.equal(/headless: false/.test(me.replace(/.*assert.*\n/g, "")), false, "no start asks for a window");
});
async function startNative() {
  const bin = chromium.executablePath();
  if (!fs.existsSync(bin)) throw new Error("no browser binary");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oj-native-"));
  const s = await servers(tmp);
  const proc = spawn(bin, nativeArgs(tmp, s.fakePort, s.site + "/apply"), { stdio: "ignore", detached: true });   // its own process group, so it and its helpers stop by this one pid
  let port = 0;
  for (let i = 0; i < 100 && !port; i++) {
    try { port = Number(fs.readFileSync(`${tmp}/profile/DevToolsActivePort`, "utf8").split("\n")[0]); } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  const stop = () => { try { process.kill(-proc.pid); } catch { proc.kill(); } };      // by the pid this test started
  if (!port) { stop(); s.stop(); throw new Error("no debugging port"); }
  const dev = `http://127.0.0.1:${port}`;
  const targets = async () => (await (await fetch(`${dev}/json`)).json()).filter((t) => t.type === "page");
  // one DevTools call on a page: its result
  const call = (t, method, params = {}) => new Promise((res, rej) => {
    const ws = new WebSocket(t.webSocketDebuggerUrl);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params }));
    ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id === 1) { ws.close(); res(d.result); } };
    ws.onerror = () => rej(new Error("ws"));
  });
  // tells the browser to treat this page as shown, for as long as this connection is open; gives back the function that ends it
  const holdShown = (t) => new Promise((res, rej) => {
    const ws = new WebSocket(t.webSocketDebuggerUrl);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: "Emulation.setFocusEmulationEnabled", params: { enabled: true } }));
    ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id !== 1) return; if (d.error) { ws.close(); rej(new Error(d.error.message)); } else res(() => ws.close()); };
    ws.onerror = () => rej(new Error("ws"));
  });
  const evalIn = async (t, expr) => (await call(t, "Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }))?.result?.value;
  // the browser is gone (its whole process group, by force when it does not go in 10 s) and its profile folder with it: one left
  // running kept its tabs and its extension going after the test, and every run left a folder behind
  const close = async () => {
    const gone = proc.exitCode !== null || proc.signalCode !== null ? Promise.resolve() : new Promise((ok) => proc.once("exit", ok));
    stop(); s.stop();
    await Promise.race([gone, wait(10_000)]);
    if (proc.exitCode === null && proc.signalCode === null) { try { process.kill(-proc.pid, "SIGKILL"); } catch { proc.kill("SIGKILL"); } }
    fs.rmSync(tmp, { recursive: true, force: true });
  };
  return { proc, dev, targets, holdShown, evalIn, ...s, close };
}
try { native = browser && process.env.OJ_NO_REAL_EXT !== "1" ? await startNative() : null; } catch (e) { native = null; console.error("[test] the Chromium of its own did not start:", e.message); }
test.after(() => native?.close());
const skipNative = native ? false : "A Chromium of its own (and openssl) is not available";
test("a Chromium of its own: forms behind the first one wait unfilled while hidden, and each fills in seconds once it is shown", { skip: skipNative }, async (t) => {
  const { targets, holdShown, evalIn, dev, site, posts } = native;
  const appT = await until(async () => (await targets()).find((x) => x.url.startsWith(site)), 30000, "the app page opened");
  // the start page may have loaded before the extension was ready: load it again until the extension answers
  let tries = 0;
  await until(async () => {
    const v = await evalIn(appT, "document.documentElement.dataset.jhExt || ''");
    if (!v && ++tries % 6 === 0) await evalIn(appT, "location.reload(); 0").catch(() => {});
    return v;
  }, 60000, "the extension reached the app page");
  await evalIn(appT, `window.__states = []; window.addEventListener("message", (e) => { if (e.data && e.data.source === "jh-ext" && e.data.type === "batch-state") window.__states.push(e.data); }); 0`);
  const states = async () => JSON.parse((await evalIn(appT, "JSON.stringify(window.__states.at(-1) || null)")) || "null")?.items.map((i) => i.state).join(",");
  // OJ_EXTRA=15 makes every form about 40 fields long (the form's own ?extra=N), for timing a long form
  const longer = Number(process.env.OJ_EXTRA || 0);
  const packs = realPacks(site, 5).map((p) => (longer ? { ...p, apply_url: `${p.apply_url}?extra=${longer}`, questions: [...p.questions,
    ...Array.from({ length: longer }, (_, i) => [{ id: "x" + (i + 1), label: "Extra text " + (i + 1), kind: "auto", value: "Some answer " + (i + 1) }, { id: "c" + (i + 1), label: "Extra choice " + (i + 1), kind: "auto", value: "Yes" }]).flat()] } : p));
  const t0 = Date.now();
  await evalIn(appT, `window.postMessage({ source: "jh-page", type: "batch-start", payload: { packs: ${JSON.stringify(packs)} } }, location.origin); 0`);
  const tabOf = async (n) => (await targets()).find((x) => x.url.includes(`/acme${n}/jobs/`));
  // form 1 is in front and fills
  await until(async () => (await states())?.startsWith("filled"), 60000, "form 1 filled in front: " + await states());
  const secondsFirst = (Date.now() - t0) / 1000;
  // the others are open, hidden, and not filled; give them time to show they stay so
  await wait(4000);
  assert.equal(await states(), "filled,on_focus,on_focus,on_focus,on_focus");
  for (let n = 2; n <= 5; n++) {
    const tab = await tabOf(n);
    assert.ok(tab, `form ${n} is open`);
    assert.equal(await evalIn(tab, "document.visibilityState"), "hidden", `form ${n} is a tab that is not shown`);
    assert.equal(await evalIn(tab, 'document.querySelector("#first_name").value'), "", `form ${n} is not filled while hidden`);
  }
  // the user switches to each in turn; each must be filled in under a minute once it is shown.
  // Bringing a tab to the front is not enough to make its page "visible" on a Mac: with the display asleep, or another window over the
  // browser's, Chromium counts the whole window as hidden (focus true, visibility "hidden", for as long as one waits). So the browser is
  // also told to treat this one page as shown, whatever its window does. The page turns visible the real way (Chromium changes its
  // state, fires visibilitychange and stops slowing it), and goes back to its tab's own state when the next one is shown.
  let release = () => {};
  t.after(() => release());
  const shown = async (tab) => {
    release();
    await fetch(`${dev}/json/activate/${tab.id}`);
    release = await holdShown(tab);
    await until(async () => await evalIn(tab, "document.visibilityState") === "visible", 10_000, `the browser shows form tab ${tab.url} (this is the test's own switching, nothing about the extension)`);
  };
  const secs = [secondsFirst];
  for (let n = 2; n <= 5; n++) {
    const tab = await tabOf(n);
    await shown(tab);
    const t1 = Date.now();
    try { await until(async () => (await states())?.split(",")[n - 1] === "filled", 60000, `form ${n} filled within 60 s after it was shown`); }
    catch {
      // what the form's tab says at the end, not at the start: was it ever shown (visibility, focus), and what does the extension's panel say
      const seen = await evalIn(tab, `JSON.stringify({ visibility: document.visibilityState, focus: document.hasFocus(), first_name: document.querySelector("#first_name")?.value ?? null,
        panel: (() => { const d = [...document.querySelectorAll("div")].find((x) => x.shadowRoot); return d ? d.shadowRoot.textContent.replace(/\\s+/g, " ").slice(-300) : null; })() })`).catch((e) => String(e));
      assert.fail(`form ${n} filled within 60 s after it was shown. Now: ${await states().catch(() => "?")}; its tab: ${seen}`);
    }
    secs.push((Date.now() - t1) / 1000);
    assert.equal(await evalIn(tab, "document.visibilityState"), "visible");
    assert.deepEqual(JSON.parse(await evalIn(tab, `JSON.stringify((${FORM_STATE.toString()})())`)), FILLED, `form ${n} in full`);
  }
  t.diagnostic(`seconds to fill, forms 1..5 (form 1 in front from the start, the others after being shown): ${secs.map((s) => s.toFixed(1)).join(", ")}`);
  assert.ok(secs.every((s) => s < 60), secs.join());
  assert.equal(posts.filter((p) => p.url === "/api/ext/report").length, 5);
  // nothing in any of the five forms was submitted or clicked by the extension
  for (let n = 1; n <= 5; n++) assert.equal(await evalIn(await tabOf(n), "JSON.stringify([window.__untrusted, window.__submitClicks || 0, window.__submitted || 0])"), "[[],0,0]");
});

// ---- nothing left this computer ----------------------------------------------------------------------------------------
test("no request left this computer: only the local app and the stand-in for the hiring system were ever reached", { skip: skipReal }, async () => {
  // the pages of the first part: nothing but the fixture page itself was answered
  assert.deepEqual(leaks, []);
  // the extension's Chromium: every request went to the app, the stand-in host, or the extension's own pages
  const odd = real.requested.filter((u) => !/^(http:\/\/(127\.0\.0\.1|localhost):\d+\/|https:\/\/job-boards\.greenhouse\.io\/|chrome-extension:\/\/|data:|blob:|about:)/.test(u));
  assert.deepEqual(odd, []);
  assert.ok(real.hits.length > 0 && real.hits.every((h) => h.startsWith("job-boards.greenhouse.io")), "the stand-in host was only asked for the one host name");
  // and a name that is not local does not resolve at all
  const p = await real.ctx.newPage();
  await p.goto(real.site + "/apply");
  assert.equal(await p.evaluate(() => fetch("https://example.com/", { mode: "no-cors" }).then(() => "reached", () => "blocked")), "blocked");
  await p.close();
  if (native) {
    const app = (await native.targets()).find((x) => x.url.startsWith(native.site));
    assert.equal(await native.evalIn(app, `fetch("https://example.com/", { mode: "no-cors" }).then(() => "reached", () => "blocked")`), "blocked");
    assert.ok(native.hits.every((h) => h.startsWith("job-boards.greenhouse.io")));
  }
});

test("the wait helper for the native browser lasts through start-up connection errors, and still fails when the thing never happens", async () => {
  let calls = 0;
  const v = await until(async () => { if (++calls < 3) throw new Error("connection refused"); return "up"; }, 5000, "came up");
  assert.equal(v, "up");
  await assert.rejects(() => until(async () => { throw new Error("connection refused"); }, 700, "never came up"), /never came up/);
  await assert.rejects(() => until(async () => false, 700, "never true"), /never true/);
});
