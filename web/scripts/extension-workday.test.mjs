// The extension's experimental Workday filler (extension/workday.js) on a made-up three-step Workday application
// (scripts/fixtures/extension/workday.html), in headless Chromium with no network. The test clicks Next itself, as the
// user does. Checks: off unless turned on; each step filled when it opens; the two work-authorization questions
// answered only with the profile's own Yes or No; voluntary and other questions left alone; never clicks Next.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const ROOT = path.join(import.meta.dirname, "..", "..");
const FIXTURE = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "extension", "workday.html"), "utf8");
const SCRIPTS = ["fill.js", "workday.js"].map((f) => fs.readFileSync(path.join(ROOT, "extension", f), "utf8"));
const MESSAGES = JSON.parse(fs.readFileSync(path.join(ROOT, "extension", "_locales", "en", "messages.json"), "utf8"));
const URL_ = "https://quillhaven.wd5.myworkdayjobs.com/en-US/QuillhavenCareers/job/US-WA-Seattle/Data-Analyst_R1001/apply/applyManually";

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { /* not installed */ }
let browser = null;
if (chromium) { try { browser = await chromium.launch(); } catch { browser = null; } }
const skip = browser ? false : "Playwright with Chromium is not installed";
test.after(() => browser?.close());

const PROFILE = { first: "Alex", last: "Sample", email: "alex@example.com", phone: "555-123-4567", address1: "1 Example Way",
  city: "Seattle", postal: "98101", school: "Lakeview University", degree: "Master's Degree", authorized: "Yes", sponsor: "" };

async function open({ on = true, profile = PROFILE } = {}) {
  const page = await browser.newPage();
  await page.route("**/*", (r) => (r.request().url() === URL_ ? r.fulfill({ contentType: "text/html", body: FIXTURE }) : r.abort()));
  await page.addInitScript(([pack, messages, on]) => {
    window.__sent = [];
    const runtime = { lastError: null, getManifest: () => ({ version: "test" }),
      sendMessage(m, cb) { window.__sent.push(m); cb(m.type === "get" ? pack : { ok: true }); } };
    const i18n = { getMessage: (k, subs = []) => (messages[k] ? messages[k].message.replace(/\$(\d)/g, (_, i) => subs[i - 1] ?? "") : "") };
    const storage = { local: { get: (k, cb) => cb(on ? { workdayBeta: true } : {}) } };
    Object.defineProperty(window, "chrome", { value: { runtime, i18n, storage }, configurable: true });
    window.__nextByExtension = 0;
    document.addEventListener("click", (e) => { if (!e.isTrusted && e.target.closest?.('[data-automation-id="bottom-navigation-next-button"]')) window.__nextByExtension++; }, true);
  }, [{ key: "x", profile, pdf: Buffer.from("%PDF-1.4\n%made-up\n").toString("base64"), file_name: "Alex_Resume.pdf" }, MESSAGES, on]);
  await page.goto(URL_);
  for (const s of SCRIPTS) await page.addScriptTag({ content: s });
  return page;
}
const val = (page, id) => page.$eval(`[data-automation-id="${id}"]`, (e) => e.value);
const btn = (page, id) => page.$eval(`[data-automation-id="${id}"]`, (e) => e.textContent);
const next = async (page) => { await page.click('[data-automation-id="bottom-navigation-next-button"]'); };

test("off unless the user turned it on: nothing asked for, nothing filled", { skip }, async () => {
  const page = await open({ on: false });
  await page.waitForTimeout(800);
  assert.deepEqual(await page.evaluate(() => window.__sent), []);
  assert.equal(await val(page, "legalNameSection_firstName"), "");
  await page.close();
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
  assert.match(panel, /Workday \(experimental\)/);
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
