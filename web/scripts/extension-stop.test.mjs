// Stopping one job versus stopping all AI, in the browser extension (extension/background.js, ats.js).
// The app answers the extension's "may I still fill?" question (POST /api/ext/allowed) with a 403 that says why:
//   { code: "card_stopped", card_id: N }  only that job's AI is stopped: only that job's pack and form stop, every other form goes on;
//   { code: "ai_stopped" }                all AI (or the whole "fill forms" kind) is stopped: everything stops;
//   any other 403 (no code: an older app, or fill_not_allowed): everything stops, as before.
// 1. background.js with a stand-in for Chrome's API (two forms at once, only one stopped);
// 2. the page side (ats.js) on a made-up form in headless Chromium with no network: the words the form shows.
// Made-up data only; nothing here goes to a real site and nothing is submitted.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { i18nStub, DICT, langOf } from "./fixtures/i18n-stub.mjs";

const ROOT = path.join(import.meta.dirname, "..", "..");
const FIX = path.join(import.meta.dirname, "fixtures", "extension");
const read = (f) => fs.readFileSync(path.join(ROOT, "extension", f), "utf8");
const LOCALES = Object.fromEntries(["en", "zh_CN"].map((l) => [l, JSON.parse(read(`_locales/${l}/messages.json`))]));

// ---- 1. the background -----------------------------------------------------------------------------------------------
/** background.js with a stand-in for Chrome. app.answer(token) gives the app's answer for a pack: "yes", or a 403 body (an object), or "403" (no body). */
function background() {
  const store = {}, tabs = new Map(), pushed = [];
  let listener = null, nextId = 100;
  const app = { answer: () => "yes", asked: [] };
  const chrome = {
    storage: { session: {
      get: async (k) => (k === null ? { ...store } : Object.fromEntries([].concat(k).map((n) => [n, store[n]]))),
      set: async (o) => { Object.assign(store, structuredClone(o)); },
      remove: async (ks) => { for (const k of [].concat(ks)) delete store[k]; },
    } },
    tabs: {
      create: async (o) => { const t = { id: nextId++, windowId: 1, url: o.url, active: !!o.active }; tabs.set(t.id, t); return t; },
      get: async (id) => { if (!tabs.has(id)) throw new Error("no tab"); return tabs.get(id); },
      update: async (id, o) => Object.assign(tabs.get(id), o),
      sendMessage: async (id, m) => { pushed.push({ id, m }); },
      onRemoved: { addListener() {} }, onActivated: { addListener() {} }, onUpdated: { addListener() {} },
    },
    windows: { update: async () => ({}) },
    runtime: { onMessage: { addListener: (f) => { listener = f; } }, getManifest: () => ({ version: "0.4.0" }) },
  };
  const fetch = async (url, init) => {
    if (!url.endsWith("/api/ext/allowed")) return { ok: true };
    const token = JSON.parse(init.body).token;
    app.asked.push(token);
    const a = app.answer(token);
    if (a === "yes") return { ok: true, status: 200, json: async () => ({ ok: true }) };
    if (a === "403") return { ok: false, status: 403, json: async () => { throw new Error("no body"); } };
    return { ok: false, status: 403, json: async () => a };
  };
  vm.runInNewContext(read("background.js"), { chrome, fetch, URL, Date, console, structuredClone, Promise, setTimeout, clearTimeout, AbortController });
  const send = (m, url, tab) => new Promise((ok) => { listener(m, { url, tab }, (v) => ok(v === undefined ? v : JSON.parse(JSON.stringify(v)))); });
  return { send, store, pushed, app, tabs };
}
const APP = "http://127.0.0.1:3450/apply";
const APP_TAB = { id: 7, windowId: 1 };
const KEY = (n) => `greenhouse:acme${n}:10${n}`;
const at = (n) => `https://job-boards.greenhouse.io/acme${n}/jobs/10${n}`;
const pk = (n) => ({ key: KEY(n), card_id: n, token: `tok${n}`, company: `Acme ${n}`, apply_url: at(n), pdf: "JVBERi0=",
  questions: [{ id: "email", value: "alex@example.com" }], next_url: "http://127.0.0.1:3450/apply/next?from=" + n, profile_url: "http://127.0.0.1:3450/settings" });
const TAB = (n) => 100 + n - 1;           // the stand-in numbers tabs from 100, in the order the batch opens them
const get = (x, n) => x.send({ type: "get", key: KEY(n) }, at(n), { id: TAB(n) });
const recheck = (x, n) => x.send({ type: "recheck", key: KEY(n) }, at(n), { id: TAB(n) });
const report = (x, n) => x.send({ type: "filled", key: KEY(n), data: { filled: 9, failed: [], left: 1, check: 2, captcha: false, resume: true, ms: 500 } }, at(n), { id: TAB(n) });
const packsLeft = (x) => Object.keys(x.store).filter((k) => k.startsWith("job:")).sort();
const told = (x) => x.pushed.filter((p) => p.m.type === "revoked").map((p) => [p.id, p.m.scope || null]);
const states = async (x) => (await x.send({ type: "batch-get" }, APP, APP_TAB)).items.map((i) => [i.card_id, i.state]);

async function twoForms() {
  const x = background();
  const r = await x.send({ type: "batch-start", packs: [pk(1), pk(2)] }, APP, APP_TAB);
  assert.equal(r.ok, true);
  // both forms have their pack and are being filled (a pack was handed to each page)
  assert.equal((await get(x, 1)).token, "tok1");
  assert.equal((await get(x, 2)).token, "tok2");
  return x;
}

test("only one job's AI is stopped: that form stops, the other is filled to the end, and its pack, the batch and its tab are not touched", async () => {
  const x = await twoForms();
  x.app.answer = (t) => (t === "tok1" ? { error: "card_stopped", code: "card_stopped", card_id: 1 } : "yes");
  assert.deepEqual(await recheck(x, 1), { blocked: "revoked", scope: "card" });
  // only job 1's pack is gone; job 2's pack and the batch stay
  assert.deepEqual(packsLeft(x), ["job:" + KEY(2)]);
  assert.ok(x.store.batch, "the batch goes on");
  assert.deepEqual(told(x), [[TAB(1), "card"]], "only the stopped job's tab is told, and it is told why");
  assert.deepEqual(await states(x), [[1, "stopped"], [2, "on_focus"]]);
  // job 2 goes on as usual: it is asked again, it gets "ok", and it reports
  assert.deepEqual(await recheck(x, 2), { ok: true });
  assert.equal((await get(x, 2)).token, "tok2");
  assert.deepEqual(await report(x, 2), { ok: true });
  assert.equal((await states(x))[1][1], "filled");
  assert.deepEqual(told(x), [[TAB(1), "card"]], "nobody else was told");
  // the stopped form that asks again (a refresh, the panel's retry) is told the same reason, and gets no pack
  assert.deepEqual(await get(x, 1), { blocked: "revoked", scope: "card" });
  assert.deepEqual(await recheck(x, 1), { blocked: "revoked", scope: "card" });
  assert.deepEqual(await x.send({ type: "confirm", key: KEY(1) }, at(1), { id: TAB(1) }), { blocked: "revoked", scope: "card" });
  // the stopped form's own report is refused (no pack), and the app's page is told "stopped" for that row (not "closed", not "filled")
  assert.deepEqual(await report(x, 1), { ok: false });
  assert.equal((await states(x))[0][1], "stopped");
  assert.equal(x.pushed.some((p) => p.id === APP_TAB.id && p.m.type === "batch-state-push" && p.m.items.some((i) => i.card_id === 1 && i.state === "stopped")), true, "the app's page sees it");
});

test("a stopped job is not offered as the 'next' form, and the batch's other forms are still counted", async () => {
  const x3 = background();
  await x3.send({ type: "batch-start", packs: [pk(1), pk(2), pk(3)] }, APP, APP_TAB);
  for (const n of [1, 2, 3]) await get(x3, n);
  x3.app.answer = (t) => (t === "tok2" ? { code: "card_stopped", card_id: 2 } : "yes");
  await recheck(x3, 2);
  const info = await x3.send({ type: "batch-info", key: KEY(1) }, at(1), { id: TAB(1) });
  assert.deepEqual([info.total, info.left, info.next], [3, 1, { company: "Acme 3" }], "form 2 is skipped");
});

test("all AI is stopped (ai_stopped): every pack and the batch go and every form is told, with the 'all AI' reason", async () => {
  const x = await twoForms();
  x.app.answer = () => ({ error: "ai_stopped", code: "ai_stopped" });
  assert.deepEqual(await recheck(x, 1), { blocked: "revoked", scope: "ai" });
  assert.deepEqual(packsLeft(x), []);
  assert.equal(x.store.batch, undefined);
  assert.deepEqual(told(x).sort(), [[TAB(1), "ai"], [TAB(2), "ai"]]);
  assert.deepEqual(await get(x, 2), { blocked: "revoked", scope: "ai" }, "the other form is told the same when it asks");
});

test("when both hold, the answer is ai_stopped, and the extension does what ai_stopped says", async () => {
  const x = await twoForms();
  // (the app's rule: ai_stopped wins; the extension only reads the code it is given)
  x.app.answer = () => ({ error: "ai_stopped", code: "ai_stopped", card_id: 1 });
  assert.deepEqual(await recheck(x, 1), { blocked: "revoked", scope: "ai" });
  assert.deepEqual(packsLeft(x), []);
});

test("an older app's 403 (no code, or fill_not_allowed, or no body at all): everything stops, as before", async () => {
  for (const answer of [{ error: "fill_not_allowed" }, { error: "stopped" }, "403", { code: "card_stopped" }, { code: "card_stopped", card_id: "1" }, { code: "card_stopped", card_id: 9 }]) {
    const x = await twoForms();
    x.app.answer = () => answer;
    const r = await recheck(x, 1);
    assert.deepEqual(r, { blocked: "revoked" }, JSON.stringify(answer));
    assert.deepEqual(packsLeft(x), [], JSON.stringify(answer));
    assert.equal(x.store.batch, undefined);
    assert.deepEqual(told(x).sort(), [[TAB(1), null], [TAB(2), null]], "both tabs are told, with no reason added");
  }
});

test("the first hand-over is asked too: a form stopped before it got its pack gets no pack and the reason, and the other form is not touched", async () => {
  const x = background();
  await x.send({ type: "batch-start", packs: [pk(1), pk(2)] }, APP, APP_TAB);
  x.app.answer = (t) => (t === "tok1" ? { code: "card_stopped", card_id: 1 } : "yes");
  assert.deepEqual(await get(x, 1), { blocked: "revoked", scope: "card" });
  assert.equal((await get(x, 2)).token, "tok2");
  assert.deepEqual(packsLeft(x), ["job:" + KEY(2)]);
});

test("while the app answers 'only this job is stopped', the user may revoke all, or a new pack may take the place: only the pack that was asked about is dropped", async () => {
  // (a) a full revoke while the app is answering: it wins; the one-job stop adds nothing and takes nothing back
  // (the revoke is sent right after the question, before the app's answer is looked at)
  const x = await twoForms();
  x.app.answer = (t) => (t === "tok1" ? { code: "card_stopped", card_id: 1 } : "yes");
  const asking = recheck(x, 1);
  await x.send({ type: "revoke" }, APP, APP_TAB);
  const r = await asking;
  assert.equal(r.blocked, "revoked");
  assert.deepEqual(packsLeft(x), []);
  assert.deepEqual(Object.keys(x.store.whyForms || {}).filter((k) => x.store.whyForms[k].scope === "card"), [], "a stop of one job does not outlive a full revoke");
  // (b) a new pack for the same job took the place of the one that was asked about: it is not dropped, the form is not told it is stopped
  const y = await twoForms();
  y.app.answer = (t) => (t === "tok1" ? { code: "card_stopped", card_id: 1 } : "yes");
  const q = recheck(y, 1);
  await y.send({ type: "handoff", payload: { ...pk(1), token: "tok1b" } }, APP, APP_TAB);
  const r2 = await q;
  assert.deepEqual(r2, { blocked: "unconfirmed" });
  assert.equal(y.store["job:" + KEY(1)].token, "tok1b", "the new pack stays");
  assert.deepEqual(told(y), []);
  assert.equal((await states(y))[0][1] !== "stopped", true);
});

test("after the user resumes the job and the app hands it over again, a form that asks gets its pack; nothing comes back by itself before that", async () => {
  const x = await twoForms();
  x.app.answer = (t) => (t === "tok1" ? { code: "card_stopped", card_id: 1 } : "yes");
  await recheck(x, 1);
  x.app.answer = () => "yes";                       // the job is resumed on the page: the app allows it again
  assert.deepEqual(await get(x, 1), { blocked: "revoked", scope: "card" }, "no pack comes back by itself");
  await x.send({ type: "handoff", payload: { ...pk(1), token: "tok1c" } }, APP, APP_TAB);   // the user's click on the page hands it over again
  assert.equal((await get(x, 1)).token, "tok1c");
});

test("a stopped row in the batch: the user's hand-over again makes it 'filling' in the new tab, and its reports move the row to filled; other rows are not touched", async () => {
  const x = await twoForms();
  x.app.answer = (t) => (t === "tok1" ? { code: "card_stopped", card_id: 1 } : "yes");
  await recheck(x, 1);
  assert.deepEqual(await states(x), [[1, "stopped"], [2, "on_focus"]]);
  x.app.answer = () => "yes";
  x.pushed.length = 0;
  assert.deepEqual(await x.send({ type: "handoff", payload: { ...pk(1), token: "tok1c" } }, APP, APP_TAB), { ok: true, key: KEY(1) });
  assert.deepEqual(await states(x), [[1, "filling"], [2, "on_focus"]]);
  assert.ok(x.pushed.some((p) => p.id === APP_TAB.id && p.m.type === "batch-state-push" && p.m.items.some((i) => i.card_id === 1 && i.state === "filling")), "the app's page is told");
  // the new tab (a new number) asks, reports progress and then reports it is filled
  const NEW = { id: 150, windowId: 1 };
  x.tabs.set(150, { ...NEW, url: at(1), active: true });     // the tab the page opened
  assert.equal((await x.send({ type: "get", key: KEY(1) }, at(1), NEW)).token, "tok1c");
  await x.send({ type: "batch-progress", key: KEY(1), state: "filling" }, at(1), NEW);
  assert.equal(x.store.batch.items[0].tabId, 150, "the new tab is the row's tab");
  assert.deepEqual(await x.send({ type: "filled", key: KEY(1), data: { filled: 5 } }, at(1), NEW), { ok: true });
  assert.deepEqual(await states(x), [[1, "filled"], [2, "on_focus"]]);
  // a hand-over of a row that is not stopped changes nothing
  await x.send({ type: "handoff", payload: { ...pk(2), token: "tok2b" } }, APP, APP_TAB);
  assert.deepEqual(await states(x), [[1, "filled"], [2, "on_focus"]]);
});

// ---- 2. the page side ------------------------------------------------------------------------------------------------
let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { /* not installed */ }
let browser = null;
if (chromium) { try { browser = await chromium.launch({ headless: true, args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "--use-mock-keychain", "--password-store=basic"] }); } catch { browser = null; } }
const skip = browser ? false : "Playwright with Chromium is not installed";
test.after(() => browser?.close());

const PAGE = "https://job-boards.greenhouse.io/acme/jobs/123";
const PAGE_KEY = "greenhouse:acme:123";
const panelText = (page) => page.evaluate(() => [...document.querySelectorAll("div")].find((d) => d.shadowRoot)?.shadowRoot.textContent.replace(/\s+/g, " ") ?? "");

/** The page with ats.js and a stand-in for the background: "get" gives the pack or `getReply`; `emit` is played to the page after 400 ms. */
async function formPage({ locale = "en", getReply = null, emit = null } = {}) {
  const page = await browser.newPage();
  await page.route("**/*", (r) => (r.request().url() === PAGE
    ? r.fulfill({ contentType: "text/html", body: fs.readFileSync(path.join(FIX, "handsoff-greenhouse.html"), "utf8") })
    : r.abort()));
  await page.addInitScript(([key, messages, getReply, emit]) => {
    const i18n = { getMessage: (k, subs = []) => (messages[k] ? messages[k].message.replace(/\$(\d)/g, (_, i) => subs[i - 1] ?? "") : "") };
    const ls = [];
    const pack = { key, pdf: "JVBERi0=", file_name: "Resume.pdf", profile_url: "http://127.0.0.1:3450/settings", questions: [{ id: "first_name", label: "First Name", kind: "auto", value: "Alex", required: true }] };
    const runtime = { lastError: null, getManifest: () => ({ version: "test" }), onMessage: { addListener: (f) => ls.push(f) },
      sendMessage(m, cb) { cb(m.type === "get" ? (getReply || structuredClone(pack)) : m.type === "last" ? null : { ok: true }); } };
    Object.defineProperty(window, "chrome", { value: { runtime, i18n }, configurable: true });
    if (emit) setTimeout(() => ls.forEach((f) => f(emit)), 400);
  }, [PAGE_KEY, LOCALES[locale], getReply, emit]);
  await page.addInitScript(i18nStub, { dict: DICT, lang: langOf(locale) });
  await page.goto(PAGE);
  for (const f of ["i18n.js", "fill.js", "ats.js"]) await page.addScriptTag({ content: read(f) });
  return page;
}
const SAYS = {
  en: { card: /This job is paused/, ai: /All AI is stopped/, plain: /You changed what you allow/ },
  zh_CN: { card: /这个岗位已暂停/, ai: /所有 AI 已停下/, plain: /你改了「投递授权」/ },
};

for (const locale of ["en", "zh_CN"]) {
  test(`the form says why it stopped (${locale}): this job's AI, all AI, or the permission`, { skip }, async () => {
    for (const [name, scope] of [["card", "card"], ["ai", "ai"], ["plain", null]]) {
      // told while the form is being filled
      const p1 = await formPage({ locale, emit: { type: "revoked", ...(scope ? { scope } : {}) } });
      await p1.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && /no longer fills|不再填/.test(d.shadowRoot.textContent)), null, { timeout: 20000 });
      await p1.waitForTimeout(800);
      assert.match(await panelText(p1), SAYS[locale][name], `told: ${name}`);
      await p1.close();
      // the background's answer to the page's own ask says it before any box is filled
      const p2 = await formPage({ locale, getReply: { blocked: "revoked", ...(scope ? { scope } : {}) } });
      await p2.waitForFunction(() => [...document.querySelectorAll("div")].some((d) => d.shadowRoot && d.shadowRoot.textContent.trim().length > 0), null, { timeout: 20000 });
      assert.match(await panelText(p2), SAYS[locale][name], `asked: ${name}`);
      assert.equal(await p2.evaluate(() => document.querySelector("#first_name")?.value ?? ""), "", "nothing is filled");
      await p2.close();
    }
  });
}

test("the words exist in both languages, say that nothing was submitted, and have the same keys", () => {
  for (const l of ["en", "zh_CN"]) for (const k of ["cardPaused", "aiStopped"]) {
    assert.ok(LOCALES[l][k]?.message, `${l} ${k}`);
  }
  assert.match(LOCALES.en.cardPaused.message, /nothing was submitted/);
  assert.match(LOCALES.zh_CN.cardPaused.message, /没有提交/);
  assert.deepEqual(Object.keys(LOCALES.en).sort(), Object.keys(LOCALES.zh_CN).sort());
});
