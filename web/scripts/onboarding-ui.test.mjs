// The onboarding page in a headless browser (own port 3403-3408, data folder and build folder; invented data; a stand-in for the user's AI, so nothing real is
// started), as a new user goes through it on this page alone: the old resume (a Word file, read into text; a wrong kind refused), what they look for, their
// experience (questions that fit the resume, one at a time), what forms ask, the settings; a base resume at the end. ONE QUESTION AT A TIME, a click each where
// possible: on F-1 the sponsorship question is about the job library, the CPT/OPT question only for F-1, what the resume says is filled in to be confirmed.
// A question that comes up while somebody types does not take the screen; leaving half way and coming back asks nothing twice; a skip is not asked again and
// is reminded with a link; the AI in a chat (`oj.mjs`) sees the same list. Skipped when Playwright is not installed.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { createRequire } from "node:module";
import { stage } from "./fixtures/ai-stage.mjs";

const WEB = path.join(import.meta.dirname, "..");
const OJ = path.join(WEB, "..", "oj.mjs");
let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { /* not installed */ }
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function freePort() {
  for (const p of [3405, 3406, 3404, 3407, 3403, 3408]) {
    const ok = await new Promise((res) => { const s = net.createServer(); s.once("error", () => res(false)); s.listen(p, "127.0.0.1", () => s.close(() => res(true))); });
    if (ok) return p;
  }
  throw new Error("no free port in 3403-3408");
}

/** A .docx as Word writes it, reduced to what is read: a zip with word/document.xml (deflated), the paragraphs of an invented resume. */
function docx(paragraphs) {
  const xml = Buffer.from(`<?xml version="1.0"?><w:document xmlns:w="w"><w:body>${paragraphs.map((p) => `<w:p><w:r><w:t>${p.replace(/&/g, "&amp;")}</w:t></w:r></w:p>`).join("")}</w:body></w:document>`);
  const files = [["[Content_Types].xml", Buffer.from("<Types/>")], ["word/document.xml", xml]];
  const local = [], central = [];
  let at = 0;
  for (const [name, data] of files) {
    const packed = zlib.deflateRawSync(data), n = Buffer.from(name);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(packed.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(packed.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    local.push(h, n, packed); central.push(c, n);
    at += 30 + n.length + packed.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...local, cd, end]);
}

test("onboarding on the page alone: resume, what you look for, your experience, what forms ask; one question at a time, nothing twice, what is left reminded", { timeout: 400_000, skip: chromium ? false : "playwright is not installed" }, async (t) => {
  const st = stage();
  st.script({ more: "那 12 家店是怎么用它的？" });
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-onboarding-ui-"));
  t.after(() => fs.rmSync(DATA, { recursive: true, force: true }));
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
    cwd: WEB, detached: true, env: { ...process.env, OJ_AUTO_REFRESH: "0", OJ_DATA_DIR: DATA, OJ_NEXT_DIST: ".next-test-onboarding-ui", PORT: String(port), OJ_AI_CLAUDE: st.tool("claude").path, OJ_AI_CODEX: "" }, stdio: "ignore",
  });
  t.after(() => { try { process.kill(-server.pid, "SIGTERM"); } catch { /* gone */ } });
  for (let i = 0; i < 150; i++) { if (await fetch(`${base}/privacy`, { headers: { connection: "close" } }).then((r) => r.ok, () => false)) break; await sleep(1000); }
  const oj = (...args) => { const r = spawnSync(process.execPath, [OJ, ...args, "--json"], { env: { ...process.env, OJ_DATA_DIR: DATA, OJ_URL: base }, encoding: "utf8", timeout: 120_000 });
    try { return { code: r.status, out: JSON.parse(r.stdout) }; } catch { return { code: r.status, out: null, text: r.stdout + r.stderr }; } };
  const browser = await chromium.launch({ headless: true, args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "--use-mock-keychain", "--password-store=basic"] });
  t.after(() => browser.close());
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "zh-CN" });
  await ctx.addCookies([{ name: "lang", value: "zh", url: base }]);
  const page = await ctx.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const shot = async (name) => { if (process.env.OJ_SHOTS) await page.screenshot({ path: path.join(process.env.OJ_SHOTS, `${name}.png`), fullPage: true }); };
  await page.goto(`${base}/onboarding`, { waitUntil: "load" });
  const call = (url, body) => page.evaluate(async ([u, b]) => { const r = await fetch(u, b ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) } : {}); return { status: r.status, body: await r.json() }; }, [url, body]);
  for (let i = 0; i < 10; i++) { if ((await call("/api/profile", { notice_read: true })).status === 200) break; await sleep(1000); }
  // a step kept from another time does not open a page nobody can answer yet: without a resume it begins at the resume
  await ctx.addCookies([{ name: "oj_onboarding_step", value: "4", url: `${base}/onboarding` }]);
  await page.goto(`${base}/onboarding?read=1`, { waitUntil: "load" });
  assert.match(await page.locator("nav[aria-label=建档进度]").innerText(), /第 1 步/);
  await page.waitForTimeout(1500);
  const wizard = page.locator("[data-wizard]");
  const at = async (k) => { await page.locator(`[data-wizard="${k}"]`).waitFor(); };

  // 1: the old resume. A file that is not what its name says is refused; a Word file is kept and read into text for the AI
  assert.match(await page.locator("nav[aria-label=建档进度]").innerText(), /第 1 步，共 4 步：交旧简历/);
  assert.equal(await page.locator("[data-by-chat][open]").count(), 0, "the chat is another way, not a step");
  await page.setInputFiles("[data-resume-drop] input", { name: "resume.pdf", mimeType: "application/pdf", buffer: Buffer.from("not a pdf at all") });
  await page.getByRole("alert").filter({ hasText: "只收 PDF、Word（.docx）、.txt 或 .md" }).waitFor();
  const lines = ["Mei Lin", "mei.lin@example.com", "MS Data Science at Fairview University, 2025-09 to 2027-05", "Data Analyst Intern at Brightline Retail, 2025-06 to 2025-08", "- Built a weekly sales dashboard used by 12 stores",
    "Volunteer at Food Bank, 2023-01 to 2023-06", "Skills: Python, SQL"];
  await page.setInputFiles("[data-resume-drop] input", { name: "Mei resume.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: docx(lines) });
  await page.locator("[data-resume-kept]").waitFor();
  assert.match(await page.locator("[data-resume-kept]").innerText(), /收到了：Mei resume\.docx（Word）/);
  const kept = path.join(DATA, "oj-upload");
  assert.deepEqual(fs.readdirSync(kept).sort(), ["old-resume.docx", "old-resume.json", "old-resume.txt"], "no name of the user's in the file names");
  assert.equal(fs.readFileSync(path.join(kept, "old-resume.txt"), "utf8").trim(), lines.join("\n"));
  await shot("1-onboarding-resume");

  // 2: what they look for, one question at a time. The status first: what comes after depends on it
  await page.getByRole("button", { name: "下一步：你在找什么" }).click();
  await at("visa_status");
  assert.equal(await page.locator("[data-wizard] h2").count(), 1, "one question on the screen");
  assert.equal(await page.locator("[data-wizard] [data-choice]").count(), 8);
  const tops = await page.locator("[data-wizard] [data-choice]").evaluateAll((l) => l.map((e) => Math.round(e.getBoundingClientRect().top)));
  assert.equal(new Set(tops).size, 4, "two columns in a narrow window");
  await page.locator('[data-choice="citizen"]').click();
  await at("grad_date");
  assert.equal((await call("/api/onboarding/state")).body.profile.needs_sponsor, false, "a citizen is not asked about sponsorship");
  // back, and a citizen becomes an F-1 student: now the CPT/OPT question comes, then what to show in the library
  await page.getByRole("button", { name: "← 上一题" }).click();
  await at("visa_status");
  await page.locator('[data-choice="f1_student"]').click();
  await at("f1_work");
  await page.locator('[data-choice="not_yet"]').click();
  await at("needs_sponsor");
  assert.match(await wizard.innerText(), /这题只管岗位库里显示什么。申请表上问「现在或将来要不要担保」，F-1 一般都答需要/);
  await page.locator("[data-wizard] [data-choice]").first().click();
  await at("grad_date");
  // the resume says when: only to be confirmed
  await page.locator("[data-grad-from-resume]").waitFor();
  assert.equal(await page.locator('input[type="month"]').inputValue(), "2027-05");
  await page.getByRole("button", { name: "下一题" }).click();
  await at("seeking");
  await page.locator('[data-choice="internship"]').click();
  await at("target_roles");
  assert.deepEqual(await page.locator("[data-role-group]").evaluateAll((l) => l.map((e) => e.getAttribute("data-role-group"))), ["tech", "product", "business", "engineering"]);
  assert.equal(await page.getByRole("button", { name: "下一题" }).isDisabled(), true, "at least one");
  await page.getByRole("button", { name: "数据分析", exact: true }).click();
  await page.getByRole("button", { name: "下一题" }).click();
  await at("target_places");
  await page.getByRole("button", { name: "Remote", exact: true }).click();
  await page.getByRole("button", { name: "下一题" }).click();
  await at("resume_header");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scroll at 390");
  await page.locator("[data-from-resume]").waitFor();   // (also when the resume is read only now: the boxes that are empty are filled)
  assert.deepEqual([await page.getByPlaceholder("Lin Zhou").inputValue(), await page.getByPlaceholder("lin.zhou@example.edu").inputValue()], ["Mei Lin", "mei.lin@example.com"], "what the resume says at its top is filled in");
  await shot("2-onboarding-question");

  // the phone in the header question: the country code beside the box, the problem right under it, the switch to +86
  const phone = page.locator("#header-phone"), problem = page.locator("[data-phone-problem]");
  await phone.fill("617555");
  await phone.blur();
  assert.match(await problem.innerText(), /美国号码要 10 位/);
  await phone.fill("13800138000");
  await phone.blur();
  assert.match(await problem.innerText(), /像是中国手机号/);
  await problem.getByRole("button", { name: "改成中国号码 +86" }).click();
  const dial = page.locator('[data-field="phone"] select');
  assert.deepEqual([await dial.inputValue(), await phone.inputValue()], ["86", "138 0013 8000"]);
  for (const [text, code, box] of [["+1 (617) 555-0123", "1", "617 555 0123"], ["+91 98765 43210", "91", "98765 43210"]]) {
    await phone.fill(text);
    assert.deepEqual([await dial.inputValue(), await phone.inputValue()], [code, box], text);
  }
  await phone.fill("+1 617 555 0123");
  await phone.blur();
  await page.getByRole("button", { name: "保存，下一步" }).click();
  await at("done");
  await page.locator("[data-next-step]").click();

  // 3: the experience, on this page: first what the resume does not say, then the questions the AI wrote for it
  const ask = page.locator("[data-ask]"), box = page.locator("#story-answer");
  const asked = (id) => page.locator(`[data-ask="${id}"]`).waitFor();
  await asked("extras#p1");
  await page.locator("[data-none]").click();
  await asked("experience:brightlineretail#a1");
  assert.match(await page.locator("[data-about]").innerText(), /Brightline Retail · Data Analyst Intern（3 段里的第 1 段）/);
  assert.equal(await page.locator("[data-say]").isDisabled(), true);
  st.script({ more: "那 12 家店是怎么用它的？", recorder: ["hold"] });
  for (const n of [1, 2, 3]) { await asked(`experience:brightlineretail#a${n}`); await box.fill(`第 ${n} 件：每周给店长出销售看板`); await page.locator("[data-say]").click(); }
  // the next experience is on the screen and half answered when an earlier answer brings up another question: it waits its turn
  await asked("experience:foodbank#a1");
  await box.fill("周末负责分发食物");
  st.go();
  for (let i = 0; i < 100; i++) { const v = (await call("/api/onboarding/talk")).body; if (v.ask?.more) break; await sleep(200); }
  await sleep(4000);
  assert.deepEqual([await ask.getAttribute("data-ask"), await box.inputValue()], ["experience:foodbank#a1", "周末负责分发食物"], "what is half written stays");
  st.script({});
  await page.locator("[data-say]").click();
  // and never in the middle of an experience: the other two about this one come first
  for (const n of [2, 3]) { await asked(`experience:foodbank#a${n}`); await page.locator("[data-none]").click(); }
  await page.locator('[data-ask^="experience:brightlineretail#m"]').waitFor();
  assert.match(await ask.innerText(), /那 12 家店是怎么用它的/);
  await box.fill("店长周一看它订货");
  await page.locator("[data-say]").click();
  await asked("education:fairviewuniversity#p1");
  await shot("3-onboarding-story");
  // "that is enough": nothing more is asked, the resume is written while the user goes on
  await page.locator("[data-enough-all]").click();
  await page.locator("[data-story-done]").waitFor();
  await page.locator("[data-next-step]").click();
  await at("salary");
  // the user's own place in the posted range: the middle is what the box starts with, with an example worked out
  await page.locator('[data-choice="range"]').click();
  assert.match(await page.locator("[data-salary-example]").innerText(), /\$?120,000/);
  await page.locator("[data-salary-floor]").fill("90000");
  await shot("3-salary-range");
  await page.locator("[data-wizard] form button", { hasText: "下一题" }).click();
  await at("start_date");

  // leave half way and come back: what was answered is not asked again
  await page.goto(`${base}/onboarding`, { waitUntil: "load" });
  await page.waitForTimeout(1200);
  assert.match(await page.locator("nav[aria-label=建档进度]").innerText(), /第 4 步/, "it opens where the user left off");
  await at("start_date");
  assert.match(await page.locator("[data-left]").innerText(), /还有 \d+ 题/);
  // a skip: not asked again, said where it is filled in later
  await page.locator("[data-skip]").click();
  await at("relocate");
  assert.match(await page.locator("[data-said-line]").innerText(), /之后在「设置」里能补/);
  await page.locator('[data-choice="yes"]').click();
  await at("return_school");
  await page.locator('[data-choice="self"]').click();
  // several small ones in one: what is ticked is a yes, what is not is left alone
  await at("work_prefs");
  await page.locator('[data-pref="onsite"]').click();
  await page.locator('[data-pref="travel"]').click();
  await page.locator("[data-prefs-save]").click();
  // the voluntary questions, one by one: one answer each, whatever way a form asks it later
  await at("voluntary.gender");
  await page.locator('[data-choice="female"]').click();
  await at("voluntary.race");
  await page.locator("[data-skip]").click();
  await at("voluntary.hispanic");
  assert.match(await page.locator("[data-said-line]").innerText(), /没选之前，申请表上这题按「不愿透露」填/);
  for (const k of ["hispanic", "veteran", "disability", "lgbtq"]) { await at(`voluntary.${k}`); await page.locator('[data-choice="decline"]').click(); }
  await at("apply_auth");
  await page.locator('[data-choice="materials"]').click();
  await at("prefs");
  await page.locator("[data-prefs-ok]").click();
  await page.locator("[data-all-done]").waitFor();
  assert.deepEqual(await page.locator("[data-left-item]").evaluateAll((l) => l.map((e) => e.getAttribute("data-left-item"))), ["start_date", "voluntary"]);
  assert.match(await page.locator("main").innerText(), /申请表自愿题（还差：种族）/);
  await shot("4-onboarding-done");

  // what was stored: only what was answered, in the lists the settings page shows
  const saved = (await call("/api/answers")).body.items.filter((i) => i.set).map((i) => [i.key, i.answer]);
  assert.deepEqual(saved.map(([k]) => k).sort(), ["onsite", "relocate", "salary", "travel"]);
  assert.equal(saved.find(([k]) => k === "relocate")[1], "Yes");
  assert.deepEqual((await call("/api/answers")).body.items.find((i) => i.key === "salary").data, { mode: "range", at: 50, floor: 90000, period: "year", fallback: "self" });
  const stored = (await call("/api/onboarding/state")).body.profile;
  assert.deepEqual([stored.needs_sponsor, stored.visa_status, stored.seeking, stored.target_roles, stored.target_places], [true, "f1_student", "internship", ["data_analytics"], ["remote"]]);
  assert.deepEqual(stored.onboarding.setup, { start_date: "skip", return_school: "self", work_prefs: "done", "voluntary.race": "skip", prefs: "done" });
  assert.equal(stored.onboarding.voluntary_answers.gender, "female");
  assert.equal(stored.onboarding.apply_auth, "materials");
  for (let i = 0; i < 150; i++) { const v = (await call("/api/onboarding/talk")).body; if (v.base && !v.busy) break; await sleep(200); }

  // the AI in a chat sees the same list: what is done here is not open there, a skip is not its to ask again, and no voluntary answer is shown
  let r = oj("profile", "get");
  const left = r.out.setup_left;
  assert.deepEqual(left.map((i) => i.key), ["start_date", "voluntary.race"]);
  assert.deepEqual(left[0], { key: "start_date", zh: "最早什么时候能到岗", en: "Earliest start date", required: false, skipped: true, ask_in_chat: false, url: "/settings#your-answers" });
  assert.doesNotMatch(JSON.stringify({ ...r.out, allowed: null }), /female/, "the AI is never told the voluntary answers");
  r = oj("doctor");
  assert.equal(r.out.base_resume.mode, "agent");
  const drafts = path.join(WEB, "..", ".oj", `test-onboarding-${process.pid}`);
  fs.mkdirSync(drafts, { recursive: true });
  t.after(() => fs.rmSync(drafts, { recursive: true, force: true }));
  const draft = path.join(drafts, "setup.json");
  fs.writeFileSync(draft, JSON.stringify({ setup: { salary: "self" } }));
  assert.equal(oj("profile", "set", draft).code, 0, "a skip or 'each form myself' the user said in the chat is the AI's to record");

  // the profile page has nothing left to remind of; the settings page: the optional ones, which can be put away
  await page.goto(`${base}/profile`, { waitUntil: "load" });
  await page.waitForTimeout(1500);
  assert.equal(await page.locator("[data-setup-reminder=profile]").count(), 0);
  await page.goto(`${base}/settings`, { waitUntil: "load" });
  await page.waitForTimeout(1500);
  const S = page.locator("[data-setup-reminder=settings]");
  assert.deepEqual(await S.locator("[data-left-item]").evaluateAll((l) => l.map((e) => e.getAttribute("data-left-item"))), ["start_date", "voluntary"]);
  assert.equal(await S.locator("[data-left-item=start_date] a").getAttribute("href"), "/settings#your-answers");
  // a skipped voluntary question says it is not chosen, not "Prefer not to say" as if picked; an answered one shows the answer
  assert.deepEqual([await page.locator('[data-voluntary="race"]').inputValue(), await page.locator('[data-voluntary="gender"]').inputValue()], ["", "female"]);
  await shot("5-settings-reminder");
  await S.locator("[data-setup-hush]").click();
  await S.waitFor({ state: "detached" });
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(1200);
  assert.equal(await page.locator("[data-setup-reminder]").count(), 0, "put away for good");

  // the phone as stored, on the profile page
  await page.goto(`${base}/profile?s=1#header`, { waitUntil: "load" });
  await page.waitForTimeout(1500);
  assert.equal(await phone.inputValue(), "617 555 0123");
  assert.equal(await page.locator('[data-field="phone"] select').inputValue(), "1");
  assert.deepEqual(errors, []);
});
