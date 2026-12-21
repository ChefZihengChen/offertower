// The phone number the extension writes (extension/fill.js setText, ats.js greenhouseCountry, workday.js): a form that has a country
// control of its own gets the national number only (no "1" in front of the box), a form without one gets the number as written,
// a number of another country is never cut, and filling the same form again leaves the same number. Made-up forms in a headless
// Chromium with no network (fixtures/extension/greenhouse-phone.html, greenhouse.html). Skipped without Playwright.
// OJ_TEST_FILL_JS=<path> runs the same checks against another copy of fill.js (to see what the old one did).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { i18nStub, DICT, langOf } from "./fixtures/i18n-stub.mjs";

const ROOT = path.join(import.meta.dirname, "..", "..");
const FIX = path.join(import.meta.dirname, "fixtures", "extension");
const read = (f) => fs.readFileSync(f, "utf8");
const SCRIPTS = [path.join(ROOT, "extension", "i18n.js"), process.env.OJ_TEST_FILL_JS || path.join(ROOT, "extension", "fill.js"), path.join(ROOT, "extension", "ats.js")].map(read);
const MESSAGES = JSON.parse(read(path.join(ROOT, "extension", "_locales", "en", "messages.json")));

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { /* not installed */ }
let browser = null;
if (chromium) { try { browser = await chromium.launch({ headless: true, args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "--use-mock-keychain", "--password-store=basic"] }); } catch { browser = null; } }
const skip = browser ? false : "Playwright with Chromium is not installed";
test.after(() => browser?.close());

const URL_ = "https://job-boards.greenhouse.io/acme/jobs/123";
async function open(fixture, phone, times = 1, country = "") {
  const page = await browser.newPage();
  if (country) await page.addInitScript((c) => { window.__country = c; }, country);
  await page.route("**/*", (r) => (r.request().url() === URL_ ? r.fulfill({ contentType: "text/html", body: read(path.join(FIX, fixture)) }) : r.abort()));
  const pack = { key: "greenhouse:acme:123", questions: [
    { id: "first_name", label: "First Name", kind: "auto", value: "Alex", required: true },
    { id: "phone", label: "Phone", kind: "auto", value: phone }] };
  await page.addInitScript(([p, messages]) => {
    window.__sent = [];
    const i18n = { getMessage: (k, subs = []) => (messages[k] ? messages[k].message.replace(/\$(\d)/g, (_, i) => subs[i - 1] ?? "") : "") };
    const runtime = { lastError: null, getManifest: () => ({ version: "test" }),
      sendMessage(m, cb) { window.__sent.push(m); cb(m.type === "get" ? structuredClone(p) : m.type === "last" ? null : { ok: true }); } };
    Object.defineProperty(window, "chrome", { value: { runtime, i18n }, configurable: true });
  }, [pack, MESSAGES]);
  await page.addInitScript(i18nStub, { dict: DICT, lang: langOf("en") });
  await page.goto(URL_);
  for (let i = 0; i < times; i++) {
    await page.evaluate(() => { window.__sent.length = 0; delete globalThis.__jhHb; delete globalThis.__jhRan; });      // (__jhRan: a page fills once per load; taken off, the same form is filled again)
    for (const s of SCRIPTS) await page.addScriptTag({ content: s });
    await page.waitForFunction(() => window.__sent.some((m) => m.type === "filled"), null, { timeout: 20000 });
    await page.evaluate(() => { clearInterval(globalThis.__jhHb); });
  }
  return page;
}
const phoneOf = (page) => page.$eval("#phone", (e) => e.value);
const digits = (s) => s.replace(/\D/g, "");

for (const written of ["+1 617 555 0123", "16175550123", "(617) 555-0123", "+1 (617) 555-0123", "617-555-0123"]) {
  test(`country dropdown next to the phone box: "${written}" leaves "(617) 555-0123", no extra 1`, { skip, timeout: 60000 }, async () => {
    const page = await open("greenhouse-phone.html", written);
    assert.equal(await phoneOf(page), "(617) 555-0123");
    assert.equal(await page.$eval(".select__single-value", (e) => e.textContent), "United States");
    assert.equal(await page.evaluate(() => !!window.__submitted), false);
    await page.close();
  });
}

test("the same form filled three times keeps the same number", { skip, timeout: 90000 }, async () => {
  const page = await open("greenhouse-phone.html", "+1 617 555 0123", 3);
  assert.equal(await phoneOf(page), "(617) 555-0123");
  await page.close();
});

for (const written of ["+86 138 0013 8000", "+44 7911 123456"]) {
  test(`a number of another country keeps every digit: ${written}`, { skip, timeout: 60000 }, async () => {
    const page = await open("greenhouse-phone.html", written);
    assert.equal(digits(await phoneOf(page)), digits(written));
    await page.close();
  });
}

for (const country of ["United States", "United States +1"]) {
  test(`the form already shows "${country}": the national number, also after filling again`, { skip, timeout: 60000 }, async () => {
    const page = await open("greenhouse-phone.html", "+1 617 555 0123", 2, country);
    assert.equal(digits(await phoneOf(page)), "6175550123");
    await page.close();
  });
}

test("the form already shows another country: a +1 number keeps its code (cut, it would be a number of that country)", { skip, timeout: 60000 }, async () => {
  for (const country of ["China", "United Kingdom +44"]) {
    const page = await open("greenhouse-phone.html", "+1 617 555 0123", 1, country);
    assert.equal(await phoneOf(page), "+1 617 555 0123", country);
    await page.close();
  }
});

test("no country control of its own: the number goes in as written, and refilling does not add a digit", { skip, timeout: 90000 }, async () => {
  for (const [written, shown] of [["+1 617 555 0123", "(617) 555-0123"], ["+86 138 0013 8000", "+86 138 0013 8000"]]) {
    const page = await open("greenhouse.html", written, 2);
    assert.equal(await phoneOf(page), shown);
    await page.close();
  }
});
