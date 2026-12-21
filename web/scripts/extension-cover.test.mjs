// The cover letter in the extension (extension/ats.js, workday.js): its PDF goes into its own file box and never into the resume's, a failure is said about
// that box only, one the person put in stays. Made-up forms in a headless Chromium with no network (fixtures/extension). Skipped without Playwright.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { i18nStub, DICT, langOf } from "./fixtures/i18n-stub.mjs";

const EXT = path.join(import.meta.dirname, "..", "..", "extension"), FIX = path.join(import.meta.dirname, "fixtures", "extension");
const read = (f) => fs.readFileSync(f, "utf8");
const src = (...names) => names.map((n) => read(path.join(EXT, n)));
const MESSAGES = JSON.parse(read(path.join(EXT, "_locales", "en", "messages.json")));
const PDF = Buffer.from("%PDF-1.4\n%made-up\n").toString("base64");

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { /* not installed */ }
let browser = null;
if (chromium) { try { browser = await chromium.launch({ headless: true, args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "--use-mock-keychain", "--password-store=basic"] }); } catch { browser = null; } }
const skip = browser ? false : "Playwright with Chromium is not installed";
test.after(() => browser?.close());

async function open(url, html, pack, scripts, before) {
  const page = await browser.newPage();
  await page.route("**/*", (r) => (r.request().url() === url ? r.fulfill({ contentType: "text/html", body: html }) : r.abort()));
  await page.addInitScript(([p, messages]) => {
    window.__sent = [];
    const i18n = { getMessage: (k, subs = []) => (messages[k] ? messages[k].message.replace(/\$(\d)/g, (_, i) => subs[i - 1] ?? "") : "") };
    const runtime = { lastError: null, getManifest: () => ({ version: "test" }), onMessage: { addListener() {} },
      sendMessage(m, cb) { window.__sent.push(m); cb(m.type === "get" ? structuredClone(p) : m.type === "last" ? null : { ok: true }); } };
    Object.defineProperty(window, "chrome", { value: { runtime, i18n, storage: { local: { get: (k, cb) => cb({ workdayBeta: true }) } } }, configurable: true });
  }, [pack, MESSAGES]);
  await page.addInitScript(i18nStub, { dict: DICT, lang: langOf("en") });
  await page.goto(url);
  if (before) await before(page);
  for (const s of scripts) await page.addScriptTag({ content: s });
  return page;
}
const SITES = {
  greenhouse: { url: "https://job-boards.greenhouse.io/acme/jobs/123", key: "greenhouse:acme:123", resume: "resume", cover: "cover_letter", at: '<button type="submit">',
    box: (star, extra = "") => `<div class="field-wrapper"><label for="cover_letter">Cover Letter${star}</label><input id="cover_letter" type="file" ${extra}></div>` },
  ashby: { url: "https://jobs.ashbyhq.com/acme/6f1c2b9e", key: "ashby:acme:6f1c2b9e", resume: "_systemfield_resume", cover: "2b9c1d3e-0009-4a00-8a00-0000000000d9", at: '<button type="submit">',
    box: (star, extra = "") => `<div class="ashby-application-form-field-entry" data-field-path="2b9c1d3e-0009-4a00-8a00-0000000000d9"><label>Cover Letter${star}</label><input id="cl" type="file" ${extra}></div>` },
  // (the made-up Lever form has no resume box of its own: one is put in too)
  lever: { url: "https://jobs.lever.co/acme/123/apply", key: "lever:acme:123", resume: "resume", cover: "cards[1][field0]", at: "</ul>",
    box: (star, extra = "") => `<li class="application-question"><label>Resume<input id="resume-upload-input" name="resume" type="file"></label></li><li class="application-question"><label>Cover Letter${star}<input name="cards[1][field0]" type="file" ${extra}></label></li>` },
};
const SCRIPTS = src("i18n.js", "fill.js", "ats.js");
async function run(site, { required = false, more = {}, extra = "", before } = {}) {
  const S = SITES[site], html = read(path.join(FIX, `${site}.html`));
  assert.ok(html.includes(S.at), site);
  const page = await open(S.url, html.replace(S.at, () => S.box(required ? "*" : "", extra) + S.at), { key: S.key, pdf: PDF, file_name: "R.pdf", cover_pdf: PDF, cover_name: "C.pdf",
    questions: [{ id: S.resume, label: "Resume", kind: "resume", type: "file", required: true }, { id: S.cover, label: "Cover Letter", kind: "cover", type: "file", required }], ...more }, SCRIPTS, before);
  await page.waitForFunction(() => window.__sent.some((m) => m.type === "filled"), null, { timeout: 20000 });
  const got = await page.evaluate(() => {
    const files = [...document.querySelectorAll("input[type=file]")].map((e) => ({ files: [...e.files].map((f) => f.name), mark: e.closest("[data-jh]")?.getAttribute("data-jh") ?? null }));
    return { resume: files[0], cover: files[1], n: files.length, sent: !!window.__submitted, report: window.__sent.find((m) => m.type === "filled").data,
      panel: [...document.querySelectorAll("div")].find((d) => d.shadowRoot)?.shadowRoot.textContent ?? "" };
  });
  await page.close();
  assert.deepEqual([got.n, got.sent], [2, false]);
  return got;
}

for (const site of Object.keys(SITES)) {
  test(`${site}: each PDF in its own box`, { skip, timeout: 60000 }, async () => {
    const r = await run(site);
    assert.deepEqual([r.resume, r.cover], [{ files: ["R.pdf"], mark: null }, { files: ["C.pdf"], mark: null }]);
    assert.match(r.panel, /resume uploaded, cover letter uploaded/);
    assert.equal(r.report.left, 0);
  });

  test(`${site}: no letter to put in: that box only, red when required, grey when not; the resume stays done`, { skip, timeout: 60000 }, async () => {
    for (const required of [true, false]) {
      const r = await run(site, { required, more: { cover_pdf: undefined } });
      assert.deepEqual([r.resume, r.cover], [{ files: ["R.pdf"], mark: null }, { files: [], mark: required ? "cover" : "voluntary" }]);
      assert.deepEqual([r.report.resume, r.report.left], [true, required ? 1 : 0]);
      assert.doesNotMatch(r.panel, /upload your resume/);
      assert.match(r.panel, required ? /Please upload your cover letter/ : /Optional: not uploaded, can stay empty/);
    }
  });
}

test("a file that cannot be attached is the letter's trouble, not the resume's", { skip, timeout: 60000 }, async () => {
  const r = await run("greenhouse", { required: true, more: { cover_pdf: "%%% not base64 %%%" } });
  assert.deepEqual([r.resume, r.cover, r.report.resume], [{ files: ["R.pdf"], mark: null }, { files: [], mark: "cover" }, true]);
});

test("no resume to put in: the letter still goes to its own box, never to the resume's", { skip, timeout: 60000 }, async () => {
  const r = await run("greenhouse", { more: { pdf: null } });
  assert.deepEqual([r.resume, r.cover], [{ files: [], mark: "resume" }, { files: ["C.pdf"], mark: null }]);
});

test("a letter the person put in themselves stays, and nothing is said about it", { skip, timeout: 60000 }, async () => {
  const r = await run("greenhouse", { required: true, before: (page) => page.setInputFiles("#cover_letter", { name: "mine.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") }) });
  assert.deepEqual(r.cover, { files: ["mine.pdf"], mark: null });
});

const WD = "https://quillhaven.wd5.myworkdayjobs.com/en-US/QuillhavenCareers/job/US-WA-Seattle/Data-Analyst_R1001/apply/applyManually";
async function workday(boxes, pack = {}) {
  const html = read(path.join(FIX, "workday.html")).replace("window.__step = 0;", "window.__step = 1;").replace(/^\s*\$\{field\("Resume\/CV".*$/m, () => boxes);
  const page = await open(WD, html, { key: "x", profile: { first: "Alex", last: "Sample" }, pdf: PDF, file_name: "R.pdf", cover_pdf: PDF, cover_name: "C.pdf", cover_text: "Dear Hiring Team,\n\nI am applying.", ...pack }, src("i18n.js", "fill.js", "workday.js"));
  await page.waitForTimeout(1500);
  const got = await page.evaluate(() => ({ files: [...document.querySelectorAll("input[type=file]")].map((e) => [[...e.files].map((f) => f.name).join(), e.closest("[data-jh]")?.getAttribute("data-jh") ?? null]),
    text: document.querySelector("textarea")?.value ?? null }));
  await page.close();
  return got;
}
const up = (label) => `\${field("${label}", '<input data-automation-id="file-upload-input-ref" type="file">')}`;
test("Workday: a box for a letter gets the letter and the resume's gets the resume, whichever comes first; a text box gets the words", { skip, timeout: 60000 }, async () => {
  assert.deepEqual((await workday(up("Resume/CV") + up("Cover Letter"))).files, [["R.pdf", null], ["C.pdf", null]]);
  assert.deepEqual((await workday(up("Cover Letter") + up("Resume/CV"))).files, [["C.pdf", null], ["R.pdf", null]]);
  assert.deepEqual((await workday(up("Resume and Cover Letter"))).files, [["R.pdf", null]], "one box for both is the resume's");
  assert.equal((await workday(`${up("Resume/CV")}\${field("Cover Letter", '<textarea data-automation-id="cl"></textarea>')}`)).text, "Dear Hiring Team,\n\nI am applying.");
});

test("Workday: no letter: only its own box is marked", { skip, timeout: 60000 }, async () => {
  assert.deepEqual((await workday(up("Resume/CV") + up("Cover Letter*"), { cover_pdf: undefined })).files, [["R.pdf", null], ["", "need"]]);
  assert.deepEqual((await workday(up("Resume/CV") + up("Cover Letter"), { cover_pdf: undefined })).files, [["R.pdf", null], ["", "voluntary"]]);
});
