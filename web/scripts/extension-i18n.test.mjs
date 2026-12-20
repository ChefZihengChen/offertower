// The language of the extension's own words (panel, settings page): the language of the Open JobHunt page, not of Chrome.
//   1. extension/i18n.js on its own (which language is picked, how $1 / $$ / $name$ are filled in), and the manifest
//      (no web_accessible_resources: a website must not be able to tell the extension is installed);
//   2. the page side (i18n.js + ats.js) on a made-up form in headless Chromium with no network, the background stubbed;
//   3. the real extension loaded into Chromium: the app's page says its language (also when it changes without a reload),
//      the forms opened afterwards speak it, the form's own text stays English, a finished application is still recorded.
// Fictional data only; nothing leaves this computer (every name except 127.0.0.1 does not resolve). Skipped parts need
// Playwright and its Chromium.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { i18nStub, DICT } from "./fixtures/i18n-stub.mjs";

const ROOT = path.join(import.meta.dirname, "..", "..");
const EXT_DIR = path.join(ROOT, "extension");
const FIX = path.join(import.meta.dirname, "fixtures", "extension");
const read = (f) => fs.readFileSync(path.join(EXT_DIR, f), "utf8");
const MANIFEST = JSON.parse(read("manifest.json"));
const SAFE = ["--use-mock-keychain", "--password-store=basic"];
const NO_NET = "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1";
const PDF = Buffer.from("%PDF-1.4\n%made-up\n").toString("base64");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms, what) => { const end = Date.now() + ms; for (;;) { let v = null; try { v = await fn(); } catch { /* not yet */ } if (v) return v; assert.ok(Date.now() < end, what); await wait(250); } };

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { /* not installed */ }
let browser = null;
if (chromium) { try { browser = await chromium.launch({ headless: true, args: [NO_NET, ...SAFE] }); } catch { browser = null; } }
const skip = browser ? false : "Playwright with Chromium is not installed";
test.after(() => browser?.close());

// ---- 1. i18n.js on its own, and the manifest ----------------------------------------------------------------------------------
/** i18n.js in a fresh context, with a stand-in for the parts of chrome it uses: stored = what chrome.storage.local has. */
function loadI18n({ stored = {}, langs = ["en-US"], dict = DICT, i18n = null } = {}) {
  const ctx = { navigator: { languages: langs }, document: { documentElement: {} },
    chrome: { storage: { local: { get: (k, cb) => cb(stored) } }, runtime: { lastError: null, sendMessage: (m, cb) => cb(m.type === "dict" ? dict : null) }, ...(i18n ? { i18n } : {}) } };
  ctx.globalThis = ctx;
  vm.runInNewContext(read("i18n.js"), ctx);
  return { I: ctx.__jhI18n, ctx };
}

test("which language: the page's (ojLang), else the first Chinese or English of the browser's list, else English", () => {
  const { I } = loadI18n();
  const pick = I.pickLang;
  assert.equal(pick("zh", ["en-US"]), "zh", "the app page's language wins over Chrome's");
  assert.equal(pick("en", ["zh-CN"]), "en");
  assert.equal(pick(undefined, ["zh-CN", "en"]), "zh");
  assert.equal(pick(undefined, ["en-GB", "zh-CN"]), "en");
  assert.equal(pick(undefined, ["fr-FR", "zh-TW", "en"]), "zh", "languages that are neither are skipped");
  assert.equal(pick(undefined, ["de-DE", "ja"]), "en", "neither Chinese nor English: English");
  assert.equal(pick(undefined, []), "en");
  assert.equal(pick(undefined, undefined), "en");
  assert.equal(pick("fr", ["zh-CN"]), "zh", "a stored value that is not zh or en is ignored");
  assert.equal(pick(undefined, ["zhx-XX", "en"]), "en", "a language that only starts with the letters zh is not Chinese");
});

test("the words are filled in the way chrome.i18n does: $1..$9, $$, $name$ placeholders, a missing value is empty, other $ stay", () => {
  const { I } = loadI18n();
  const f = (message, subs = [], placeholders) => I.fill({ message, ...(placeholders ? { placeholders } : {}) }, subs);
  assert.equal(f("Filled $1 fields", ["3"]), "Filled 3 fields");
  assert.equal(f("$2 then $1", ["a", "b"]), "b then a");
  assert.equal(f("cost $$5", []), "cost $5");
  assert.equal(f("$$1", ["x"]), "$1", "an escaped dollar sign is not a placeholder");
  assert.equal(f("a $1 b", []), "a  b", "a value that was not given is empty");
  assert.equal(f("100$ and $x", []), "100$ and $x", "a dollar sign on its own stays");
  assert.equal(f("$1$2", ["a$2", "b"]), "a$2b", "what was put in is not looked at again");
  assert.equal(f("Hi $NAME$!", ["Sam"], { name: { content: "$1" } }), "Hi Sam!");
  assert.equal(f("Hi $unknown$!", []), "Hi $unknown$!");
  assert.equal(f("$0", ["a"]), "$0", "there is no $0");
  assert.equal(I.T("filledN", 3), "filledN", "before load(), with no dictionary and no chrome.i18n: the key itself");
});

test("load(): the stored language and the words from the background; without them chrome.i18n answers; with nothing the key itself", async () => {
  const zh = loadI18n({ stored: { ojLang: "zh" }, langs: ["en-US"] });
  assert.equal(await zh.I.load(true), "zh-CN");
  assert.equal(zh.ctx.document.documentElement.lang, "zh-CN", "the settings page gets lang on <html>");
  assert.equal(zh.I.T("filledN", 3), DICT.zh_CN.filledN.message.replace("$1", "3"));
  assert.match(zh.I.T("filledN", 3), /已填好 3 项/);
  const en = loadI18n({ stored: {}, langs: ["en-US"] });
  assert.equal(await en.I.load(), "en");
  assert.equal(en.I.T("filledN", 3), "Fields filled: 3");
  assert.equal(en.I.T("no-such-key"), "no-such-key");
  // a language that lacks a key falls back to English
  const odd = loadI18n({ stored: { ojLang: "zh" }, dict: { en: { onlyEn: { message: "only $1" } }, zh_CN: {} } });
  await odd.I.load();
  assert.equal(odd.I.T("onlyEn", "x"), "only x");
  // no words from the background (it did not answer): chrome.i18n, which is Chrome's own language
  const none = loadI18n({ stored: { ojLang: "zh" }, dict: null, i18n: { getMessage: (k, s) => `chrome:${k}:${s.join(",")}` } });
  assert.equal(await none.I.load(), "zh-CN");
  assert.equal(none.I.T("filledN", 3), "chrome:filledN:3");
  // markers for the company's own text
  assert.equal(none.I.rich(`${none.I.en("A <b>")} and ${none.I.en("")}x`, (s) => s.replace(/</g, "&lt;")), '<span lang="en">A &lt;b></span> and x');
  assert.equal(none.I.plain(none.I.en("A\u0001B")), "AB");
});

test("the manifest: no web_accessible_resources (a website could tell the extension is installed); i18n.js comes before the scripts that use it", () => {
  assert.equal("web_accessible_resources" in MANIFEST, false);
  assert.doesNotMatch(JSON.stringify(MANIFEST), /_locales/);
  for (const cs of MANIFEST.content_scripts) {
    if (cs.js.includes("ats.js") || cs.js.includes("workday.js")) assert.equal(cs.js[0], "i18n.js", cs.js.join());
  }
  const html = read("options.html");
  assert.ok(html.indexOf("i18n.js") > 0 && html.indexOf("i18n.js") < html.indexOf("options.js"));
  assert.equal(MANIFEST.name, "__MSG_extName__", "Chrome draws the name itself, in Chrome's language");
});

// ---- 2. the page side with the background stubbed ---------------------------------------------------------------------------------
const PAGE = "https://job-boards.greenhouse.io/acme/jobs/123";
const QS = [
  { id: "first_name", label: "First Name", kind: "auto", value: "Alex", required: true },
  { id: "last_name", label: "Last Name", kind: "auto", value: "Sample", required: true },
  { id: "email", label: "Email", kind: "auto", value: "alex@example.com", required: true },
  { id: "resume", label: "Resume/CV", kind: "resume", required: true },
  { id: "q_auth", label: "Are you legally authorized to work in the United States?", kind: "profile", check: "legal", value: "Yes", required: true },
  { id: "q_why", label: "Why do you want to work here?", kind: "user", required: true },
];
const leaks = [];
/** The made-up form with ats.js, i18n.js and a stand-in for the background. lang: what the app's page last said (null: never
 *  opened); navLangs: what the browser says; query: "?success=1" shows a success text after the user's Submit. */
async function formPage({ lang = null, navLangs = null, query = "" } = {}) {
  const url = PAGE + query;
  const page = await browser.newPage();
  page.on("requestfinished", (r) => { if (r.url() !== url) leaks.push(r.url()); });
  await page.route("**/*", (r) => (r.request().url() === url
    ? r.fulfill({ contentType: "text/html", body: fs.readFileSync(path.join(FIX, "handsoff-greenhouse.html"), "utf8") })
    : r.abort()));
  await page.addInitScript(([pack, nav]) => {
    window.__sent = [];
    if (nav) Object.defineProperty(navigator, "languages", { get: () => nav, configurable: true });
    const runtime = { lastError: null, getManifest: () => ({ version: "test" }), onMessage: { addListener() {} },
      sendMessage(m, cb) { window.__sent.push(m); cb(m.type === "get" ? structuredClone(pack) : m.type === "last" ? null : { ok: true }); } };
    Object.defineProperty(window, "chrome", { value: { runtime }, configurable: true });
  }, [{ key: "greenhouse:acme:123", pdf: PDF, file_name: "Resume.pdf", profile_url: "http://127.0.0.1:3450/settings", questions: QS }, navLangs]);
  await page.addInitScript(i18nStub, { dict: DICT, lang });
  await page.goto(url);
  for (const f of ["i18n.js", "fill.js", "ats.js"]) await page.addScriptTag({ content: read(f) });
  await page.waitForFunction(() => window.__sent.some((m) => m.type === "filled"), null, { timeout: 25000 });
  return page;
}
const panel = (page) => page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot)?.shadowRoot.textContent.replace(/\s+/g, " ") ?? "");
const rootLang = (page) => page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot)?.shadowRoot.querySelector(".c").getAttribute("lang"));
const FILLED = { zh: /已填好 \d+ 项/, en: /Fields filled: \d+/ };

test("the form's panel speaks the language the app's page last had; the panel root says it", { skip }, async () => {
  const zh = await formPage({ lang: "zh", navLangs: ["en-US"] });
  assert.match(await panel(zh), FILLED.zh, "Chinese although Chrome says English");
  assert.equal(await rootLang(zh), "zh-CN");
  await zh.close();
  const en = await formPage({ lang: "en", navLangs: ["zh-CN"] });
  assert.match(await panel(en), FILLED.en, "English although Chrome says Chinese");
  assert.equal(await rootLang(en), "en");
  await en.close();
});

test("the app's page never opened: the browser's first Chinese or English; neither: English", { skip }, async () => {
  for (const [navLangs, want] of [[["zh-CN", "en"], "zh"], [["fr-FR", "zh-TW"], "zh"], [["en-GB", "zh-CN"], "en"], [["de-DE", "ja-JP"], "en"], [[], "en"]]) {
    const page = await formPage({ lang: null, navLangs });
    assert.match(await panel(page), FILLED[want], JSON.stringify(navLangs));
    assert.equal(await rootLang(page), want === "zh" ? "zh-CN" : "en");
    await page.close();
  }
});

test("in the Chinese panel the form's own words stay as they are and are marked English", { skip }, async () => {
  const page = await formPage({ lang: "zh" });
  const rows = await page.evaluate(() => {
    const root = [...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot;
    return [...root.querySelectorAll("li")].map((li) => ({ label: li.querySelector(".l").textContent, labelLang: li.querySelector(".l").getAttribute("lang"),
      tag: li.querySelector(".t").textContent, valueLangs: [...li.querySelectorAll(".t [lang]")].map((e) => [e.getAttribute("lang"), e.textContent]) }));
  });
  const auth = rows.find((r) => r.label === "Are you legally authorized to work in the United States?");
  assert.ok(auth, "the question is there word for word: " + JSON.stringify(rows.map((r) => r.label)));
  assert.equal(auth.labelLang, "en");
  assert.deepEqual(auth.valueLangs, [["en", "Yes"]], "the value the form shows is English text");
  const why = rows.find((r) => r.label === "Why do you want to work here?");
  assert.equal(why.labelLang, "en");
  assert.match(why.tag, /需要你自己答/, "our own words next to it are Chinese");
  assert.deepEqual(why.valueLangs, []);
  assert.equal(await page.evaluate(() => document.querySelector("#first_name").value), "Alex", "what was typed into the form is not translated");
  await page.close();
});

test("in the Chinese panel a finished application is still recorded as applied (the page's English success text is still recognised)", { skip }, async () => {
  const page = await formPage({ lang: "zh", query: "?success=1" });
  await page.click("#submit");                      // the user's own click: the made-up success text shows
  await page.waitForFunction(() => window.__sent.some((m) => m.type === "applied"), null, { timeout: 20000 });
  assert.equal((await page.evaluate(() => window.__sent.find((m) => m.type === "applied"))).key, "greenhouse:acme:123");
  await page.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && /已记为「已投」/.test(d.shadowRoot.textContent)), null, { timeout: 5000 });
  assert.equal(await page.evaluate(() => window.__submitted ?? 0) || 0, 0, "nothing was submitted by the extension");
  await page.close();
});

// ---- 3. the real extension ------------------------------------------------------------------------------------------------------
const listen = (srv) => new Promise((ok, no) => { srv.on("error", no); srv.listen(0, "127.0.0.1", () => ok(srv.address().port)); });
let real = null;
async function startReal() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oj-i18n-"));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", `${tmp}/k.pem`, "-out", `${tmp}/c.pem`, "-subj", "/CN=job-boards.greenhouse.io", "-days", "1"], { stdio: "ignore" });
  const posts = [];
  // the stand-in for the Open JobHunt app: its <html lang> is what the query asks for (?lang=zh-CN); it answers every post with ok
  const app = http.createServer((req, res) => {
    let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => {
      if (req.method === "POST") { posts.push({ url: req.url, body: JSON.parse(b || "{}") }); res.setHeader("content-type", "application/json"); return res.end('{"ok":true}'); }
      const lang = new URL(req.url, "http://x").searchParams.get("lang");
      res.setHeader("content-type", "text/html"); res.end(`<!doctype html><html${lang ? ` lang="${lang}"` : ""}><body>app</body></html>`);
    });
  });
  const form = fs.readFileSync(path.join(FIX, "handsoff-greenhouse.html"), "utf8");
  const fake = https.createServer({ key: fs.readFileSync(`${tmp}/k.pem`), cert: fs.readFileSync(`${tmp}/c.pem`) }, (req, res) => { res.setHeader("content-type", "text/html"); res.end(form); });
  const appPort = await listen(app), fakePort = await listen(fake);
  const ctx = await chromium.launchPersistentContext(path.join(tmp, "profile"), { channel: "chromium", headless: true,
    args: [`--host-resolver-rules=MAP job-boards.greenhouse.io 127.0.0.1:${fakePort}, MAP * ~NOTFOUND , EXCLUDE 127.0.0.1, EXCLUDE localhost`, "--ignore-certificate-errors",
      `--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`, ...SAFE] });
  let sw = ctx.serviceWorkers()[0];
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 10000 });
  return { ctx, sw, posts, site: `http://127.0.0.1:${appPort}`, id: new URL(sw.url()).host, close: async () => { await ctx.close(); app.close(); fake.close(); } };
}
try { real = browser && process.env.OJ_NO_REAL_EXT !== "1" ? await startReal() : null; } catch { real = null; }
test.after(() => real?.close());
const skipReal = real ? false : "Chromium with the extension loaded (and openssl) is not available";

const packs = (site, n, from, ok = false) => Array.from({ length: n }, (_, i) => { const k = from + i; return { key: `greenhouse:acme${k}:10${k}`, card_id: k, token: "tok" + k, company: "Acme " + k,
  apply_url: `https://job-boards.greenhouse.io/acme${k}/jobs/10${k}${ok ? "?success=1" : ""}`, pdf: PDF, file_name: "Resume.pdf", questions: QS,
  next_url: `${site}/apply/next?from=${k}`, profile_url: `${site}/settings#form-answers` }; });
const storedLang = (sw) => sw.evaluate(async () => (await chrome.storage.local.get("ojLang")).ojLang);
const formTab = (ctx, k) => ctx.pages().find((p) => p.url().includes(`/acme${k}/jobs/`));

test("the real extension: the app's page says its language (also when it changes without a reload), and the forms opened afterwards speak it", { skip: skipReal }, async () => {
  const { ctx, sw, site, posts } = real;
  posts.length = 0;
  const app = await ctx.newPage();
  await app.goto(site + "/?lang=zh-CN");
  await app.waitForFunction(() => document.documentElement.dataset.jhExt, null, { timeout: 10000 });
  await until(async () => (await storedLang(sw)) === "zh", 8000, "the page's language was written down: zh");
  await app.evaluate(() => { window.__states = []; window.addEventListener("message", (e) => { if (e.data?.source === "jh-ext" && e.data.type === "batch-state") window.__states.push(e.data); }); });
  const states = () => app.evaluate(() => window.__states.at(-1)?.items.map((i) => i.state).join(","));
  const waitStates = (want) => until(async () => (await states()) === want, 90000, `wanted ${want}`);
  const send = (type, payload) => app.evaluate(([t, p]) => window.postMessage({ source: "jh-page", type: t, payload: p }, location.origin), [type, payload]);

  // (1) Chinese page: the form opened now is Chinese, though Chrome itself is English
  await send("batch-start", { packs: packs(site, 1, 1) });
  await waitStates("filled");
  const one = formTab(ctx, 1);
  assert.match(await panel(one), FILLED.zh);
  assert.equal(await rootLang(one), "zh-CN");
  // the form's own words stay English and are marked so (the same on the real extension as on the stub)
  const labels = await one.evaluate(() => [...[...document.querySelectorAll("div")].find((d) => d.shadowRoot).shadowRoot.querySelectorAll("li .l")].map((e) => [e.textContent, e.getAttribute("lang")]));
  assert.ok(labels.some(([t, l]) => t === "Are you legally authorized to work in the United States?" && l === "en"), JSON.stringify(labels));

  // (2) the page switches to English without a reload (the app's language switch only changes <html lang>): only the forms opened after it are English
  await app.evaluate(() => { document.documentElement.lang = "en"; });
  await until(async () => (await storedLang(sw)) === "en", 8000, "the change of <html lang> was noticed: en");
  await send("batch-add", { packs: packs(site, 1, 2) });
  await waitStates("filled,filled");
  const two = formTab(ctx, 2);
  assert.match(await panel(two), FILLED.en);
  assert.equal(await rootLang(two), "en");
  assert.match(await panel(one), FILLED.zh, "the form that was already open is not redrawn");

  // (3) back to Chinese; a form that gets finished is still recorded as applied
  await app.evaluate(() => { document.documentElement.lang = "zh-CN"; });
  await until(async () => (await storedLang(sw)) === "zh", 8000, "zh again");
  await send("batch-add", { packs: packs(site, 1, 3, true) });
  await waitStates("filled,filled,filled");
  const three = formTab(ctx, 3);
  assert.match(await panel(three), FILLED.zh);
  await three.bringToFront();
  await three.click("#submit");                       // the user's own click: the made-up success text shows
  await until(() => posts.some((p) => p.url === "/api/ext/applied"), 20000, "the application was recorded");
  await three.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && /已记为「已投」/.test(d.shadowRoot.textContent)), null, { timeout: 10000 });
  await send("batch-end", {});
  for (const k of [1, 2, 3]) await formTab(ctx, k)?.close();
  await app.close();
});

test("the real extension: the settings page speaks the page's language; chrome.i18n and the extension fill the words the same way; a website cannot read the words", { skip: skipReal }, async () => {
  const { ctx, sw, id, site } = real;
  const app = await ctx.newPage();
  await app.goto(site + "/?lang=zh-CN");
  await until(async () => (await storedLang(sw)) === "zh", 8000, "zh");
  const opt = await ctx.newPage();
  await opt.goto(`chrome-extension://${id}/options.html`);
  await opt.waitForFunction(() => document.getElementById("title").textContent !== "", null, { timeout: 8000 });
  assert.equal(await opt.evaluate(() => document.documentElement.lang), "zh-CN");
  assert.equal(await opt.evaluate(() => document.getElementById("title").textContent), DICT.zh_CN.optTitle.message);
  // the language part says which language it is (by its own name) and how to change it on the app's page; no switch of its own
  assert.equal(await opt.evaluate(() => document.getElementById("langNow").textContent), DICT.zh_CN.optLangNow.message.replace("$1", "中文"));
  assert.equal(await opt.evaluate(() => document.getElementById("langHow").textContent), DICT.zh_CN.optLangHow.message);
  assert.equal(await opt.evaluate(() => document.querySelectorAll("select, input[type=radio]").length), 0);
  // the Workday setting was never stored: the box shows as ticked (filling is on by default); stored false: not ticked
  await opt.waitForFunction(() => document.getElementById("workdayBeta").checked, null, { timeout: 3000 });
  await opt.evaluate(() => new Promise((res) => chrome.storage.local.set({ workdayBeta: false }, res)));
  await opt.reload();
  await opt.waitForFunction(() => document.getElementById("title").textContent !== "", null, { timeout: 8000 });
  await opt.waitForFunction(() => !document.getElementById("workdayBeta").checked, null, { timeout: 3000 });
  await opt.evaluate(() => new Promise((res) => chrome.storage.local.remove("workdayBeta", res)));
  // the background hands over exactly what the two files hold
  assert.deepEqual(await opt.evaluate(() => new Promise((res) => chrome.runtime.sendMessage({ type: "dict" }, res))), DICT);
  // the same substitution as Chrome's own, for every message and a few values (Chrome here speaks English: the English messages)
  const diff = await opt.evaluate(() => {
    const subs = ["A", "B", "C"], bad = [];
    const fake = globalThis.__jhI18n;
    return new Promise((res) => chrome.runtime.sendMessage({ type: "dict" }, (d) => {
      for (const [k, e] of Object.entries(d.en)) { const mine = fake.fill(e, subs), theirs = chrome.i18n.getMessage(k, subs); if (mine !== theirs) bad.push([k, mine, theirs]); }
      res(bad);
    }));
  });
  assert.deepEqual(diff, []);
  // back to English: the settings page follows
  await app.evaluate(() => { document.documentElement.lang = "en"; });
  await until(async () => (await storedLang(sw)) === "en", 8000, "en");
  await opt.reload();
  await opt.waitForFunction(() => document.getElementById("title").textContent !== "", null, { timeout: 8000 });
  assert.equal(await opt.evaluate(() => document.documentElement.lang), "en");
  assert.equal(await opt.evaluate(() => document.getElementById("title").textContent), DICT.en.optTitle.message);
  assert.equal(await opt.evaluate(() => document.getElementById("langNow").textContent), DICT.en.optLangNow.message.replace("$1", "English"));
  // a website (here the app's own page) cannot read the extension's files: they are not web-accessible
  const blocked = await app.evaluate((u) => fetch(u).then((r) => `status ${r.status}`).catch(() => "blocked"), `chrome-extension://${id}/_locales/en/messages.json`);
  assert.equal(blocked, "blocked");
  await opt.close();
  await app.close();
});

test("nothing left this computer", { skip }, () => {
  assert.deepEqual(leaks, []);
});
