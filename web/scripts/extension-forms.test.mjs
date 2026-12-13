// The browser extension (extension/fill.js + ats.js) on made-up Greenhouse, Ashby and Lever forms
// (scripts/fixtures/extension/*.html), in a headless Chromium with no network: the pages are served from the fixtures
// and the extension's messages go to a stub instead of its background worker. Checks what it fills, what it leaves to
// the user, what it reports, and that it never submits. Skipped when Playwright and its Chromium are not installed.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const ROOT = path.join(import.meta.dirname, "..", "..");
const FIX = path.join(import.meta.dirname, "fixtures", "extension");
const SCRIPTS = ["fill.js", "ats.js"].map((f) => fs.readFileSync(path.join(ROOT, "extension", f), "utf8"));

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { /* not installed */ }
let browser = null;
if (chromium) { try { browser = await chromium.launch(); } catch { browser = null; } }
const skip = browser ? false : "Playwright with Chromium is not installed";
test.after(() => browser?.close());

const LOCALES = Object.fromEntries(["en", "zh_CN"].map((l) =>
  [l, JSON.parse(fs.readFileSync(path.join(ROOT, "extension", "_locales", l, "messages.json"), "utf8"))]));
const PDF = Buffer.from("%PDF-1.4\n%made-up\n").toString("base64");

/** Open the fixture at url, hand the extension pack, run its scripts, wait for its "filled" report. */
async function run(url, fixture, pack, locale = "zh_CN") {
  const page = await browser.newPage();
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
      sendMessage(m, cb) { window.__sent.push(m); cb(m.type === "get" ? p : m.type === "last" ? null : { ok: true }); },
    };
    Object.defineProperty(window, "chrome", { value: { runtime, i18n }, configurable: true });
  }, [pack, LOCALES[locale]]);
  await page.goto(url);
  for (const s of SCRIPTS) await page.addScriptTag({ content: s });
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
  assert.match(text, /还有 1 项要你处理：/);
  assert.match(text, /需要你自己答/);
  assert.doesNotMatch(text, /\b(?:filledN|tagNeed)\b/, "no message key shows instead of its text");
  await page.close();
});

test("Ashby: fills system fields, a yes/no button and a long answer; leaves the consent box alone", { skip }, async () => {
  const { page, report } = await run("https://jobs.ashbyhq.com/acme/6f1c2b9e", "ashby.html", {
    key: "ashby:acme:6f1c2b9e", pdf: PDF,
    questions: [
      { id: "_systemfield_name", label: "Name", kind: "auto", value: "Alex Sample", required: true },
      { id: "_systemfield_email", label: "Email", kind: "auto", value: "alex@example.com", required: true },
      { id: "_systemfield_resume", label: "Resume", kind: "resume", required: true },
      { id: "q_located", label: "Are you currently located in the United States?", kind: "auto", value: "Yes" },
      { id: "q_why", label: "Why do you want to work here?", kind: "auto", value: "I build data tools and your team ships them." },
    ],
  });
  assert.equal(await val(page, "#_systemfield_name"), "Alex Sample");
  assert.equal(await page.evaluate(() => window.__yes), "Yes");
  assert.equal(await val(page, "#q_why"), "I build data tools and your team ships them.");
  assert.deepEqual(report.failed, []);
  assert.equal(report.resume, true);
  assert.equal(await page.$eval('[name="sms"]', (e) => e.checked), false, "an agreement is never ticked");
  assert.equal(await mark(page, '[name="sms"]'), "consent");
  assert.equal(await page.evaluate(() => !!window.__submitted), false);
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
  assert.match(text, /Filled 5 fields\./);
  assert.match(text, /2 left for you to handle:/);
  assert.match(text, /Yours to answer/);
  assert.doesNotMatch(text, /[\u4e00-\u9fff]/, "nothing in Chinese for an English browser");
  await page.close();
});
