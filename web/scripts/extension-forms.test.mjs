// The browser extension (extension/fill.js + ats.js) on made-up Greenhouse, Ashby and Lever forms
// (scripts/fixtures/extension/*.html), in a headless Chromium with no network: the pages are served from the fixtures
// and the extension's messages go to a stub instead of its background worker. Checks what it fills, what it leaves to
// the user, what it reports, and that it never submits. Nothing leaves this computer: every name except 127.0.0.1 does
// not resolve, every request but the fixture's own is aborted, and the last test checks none got through. Skipped when
// Playwright and its Chromium are not installed.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const ROOT = path.join(import.meta.dirname, "..", "..");
const FIX = path.join(import.meta.dirname, "fixtures", "extension");
import { i18nStub, DICT, langOf } from "./fixtures/i18n-stub.mjs";
const SCRIPTS = ["i18n.js", "fill.js", "ats.js"].map((f) => fs.readFileSync(path.join(ROOT, "extension", f), "utf8"));

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { /* not installed */ }
let browser = null;
if (chromium) { try { browser = await chromium.launch({ headless: true, args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "--use-mock-keychain", "--password-store=basic"] }); } catch { browser = null; } }
const skip = browser ? false : "Playwright with Chromium is not installed";
test.after(() => browser?.close());

const LOCALES = Object.fromEntries(["en", "zh_CN"].map((l) =>
  [l, JSON.parse(fs.readFileSync(path.join(ROOT, "extension", "_locales", l, "messages.json"), "utf8"))]));
const PDF = Buffer.from("%PDF-1.4\n%made-up\n").toString("base64");
const leaks = [];     // requests that were answered although they were not the fixture page itself

/** Open the fixture at url, hand the extension pack, run its scripts, wait for its "filled" report. */
async function run(url, fixture, pack, locale = "zh_CN", wait = true) {
  const page = await browser.newPage();
  page.on("requestfinished", (r) => { if (r.url() !== url) leaks.push(r.url()); });
  await page.route("**/*", (r) => (r.request().url() === url
    ? r.fulfill({ contentType: "text/html", body: fs.readFileSync(path.join(FIX, fixture), "utf8") })
    : r.abort()));
  await page.addInitScript(([p, messages]) => {
    window.__sent = [];
    // chrome.i18n as Chrome gives it to a content script: the browser language's messages.json, $1.. filled in
    const i18n = { getMessage: (k, subs = []) => (messages[k] ? messages[k].message.replace(/\$(\d)/g, (_, i) => subs[i - 1] ?? "") : "") };
    const runtime = {
      lastError: null,
      getManifest: () => ({ version: "test" }),
      // (p.__recheck: the answers queued for "recheck", the page's question whether filling is still allowed; then ok)
      sendMessage(m, cb) { window.__sent.push(m); cb(m.type === "get" ? structuredClone(p) : m.type === "last" ? null
        : m.type === "recheck" && p.__recheck && ![...document.querySelectorAll("input[type=file]")].some((i) => i.files.length) ? { ok: true }   // (queued answers are for after the resume is in)
        : m.type === "recheck" && window.__rq.length ? window.__rq.shift() : { ok: true }); },
    };
    window.__rq = [...(p.__recheck || [])];
    Object.defineProperty(window, "chrome", { value: { runtime, i18n }, configurable: true });
  }, [pack, LOCALES[locale]]);
  await page.addInitScript(i18nStub, { dict: DICT, lang: langOf(locale) });   // (the page's language, as site.js would have written it down)
  await page.goto(url);
  for (const s of SCRIPTS) await page.addScriptTag({ content: s });
  if (!wait) return { page };
  await page.waitForFunction(() => window.__sent.some((m) => m.type === "filled"), null, { timeout: 20000 });
  const report = await page.evaluate(() => window.__sent.find((m) => m.type === "filled").data);
  return { page, report };
}

/** The text of the extension's own panel (in a shadow root on the page). */
const panel = (page) => page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot)?.shadowRoot.textContent ?? "");
const val = (page, sel) => page.$eval(sel, (e) => e.value);
const mark = (page, sel) => page.$eval(sel, (e) => e.closest("[data-jh]")?.getAttribute("data-jh") ?? null);

test("Greenhouse: fills text, phone, dropdowns and the resume; leaves sponsorship and EEO to the user", { skip }, async () => {
  const { page, report } = await run("https://job-boards.greenhouse.io/acme/jobs/123", "greenhouse.html", {
    key: "greenhouse:acme:123", pdf: PDF, file_name: "Resume.pdf",
    questions: [
      { id: "first_name", label: "First Name", kind: "auto", value: "Alex", required: true },
      { id: "last_name", label: "Last Name", kind: "auto", value: "Sample", required: true },
      { id: "email", label: "Email", kind: "auto", value: "alex@example.com", required: true },
      { id: "phone", label: "Phone", kind: "auto", value: "+1 555-123-4567" },
      { id: "resume", label: "Resume/CV", kind: "resume", required: true },
      { id: "question_1", label: "LinkedIn Profile", kind: "auto", value: "https://www.linkedin.com/in/example" },
      { id: "question_2", label: "Are you legally authorized to work in the United States?", kind: "auto", value: "Yes", required: true },
      { id: "question_3", label: "Will you now or in the future require sponsorship?", kind: "user", required: true },
      { id: "gender", label: "Gender", kind: "user", section: "EEO" },
    ],
  });
  assert.equal(await val(page, "#first_name"), "Alex");
  assert.equal(await val(page, "#email"), "alex@example.com");
  assert.equal(await val(page, "#phone"), "(555) 123-4567");
  assert.equal(await val(page, "#question_1"), "https://www.linkedin.com/in/example");
  assert.equal(await page.$eval(".select__single-value", (e) => e.textContent), "Yes");
  assert.equal(await page.$eval("#resume", (e) => e.files.length), 1);
  assert.deepEqual(report.failed, [], "nothing reported as not filled, the reformatted phone included");
  assert.equal(report.filled, 6);
  assert.equal(report.resume, true);
  assert.equal(await mark(page, "#question_3"), "need");
  assert.equal(await mark(page, "#gender"), "voluntary");
  assert.equal(await val(page, "#question_3"), "", "a question only the user can answer stays empty");
  assert.equal(await page.evaluate(() => !!window.__submitted), false);
  const text = await panel(page);
  assert.match(text, /已填好 6 项，简历已上传。/);
  assert.match(text, /要你处理 1 项/);
  assert.match(text, /需要你自己答/);
  assert.doesNotMatch(text, /\b(?:filledN|tagNeed)\b/, "no message key shows instead of its text");
  await page.close();
});

// The ids of the made-up Ashby form (fixtures/extension/ashby.html), built the way the real ones are
const U = (n, z = "a") => `2b9c1d3e-000${n}-4a00-8a00-0000000000${z}${n}`;
const ASHBY_URL = "https://jobs.ashbyhq.com/acme/6f1c2b9e";
const ASHBY_KEY = "ashby:acme:6f1c2b9e";
const SPONSOR = "Will you now or in the future require sponsorship for employment visa status to work in this location?";
const picked = (page) => page.evaluate(() => window.__picked);
const pressed = (page) => page.evaluate(() => [...document.querySelectorAll("button[aria-pressed='true']")].map((b) => b.dataset.option));

test("Ashby (real structure): every Yes / No question is filled although each has a hidden checkbox; the single visible consent box is left to the user", { skip }, async () => {
  const { page, report } = await run(ASHBY_URL, "ashby.html", {
    key: ASHBY_KEY, pdf: PDF,
    questions: [
      { id: "_systemfield_name", label: "Name", kind: "auto", value: "Alex Sample", required: true },
      { id: "_systemfield_email", label: "Email", kind: "auto", value: "alex@example.com", required: true },
      { id: "_systemfield_resume", label: "Resume", kind: "resume", required: true },
      { id: U(1), label: "Are you legally authorized to work in the United States?", kind: "profile", check: "legal", value: "Yes", required: true },
      { id: U(2), label: SPONSOR, kind: "profile", check: "legal", value: "Yes", required: true },
      { id: U(3), label: "Why do you want to work here?", kind: "auto", value: "I build data tools and your team ships them." },
      { id: U(4), label: "How did you hear about us?", kind: "auto", value: "Website" },
      { id: U(5, "b"), label: SPONSOR, kind: "user", required: true },
      { id: U(6, "c"), label: "Which ethnicity(ies) do you identify with?", type: "multi", kind: "profile", check: "voluntary", value: "Asian" },
    ],
  }, "en");
  assert.equal(await val(page, "#_systemfield_name"), "Alex Sample");
  assert.deepEqual({ ...(await picked(page)) }, { auth: "yes", sponsor_us: "yes" }, "the two standard legal questions are answered; the Canada one is not");
  assert.equal(await mark(page, `[name="${U(1)}"]`), "check", "marked for the user to check");
  assert.equal(await mark(page, `[name="${U(2)}"]`), "check");
  assert.equal(await val(page, `[id="${U(3)}"]`), "I build data tools and your team ships them.");
  assert.equal(await page.$eval('input[value="Website"]', (e) => e.checked), true);
  assert.equal(await page.$eval('input[name="Asian"]', (e) => e.checked), true);
  assert.equal(await page.$eval('input[name="White"]', (e) => e.checked), false);
  assert.equal(await mark(page, `[name="${U(5, "b")}"]`), "need", "the question left to the user is marked red");
  assert.deepEqual(report.failed, []);
  assert.equal(report.resume, true);
  assert.equal(await page.$eval('[name="sms"]', (e) => e.checked), false, "an agreement is never ticked");
  assert.equal(await mark(page, '[name="sms"]'), "consent");
  assert.equal(await page.evaluate(() => !!window.__submitted), false);
  const text = await panel(page);
  assert.equal(text.split("Terms").length - 1, 1, "only the text-message consent is a 'terms' row, no Yes / No question");
  await page.close();
});

test("Ashby: after a pause, the Yes / No the person pressed meanwhile is kept and the others are filled as one fill would", { skip }, async () => {
  const questions = [
    { id: "_systemfield_name", label: "Name", kind: "auto", value: "Alex Sample", required: true },
    { id: "_systemfield_resume", label: "Resume", kind: "resume", required: true },
    { id: U(1), label: "Are you legally authorized to work in the United States?", kind: "profile", check: "legal", value: "Yes", required: true },
    { id: U(2), label: SPONSOR, kind: "profile", check: "legal", value: "Yes", required: true },
  ];
  const { page } = await run(ASHBY_URL, "ashby.html", { key: ASHBY_KEY, pdf: PDF, questions, __recheck: [{ blocked: "unconfirmed" }] }, "en", false);
  await page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.querySelector("[data-retry]")), null, { timeout: 15000 });
  await page.click('button[onclick="pick(this, \'sponsor_us\')"][data-option="no"]');     // the person answers the sponsorship question themselves
  await page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelector("[data-retry]").click());
  await page.waitForFunction(() => window.__sent.some((m) => m.type === "filled"), null, { timeout: 25000 });
  assert.deepEqual({ ...(await picked(page)) }, { sponsor_us: "no", auth: "yes" }, "their No stays; the question they left is answered");
  const report = await page.evaluate(() => window.__sent.find((m) => m.type === "filled").data);
  assert.equal(report.check, 1, "only the question the extension answered is yellow");
  await page.close();
});

test("Ashby: two sections with the same question title: each answer goes to its own question, found by id", { skip }, async () => {
  const { page } = await run(ASHBY_URL, "ashby.html", {
    key: ASHBY_KEY,
    questions: [
      { id: U(5, "b"), label: SPONSOR, kind: "profile", check: "legal", value: "No", required: true },
      { id: U(2), label: SPONSOR, kind: "profile", check: "legal", value: "Yes", required: true },
    ],
  }, "en");
  assert.deepEqual({ ...(await picked(page)) }, { sponsor_us: "yes", sponsor_ca: "no" });
  assert.equal(await mark(page, `[name="${U(2)}"]`), "check");
  assert.equal(await mark(page, `[name="${U(5, "b")}"]`), "check");
  await page.close();
});

test("Ashby: when only the title can find a question and two share it, they go in order; when the counts differ, none is filled and all are red", { skip }, async () => {
  // an ordinary question (not a legal one) goes by order
  const two = await run(ASHBY_URL, "ashby.html", {
    key: ASHBY_KEY,
    questions: [
      { id: "gone-1", label: SPONSOR, kind: "auto", value: "Yes", required: true },
      { id: "gone-2", label: SPONSOR, kind: "auto", value: "No", required: true },
    ],
  }, "en");
  assert.deepEqual({ ...(await picked(two.page)) }, { sponsor_us: "yes", sponsor_ca: "no" }, "first to first, second to second");
  await two.page.close();
  // a legal question is never matched by order (the pack's order may not be the page's): both stay empty and red
  const legal = await run(ASHBY_URL, "ashby.html", {
    key: ASHBY_KEY,
    questions: [
      { id: "gone-2", label: SPONSOR, kind: "profile", check: "legal", value: "No", required: true },
      { id: "gone-1", label: SPONSOR, kind: "profile", check: "legal", value: "Yes", required: true },
    ],
  }, "en");
  assert.deepEqual({ ...(await picked(legal.page)) }, {}, "legal questions are not matched by order");
  assert.deepEqual(legal.report.failed.sort(), ["gone-1", "gone-2"]);
  await legal.page.close();
  // one question in the pack, its id not on the page, and two boxes with that title: not filled into the first one
  const one = await run(ASHBY_URL, "ashby.html", {
    key: ASHBY_KEY,
    questions: [{ id: "gone-1", label: SPONSOR, kind: "profile", check: "legal", value: "Yes", required: true }],
  }, "en");
  assert.deepEqual({ ...(await picked(one.page)) }, {}, "two boxes share the title: no guess");
  assert.deepEqual(one.report.failed, ["gone-1"]);
  await one.page.close();
  const three = await run(ASHBY_URL, "ashby.html", {
    key: ASHBY_KEY,
    questions: [
      { id: "gone-1", label: SPONSOR, kind: "profile", check: "legal", value: "Yes" },
      { id: "gone-2", label: SPONSOR, kind: "profile", check: "legal", value: "No" },
      { id: "gone-3", label: SPONSOR, kind: "profile", check: "legal", value: "No" },
    ],
  }, "en");
  assert.deepEqual({ ...(await picked(three.page)) }, {}, "never a guess at which section is meant");
  assert.deepEqual(three.report.failed, ["gone-1", "gone-2", "gone-3"]);
  assert.deepEqual(await pressed(three.page), []);
  await three.page.close();
});

test("Greenhouse and Lever: a question found only by its title is not filled when two boxes on the page have that title", { skip }, async () => {
  for (const [url, key] of [["https://job-boards.greenhouse.io/acme/jobs/123", "greenhouse:acme:123"], ["https://jobs.lever.co/acme/1a2b3c4d", "lever:acme:1a2b3c4d"]]) {
    const { page, report } = await run(url, "dup-title.html", {
      key,
      questions: [
        { id: "x-gone", label: "Notice period", kind: "auto", value: "2 weeks" },
        { id: "only_one", label: "Favourite tool", kind: "auto", value: "SQL" },
      ],
    }, "en");
    assert.equal(await val(page, "#dup_a"), "", url);
    assert.equal(await val(page, "#dup_b"), "", url);
    assert.equal(await val(page, "#only_one"), "SQL", "a question found by its id is still filled");
    assert.deepEqual(report.failed, ["x-gone"], url);
    await page.close();
  }
});

test("Ashby: pressing Yes or No (a button with no type) is not a submit: nothing is recorded as applied", { skip }, async () => {
  const { page } = await run(ASHBY_URL, "ashby.html", {
    key: ASHBY_KEY,
    questions: [{ id: U(1), label: "Are you legally authorized to work in the United States?", kind: "profile", check: "legal", value: "Yes" }],
  }, "en");
  // a page that says "thank you for applying" and a user who then presses No
  await page.evaluate(() => { document.body.insertAdjacentHTML("beforeend", "<p>Thank you for applying</p>"); document.querySelector('[data-option="no"]').click(); });
  await page.waitForTimeout(3000);
  assert.equal(await page.evaluate(() => window.__sent.some((m) => m.type === "applied")), false);
  assert.equal(await page.evaluate(() => !!window.__submitted), false);
  await page.close();
});

test("Ashby: a lone visible checkbox is the user's, even when the pack carries a value for it", { skip }, async () => {
  const { page } = await run(ASHBY_URL, "ashby.html", {
    key: ASHBY_KEY,
    questions: [{ id: "sms", label: "Keep me posted", kind: "auto", value: "Yes" }],
  }, "en");
  assert.equal(await page.$eval('[name="sms"]', (e) => e.checked), false);
  assert.equal(await mark(page, '[name="sms"]'), "consent");
  await page.close();
});

test("Lever: fills inputs by name and a radio question; reports a missing resume and the user's question (in English)", { skip }, async () => {
  const { page, report } = await run("https://jobs.lever.co/acme/1a2b3c4d", "lever.html", {
    key: "lever:acme:1a2b3c4d",
    questions: [
      { id: "name", label: "Full name", kind: "auto", value: "Alex Sample", required: true },
      { id: "email", label: "Email", kind: "auto", value: "alex@example.com", required: true },
      { id: "phone", label: "Phone", kind: "auto", value: "(555) 123-4567" },
      { id: "urls[LinkedIn]", label: "LinkedIn URL", kind: "auto", value: "https://www.linkedin.com/in/example" },
      { id: "cards[abc][field0]", label: "Are you authorized to work in the US?", kind: "auto", value: "Yes" },
      { id: "cards[abc][field1]", label: "What is your visa status?", kind: "user" },
      { id: "nowhere", label: "A question this page does not have", kind: "auto", value: "x" },
    ],
  }, "en");
  assert.equal(await val(page, '[name="name"]'), "Alex Sample");
  assert.equal(await val(page, '[name="urls[LinkedIn]"]'), "https://www.linkedin.com/in/example");
  assert.equal(await page.$eval('[name="cards[abc][field0]"][value="Yes"]', (e) => e.checked), true);
  assert.equal(await mark(page, '[name="cards[abc][field1]"]'), "need");
  assert.deepEqual(report.failed, ["nowhere"]);
  assert.equal(report.filled, 5);
  assert.equal(report.resume, false);
  assert.equal(await page.evaluate(() => !!window.__submitted), false);
  const text = await panel(page);
  assert.match(text, /Fields filled: 5\./);
  assert.match(text, /Needs you: 2/);
  assert.match(text, /Yours to answer/);
  assert.doesNotMatch(text, /[一-鿿]/, "nothing in Chinese for an English browser");
  await page.close();
});

test("no request left this computer", { skip }, () => {
  assert.deepEqual(leaks, []);
});
