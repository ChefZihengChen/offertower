// The onboarding page in a headless browser (own port 3403-3408, data folder and build folder; invented data), as a new user goes through it
// (Zane, 12-25): the old resume first (a Word file, read into text for the AI; a wrong kind refused), then "say start" to the AI, then the questions
// only the user can answer, ONE AT A TIME, a click each: "not sure" about sponsorship stored as needed and said so, the status as eight cards, the
// CPT/OPT question only for F-1, the directions in four groups, the phone's country code; leaving half way and coming back asks nothing twice; a
// skip is not asked again and is reminded on the profile or settings page with a link; the AI (`oj.mjs`) sees the same list and may not touch the
// voluntary questions. Skipped when Playwright is not installed.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { createRequire } from "node:module";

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

test("onboarding: the resume first, then one question at a time, nothing asked twice, what is left reminded", { timeout: 400_000, skip: chromium ? false : "playwright is not installed" }, async (t) => {
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-onboarding-ui-"));
  t.after(() => fs.rmSync(DATA, { recursive: true, force: true }));
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
    cwd: WEB, detached: true, env: { ...process.env, OJ_AUTO_REFRESH: "0", OJ_DATA_DIR: DATA, OJ_NEXT_DIST: ".next-test-onboarding-ui", PORT: String(port) }, stdio: "ignore",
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
  await page.goto(`${base}/onboarding?read=1`, { waitUntil: "load" });
  await page.waitForTimeout(1500);
  const wizard = page.locator("[data-wizard]");
  const at = async (k) => { await page.locator(`[data-wizard="${k}"]`).waitFor(); };

  // 1: the old resume. A file that is not what its name says is refused; a Word file is kept and read into text for the AI
  assert.match(await page.locator("nav[aria-label=建档进度]").innerText(), /第 1 步，共 3 步：交旧简历/);
  await page.setInputFiles("[data-resume-drop] input", { name: "resume.pdf", mimeType: "application/pdf", buffer: Buffer.from("not a pdf at all") });
  await page.getByRole("alert").filter({ hasText: "只收 PDF、Word（.docx）、.txt 或 .md" }).waitFor();
  const lines = ["Mei Lin", "Fairview University, MS Data Science, Sep 2025 to May 2027", "Data Analyst Intern, Brightline Retail & Co, Jun 2025 to Aug 2025", "Built a weekly sales dashboard used by 12 stores"];
  await page.setInputFiles("[data-resume-drop] input", { name: "Mei resume.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: docx(lines) });
  await page.locator("[data-resume-kept]").waitFor();
  assert.match(await page.locator("[data-resume-kept]").innerText(), /收到了：Mei resume\.docx（Word）/);
  const kept = path.join(DATA, "oj-upload");
  assert.deepEqual(fs.readdirSync(kept).sort(), ["old-resume.docx", "old-resume.json", "old-resume.txt"], "no name of the user's in the file names");
  assert.equal(fs.readFileSync(path.join(kept, "old-resume.txt"), "utf8").trim(), lines.join("\n"));
  // the AI is told to read it, and not to ask for it again
  let r = oj("doctor");
  assert.equal(r.code, 0, r.text);
  assert.match(r.out.old_resume.text_file, /old-resume\.txt$/);
  assert.match(r.out.next.zh, /用户已在网页上交了旧简历：读 .*old-resume\.txt.*不用再向用户要/);
  await shot("1-onboarding-resume");

  // 2: say "start" to the AI
  await page.getByRole("button", { name: "下一步：交给你的 AI" }).click();
  assert.equal(await page.locator("[data-say]").innerText(), "开始");
  assert.equal(await page.locator("[data-folder] code").innerText(), path.resolve(WEB, ".."), "which folder to open in the AI");
  await page.locator("[data-to-step3]").getByRole("button").click();

  // 3: one question at a time
  await at("needs_sponsor");
  assert.equal(await page.locator("[data-wizard] h2").count(), 1, "one question on the screen");
  await page.locator('[data-choice="unsure"]').click();
  await at("visa_status");
  assert.match(await page.locator("[data-said-line]").innerText(), /先按「需要」记了/);
  assert.equal(await page.locator("[data-wizard] [data-choice]").count(), 8);
  const tops = await page.locator("[data-wizard] [data-choice]").evaluateAll((l) => l.map((e) => Math.round(e.getBoundingClientRect().top)));
  assert.equal(new Set(tops).size, 4, "two columns in a narrow window");
  await page.locator('[data-choice="citizen"]').click();
  await at("grad_date");
  // back, and a citizen becomes an F-1 student: now the CPT/OPT question comes
  await page.getByRole("button", { name: "← 上一题" }).click();
  await at("visa_status");
  await page.locator('[data-choice="f1_student"]').click();
  await at("f1_work");
  await page.locator('[data-choice="not_yet"]').click();
  await at("grad_date");
  await page.locator('input[type="month"]').fill("2027-05");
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
  await shot("2-onboarding-question");

  // the phone in the header question: the country code beside the box, the problem right under it, the switch to +86
  const phone = page.locator("#header-phone"), problem = page.locator("[data-phone-problem]");
  await page.getByPlaceholder("Lin Zhou").fill("Mei Lin");
  await page.getByPlaceholder("lin.zhou@example.edu").fill("mei.lin@example.com");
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
  await at("salary");
  await page.locator('[data-choice="default"]').click();
  await at("start_date");

  // leave half way and come back: what was answered is not asked again
  await page.goto(`${base}/onboarding`, { waitUntil: "load" });
  await page.waitForTimeout(1200);
  assert.match(await page.locator("nav[aria-label=建档进度]").innerText(), /第 3 步/, "it opens where the user left off");
  await at("start_date");
  assert.match(await page.locator("[data-left]").innerText(), /还有 \d+ 题/);
  // a skip: not asked again, said where it is filled in later
  await page.locator("[data-skip]").click();
  await at("relocate");
  assert.match(await page.locator("[data-said-line]").innerText(), /之后在「设置」里能补/);
  await page.locator('[data-choice="yes"]').click();
  await at("return_school");
  await page.locator('[data-choice="self"]').click();
  // the voluntary questions, one by one: one answer each, whatever way a form asks it later
  await at("voluntary.gender");
  assert.match(await wizard.innerText(), /同一件事表上换了种问法（比如种族和是否拉丁裔合成一题），从你在这里的答案推出来，不会再问你/);
  await page.locator('[data-choice="female"]').click();
  await at("voluntary.race");
  await page.locator("[data-skip]").click();
  await at("voluntary.hispanic");
  assert.match(await page.locator("[data-said-line]").innerText(), /没选之前，申请表上这题按「不愿透露」填/);
  for (const k of ["hispanic", "veteran", "disability", "lgbtq"]) { await at(`voluntary.${k}`); await page.locator('[data-choice="decline"]').click(); }
  await at("apply_auth");
  await page.locator('[data-choice="materials"]').click();
  await at("done");
  assert.deepEqual(await page.locator("[data-wizard=done] [data-left-item]").evaluateAll((l) => l.map((e) => e.getAttribute("data-left-item"))), ["start_date", "voluntary"]);
  assert.match(await page.locator("[data-wizard=done]").innerText(), /申请表自愿题（还差：种族）/);
  await shot("3-onboarding-done");

  // what was stored: only what was answered, in the lists the settings page shows
  const saved = (await call("/api/answers")).body.items.filter((i) => i.set).map((i) => [i.key, i.answer]);
  assert.deepEqual(saved.map(([k]) => k).sort(), ["relocate", "salary"]);
  assert.equal(saved.find(([k]) => k === "relocate")[1], "Yes");
  const st = (await call("/api/onboarding/state")).body.profile;
  assert.deepEqual([st.needs_sponsor, st.visa_status, st.seeking, st.target_roles, st.target_places], [true, "f1_student", "internship", ["data_analytics"], ["remote"]]);
  assert.deepEqual(st.onboarding.setup, { start_date: "skip", return_school: "self", "voluntary.race": "skip" });
  assert.equal(st.onboarding.voluntary_answers.gender, "female");
  assert.equal(st.onboarding.apply_auth, "materials");

  // the AI sees the same list: the skip is not its to ask again, the voluntary questions are one line it cannot ask or set
  r = oj("profile", "get");
  const left = r.out.setup_left;
  assert.deepEqual(left.map((i) => i.key), ["facts", "start_date", "voluntary", "base_resume"]);
  assert.deepEqual(left.find((i) => i.key === "start_date"), { key: "start_date", zh: "最早什么时候能到岗", en: "Earliest start date", required: false, skipped: true, ask_in_chat: false, url: "/settings#your-answers" });
  assert.deepEqual([left.find((i) => i.key === "voluntary").ask_in_chat, left.find((i) => i.key === "voluntary").skipped], [false, true], "skipped: its link, not step 3");
  assert.doesNotMatch(JSON.stringify(r.out), /female|race"/, "the AI is never told the voluntary answers, nor which one is open");
  const drafts = path.join(WEB, "..", ".oj", `test-onboarding-${process.pid}`);
  fs.mkdirSync(drafts, { recursive: true });
  t.after(() => fs.rmSync(drafts, { recursive: true, force: true }));
  const draft = path.join(drafts, "setup.json");
  fs.writeFileSync(draft, JSON.stringify({ setup: { "voluntary.race": "skip" } }));
  assert.equal(oj("profile", "set", draft).out.code, "user_only");
  fs.writeFileSync(draft, JSON.stringify({ setup: { salary: "self" } }));
  assert.equal(oj("profile", "set", draft).code, 0, "a skip or 'each form myself' the user said in the chat is the AI's to record");

  // the profile page: what the library and resumes need, with links; the settings page: the optional ones, which can be put away
  await page.goto(`${base}/profile`, { waitUntil: "load" });
  await page.waitForTimeout(1500);
  assert.deepEqual(await page.locator("[data-setup-reminder=profile] [data-left-item]").evaluateAll((l) => l.map((e) => e.getAttribute("data-left-item"))), ["facts", "base_resume"]);
  assert.equal(await page.locator("[data-setup-reminder=profile] [data-left-item=facts] a").getAttribute("href"), "/onboarding");
  assert.equal(await page.locator("[data-setup-hush]").count(), 0, "nothing optional on the profile page");
  await page.goto(`${base}/settings`, { waitUntil: "load" });
  await page.waitForTimeout(1500);
  const S = page.locator("[data-setup-reminder=settings]");
  assert.deepEqual(await S.locator("[data-left-item]").evaluateAll((l) => l.map((e) => e.getAttribute("data-left-item"))), ["start_date", "voluntary"]);
  assert.equal(await S.locator("[data-left-item=start_date] a").getAttribute("href"), "/settings#your-answers");
  // a skipped voluntary question says it is not chosen, not "Prefer not to say" as if picked; an answered one shows the answer
  assert.deepEqual([await page.locator('[data-voluntary="race"]').inputValue(), await page.locator('[data-voluntary="gender"]').inputValue()], ["", "female"]);
  await shot("4-settings-reminder");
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
