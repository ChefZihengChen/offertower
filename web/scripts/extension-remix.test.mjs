// The browser extension on Greenhouse's newer page markup (12-23, Zane's Robinhood application): the voluntary questions outside
// .field-wrapper, a red question turning green once the user fills it (and red again when emptied), and the confirmation page. Harness as in extension-forms.test.mjs:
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
const mark = (page, sel) => page.$eval(sel, (e) => e.closest("[data-jh]")?.getAttribute("data-jh") ?? null);


const GH = "https://job-boards.greenhouse.io/embed/job_app?for=acme&token=123";
const PACK = { key: "greenhouse:acme:123", questions: [
  { id: "first_name", label: "First Name", kind: "profile", value: "Alex", required: true },
  { id: "resume", label: "Resume/CV", kind: "resume", required: true },
  { id: "question_9", label: "Which team referred you?", kind: "user", required: true },
  { id: "question_8", label: "Are you willing to work from the office?", kind: "user", required: true },
  { id: "1258", label: "What is your race or ethnicity?", kind: "profile", check: "voluntary", value: "East Asian", section: "Demographic", required: true },
  { id: "1465", label: "Do you identify as part of the LGBTQ+ community?", kind: "profile", check: "voluntary", value: "I don't wish to answer", section: "Demographic" },
] };
const sv = (page, id) => page.evaluate((i) => document.getElementById(i).closest(".select__container").querySelector(".select__single-value")?.textContent ?? "", id);

test("Greenhouse's newer markup: the voluntary questions with no .field-wrapper are filled, read back and marked to check", { skip }, async () => {
  const { page, report } = await run(GH, "greenhouse-remix.html", PACK);
  assert.equal(await sv(page, "1258"), "East Asian");
  assert.equal(await sv(page, "1465"), "I don't wish to answer");
  assert.deepEqual(report.failed, [], "read back from the question's own box, not reported as not filled");
  assert.equal(report.check, 2);
  assert.equal(await mark(page, "[id=\"1258\"]"), "check");
  assert.equal(await mark(page, "[id=\"1465\"]"), "check");
  assert.equal(await page.evaluate(() => !!window.__submitted), false);
  await page.close();
});

test("a red question the user fills turns green, and red again when they empty it", { skip }, async () => {
  const { page } = await run(GH, "greenhouse-remix.html", PACK);
  assert.equal(await mark(page, "#question_9"), "need");
  assert.equal(await mark(page, "#question_8"), "need");
  assert.equal(await mark(page, "#resume"), "resume");
  await page.click("#question_9");
  await page.keyboard.type("Payments");
  await page.waitForFunction(() => document.getElementById("question_9").closest("[data-jh]")?.getAttribute("data-jh") === "answered", null, { timeout: 4000 });
  assert.match(await panel(page), /你已填好 1 项/);
  assert.match(await panel(page), /要你处理 2 项/);
  // a dropdown: the choice shows a moment later (looked at once a second too)
  await page.click("#question_8");
  await page.keyboard.type("Ye");
  await page.click(".select__option");
  await page.waitForFunction(() => document.getElementById("question_8").closest("[data-jh]")?.getAttribute("data-jh") === "answered", null, { timeout: 4000 });
  // emptied again: red
  await page.fill("#question_9", "");
  await page.waitForFunction(() => document.getElementById("question_9").closest("[data-jh]")?.getAttribute("data-jh") === "need", null, { timeout: 4000 });
  await page.evaluate(() => window.__set_question_8(""));
  await page.waitForFunction(() => document.getElementById("question_8").closest("[data-jh]")?.getAttribute("data-jh") === "need", null, { timeout: 4000 });
  assert.match(await panel(page), /要你处理 3 项/);
  // the resume box's own help text (".pdf, .docx") is not a file: it stays red until a file is in, also when the page adds a line inside the box
  assert.equal(await mark(page, "#resume"), "resume");
  await page.evaluate(() => document.querySelector("#resume ~ .help").insertAdjacentHTML("beforebegin", '<p class="error">This field is required</p>'));
  await page.click("#resume").catch(() => {});
  await page.waitForTimeout(1500);
  assert.equal(await mark(page, "#resume"), "resume");
  await page.setInputFiles("#resume", { name: "Resume.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n") });
  await page.click("#resume").catch(() => {});
  await page.waitForFunction(() => document.getElementById("resume").closest("[data-jh]")?.getAttribute("data-jh") === "answered", null, { timeout: 4000 });
  assert.equal(await page.evaluate(() => !!window.__submitted), false);
  await page.close();
});

test("a box the page filled itself stays red when the user only clicks in it", { skip }, async () => {
  const { page } = await run(GH, "greenhouse-remix.html", { ...PACK, questions: [...PACK.questions, { id: "question_10", label: "Website", kind: "user", required: true }] });
  assert.equal(await mark(page, "#question_10"), "need");
  await page.click("#question_10");
  await page.waitForTimeout(1500);
  assert.equal(await mark(page, "#question_10"), "need", "the page's own \"https://\" is not the user's answer");
  await page.keyboard.type("mei.example.com");
  await page.waitForFunction(() => document.getElementById("question_10").closest("[data-jh]")?.getAttribute("data-jh") === "answered", null, { timeout: 4000 });
  assert.equal(await page.evaluate(() => !!window.__submitted), false);
  await page.close();
});

test("Greenhouse's confirmation page for the job is recorded as applied, not taken for a missing form", { skip }, async () => {
  const url = "https://job-boards.greenhouse.io/embed/job_app/confirmation?for=acme&token=123";
  const { page } = await run(url, "greenhouse-confirmation.html", { ...PACK, next_url: "http://127.0.0.1:3000/apply/next?from=1" }, "zh_CN", false);
  await page.waitForFunction(() => window.__sent.some((m) => m.type === "applied"), null, { timeout: 10000 });
  assert.equal(await page.evaluate(() => window.__sent.find((m) => m.type === "applied").how), "page");
  const text = await panel(page);
  assert.doesNotMatch(text, /没在这一页找到申请表/);
  await page.close();
});

test("nothing left the machine", { skip }, () => assert.deepEqual(leaks, []));
