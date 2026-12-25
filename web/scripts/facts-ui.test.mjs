// The facts on the profile page in a headless browser (own port 3400-3409, data folder and build folder; invented data): five fixed groups,
// accomplishments under their job, "Move under" for the unclear ones, merge and Undo, dates missing said in three places and left out,
// a company renamed with what stands under it, deleting a job keeps what is under it, an old phone number put right with one click.
// Skipped when Playwright is not installed.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const WEB = path.join(import.meta.dirname, "..");
let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { /* not installed */ }
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function freePort() {
  for (let p = 3409; p >= 3400; p--) {
    const ok = await new Promise((res) => { const s = net.createServer(); s.once("error", () => res(false)); s.listen(p, "127.0.0.1", () => s.close(() => res(true))); });
    if (ok) return p;
  }
  throw new Error("no free port in 3400-3409");
}

test("the profile page: groups, what belongs where, merge, missing dates", { timeout: 400_000, skip: chromium ? false : "playwright is not installed" }, async (t) => {
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-facts-ui-"));
  t.after(() => fs.rmSync(DATA, { recursive: true, force: true }));
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
    cwd: WEB, detached: true, env: { ...process.env, OJ_AUTO_REFRESH: "0", OJ_DATA_DIR: DATA, OJ_NEXT_DIST: ".next-test-facts-ui", PORT: String(port) }, stdio: "ignore",
  });
  t.after(() => { try { process.kill(-server.pid, "SIGTERM"); } catch { /* gone */ } });
  for (let i = 0; i < 150; i++) { if (await fetch(`${base}/privacy`, { headers: { connection: "close" } }).then((r) => r.ok, () => false)) break; await sleep(1000); }
  const browser = await chromium.launch({ headless: true, args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "--use-mock-keychain", "--password-store=basic"] });
  t.after(() => browser.close());
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "zh-CN" });
  await ctx.addCookies([{ name: "lang", value: "zh", url: base }]);
  const page = await ctx.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${base}/profile`, { waitUntil: "load" });
  const post = (url, body) => page.evaluate(async ([u, b]) => { const r = await fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json() }; }, [url, body]);
  for (let i = 0; i < 10; i++) { if ((await post("/api/profile", { notice_read: true })).status === 200) break; await sleep(1000); }
  const add = async (kind, statement, c = {}) => { const r = await post("/api/facts", { kind, statement, org: "", role: "", start: "", end: "", ...c }); assert.equal(r.status, 200, JSON.stringify(r)); return r.body.id; };
  const shot = async (name) => { if (process.env.OJ_SHOTS) await page.screenshot({ path: path.join(process.env.OJ_SHOTS, `${name}.png`), fullPage: true }); };

  const ms = await add("education", "M.S. in Statistics at Lakeview University", { org: "Lakeview University", role: "M.S. in Statistics" });
  const date = await add("education", "I graduate in December 2026", { org: "Lakeview University", end: "2026-12" });
  const gpa = await add("education", "GPA 3.8/4.0", { org: "Lakeview University", role: "GPA" });
  const intern = await add("experience", "Data Analyst Intern at Northwind Foods", { org: "Northwind Foods", role: "Data Analyst Intern", start: "2024-06", end: "2024-08" });
  const analyst = await add("experience", "Data Analyst at Northwind Foods", { org: "Northwind Foods", role: "Data Analyst", start: "2025-06", end: "2025-12" });
  const solo = await add("experience", "Analyst at Quillstone Software", { org: "Quillstone Software", role: "Analyst", start: "2023-06", end: "2023-08" });
  const report = await add("accomplishment", "Built a weekly sales report", { org: "Northwind Foods", start: "2024-07", end: "2024-07" });
  const praise = await add("accomplishment", "Cleaned 12 data tables", { org: "Northwind Foods" });
  const nightly = await add("accomplishment", "Cut a nightly job from 40 to 12 minutes", { org: "Quillstone Software" });
  await add("language", "Mandarin (native)");
  await page.goto(`${base}/profile?read=1#facts`, { waitUntil: "load" });   // a new page load (an address that only changes after # would not be)
  await page.waitForTimeout(2500);
  const F = page.locator("#facts"), group = (k) => F.locator(`[data-fact-group="${k}"]`), row = (id) => F.locator(`[data-fact="${id}"]`);

  // five groups in their order, an empty one says so, no group for accomplishments
  assert.deepEqual(await F.locator("[data-fact-group]").evaluateAll((l) => l.map((e) => e.getAttribute("data-fact-group"))), ["education", "experience", "project", "skill", "award"]);
  assert.match(await group("award").innerText(), /还没有/);
  assert.match(await group("skill").innerText(), /语言[\s\S]*Mandarin/);
  const card = (id) => F.locator("li").filter({ has: page.locator(`[data-fact="${id}"]`) }).last();
  assert.equal(await card(report).locator(`[data-fact="${intern}"]`).count(), 1, "by its dates, under the internship");
  assert.equal(await card(gpa).locator(`[data-fact="${ms}"]`).count(), 1, "the grade under the degree");
  await shot("1-facts");

  // unclear: not guessed; the user says, and it stays there
  assert.match(await F.locator('[data-loose="which"]').innerText(), /说不清是哪一段的成果[\s\S]*Cleaned 12 data tables/);
  await F.locator(`[data-place="${praise}"]`).selectOption(String(analyst));
  await F.locator('[data-loose="which"]').waitFor({ state: "detached" });
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(1500);
  assert.equal(await card(praise).locator(`[data-fact="${analyst}"]`).count(), 1);

  // an accomplishment added under a job: only the sentence is asked
  await F.locator(`[data-add-under="${solo}"]`).click();
  assert.equal(await F.locator("form input").count(), 0);
  await F.locator("form textarea").fill("Answered 30 data requests");
  await F.locator("form").getByRole("button", { name: "保存" }).click();
  await F.getByText("Answered 30 data requests").waitFor();
  // (the list is drawn again from the server a moment after the sentence first shows, and under load the row can be between two
  // drawings when it is counted: wait for the row under its job, then give the count up to 5 s to settle on exactly one)
  const soloRow = () => F.locator("li").filter({ hasText: "Answered 30 data requests" }).locator(`[data-fact="${solo}"]`);
  await soloRow().first().waitFor({ timeout: 10000 });
  let rows = await soloRow().count();
  for (let i = 0; i < 50 && rows !== 1; i++) { await page.waitForTimeout(100); rows = await soloRow().count(); }
  assert.equal(rows, 1);

  // the same degree twice: merge, Undo, merge
  const pair = F.locator(`[data-same-study="${ms},${date}"]`);
  assert.match(await pair.innerText(), new RegExp(`像是同一段学历：#${ms} 和 #${date}`));
  await pair.getByRole("button", { name: "合并成一条" }).click();
  await row(ms).getByText("已合并成一条").waitFor();
  assert.equal(await row(date).count(), 0);
  assert.match(await row(ms).innerText(), /M\.S\. in Statistics · \? – 2026-12/);
  await row(ms).getByRole("button", { name: "撤销" }).click();
  await row(date).waitFor();
  assert.equal(await row(ms).getByText("I graduate").count(), 0);
  await pair.getByRole("button", { name: "合并成一条" }).click();
  await row(ms).getByText("已合并成一条").waitFor();

  // no start date: said at the title, at the degree and at the resume; "补上" opens the box, "就这样" ends it in all three
  assert.equal((await post("/api/resume", {})).status, 200);
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(1500);
  assert.match(await page.locator("#facts").innerText(), /1 段学历的时间没写全/);
  assert.match(await row(ms).locator("[data-missing-dates]").innerText(), /没写开始时间，简历上这段只会印毕业时间/);
  assert.equal(await page.locator("[data-resume-undated]").count(), 1);
  await shot("2-dates");
  await row(ms).getByRole("button", { name: "补上" }).click();
  assert.equal(await page.evaluate(() => document.activeElement?.closest("label")?.innerText.trim()), "开始");
  await F.locator("form").getByRole("button", { name: "取消" }).click();
  await row(ms).getByRole("button", { name: "就这样，不用写" }).click();
  await row(ms).locator("[data-missing-dates]").waitFor({ state: "detached" });
  assert.equal(await page.locator("[data-resume-undated]").count(), 0);
  assert.doesNotMatch(await page.locator("#facts").innerText(), /时间没写全/);

  // another company name: asked, and what is under it goes along
  await row(solo).getByRole("button", { name: "改" }).click();
  await F.getByPlaceholder("公司 / 学校 / 项目").fill("Quillstone Labs");
  await F.locator("form").getByRole("button", { name: "保存" }).click();
  await F.locator('[data-ask="rename"]').getByRole("button", { name: "一起改" }).click();
  await row(solo).getByText("Quillstone Labs").waitFor();
  assert.equal(await card(nightly).locator(`[data-fact="${solo}"]`).count(), 1);
  // deleted alone: what stood under it is still there, under none
  await row(solo).getByRole("button", { name: "删" }).click();
  await F.locator('[data-ask="delete"]').getByRole("button", { name: "只删这一段，下面的留着" }).click();
  await row(solo).waitFor({ state: "detached" });
  assert.match(await F.locator('[data-loose="none"]').innerText(), /还没归到哪段经历[\s\S]*Cut a nightly job/);

  // only the year on file: said on the profile and above the resume, and nothing puts a month in. The link leads into the box
  const phd = await add("education", "Ph.D. in Physics at Northfield University", { org: "Northfield University", role: "Ph.D. in Physics", start: "2020", end: "2024" });
  const mba = await add("education", "MBA at Harbor College", { org: "Harbor College", role: "MBA", start: "2018", end: "2019" });
  assert.equal((await post("/api/resume", {})).status, 200);
  await page.goto(`${base}/profile?read=3#resume`, { waitUntil: "load" });
  await page.waitForTimeout(2000);
  const paper = page.locator("#resume div.font-serif"), note = page.locator('#resume [data-date-gap="month"]');
  assert.match(await paper.innerText(), /2020 – 2024/);
  assert.match(await note.innerText(), /这份简历的教育时间不全：.*Northfield University.*缺月份。补上后这里会自动更新/);
  assert.match(await row(phd).locator("[data-missing-dates]").textContent(), /缺月份：开始和毕业都只写了年份/);
  await shot("3-year-only");
  await note.getByRole("link", { name: "去补月份 →" }).click();
  const atBox = () => page.evaluate(() => [document.activeElement?.getAttribute("data-date-box"), document.activeElement?.value, document.activeElement?.selectionStart]);
  await page.waitForTimeout(600);
  assert.deepEqual(await atBox(), ["start", "2020", 4], "the keyboard is at the end of the year");
  assert.match(await F.locator("#date-hint").innerText(), /写到月，比如 2024-09/);
  await page.keyboard.type("-09");
  await F.locator('[data-date-box="end"]').fill("2024-05");
  await F.locator("form").getByRole("button", { name: "保存" }).click();
  await row(phd).getByText("2020-09 – 2024-05").waitFor();
  // the resume written before shows the months, without being made again
  await page.goto(`${base}/profile?read=4#resume`, { waitUntil: "load" });
  await page.waitForTimeout(2000);
  assert.match(await paper.innerText(), /Sep 2020 – May 2024/);
  assert.doesNotMatch(await note.textContent(), /Northfield/);
  assert.match(await note.textContent(), /Harbor College/);
  // from another page, straight into the box; then "the year is enough", which ends it everywhere and stays
  await page.goto(`${base}/settings`, { waitUntil: "load" });
  await page.goto(`${base}/profile#dates-${mba}`, { waitUntil: "load" });
  await page.waitForTimeout(2000);
  assert.deepEqual(await atBox(), ["start", "2018", 4]);
  await F.locator("form").getByRole("button", { name: "取消" }).click();
  await row(mba).getByRole("button", { name: "只写年份就行" }).click();
  await row(mba).locator("[data-missing-dates]").waitFor({ state: "detached" });
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(1500);
  assert.equal(await page.locator("#resume [data-date-gaps]").count(), 0);
  assert.equal(await row(mba).locator("[data-missing-dates]").count(), 0);
  assert.match(await paper.textContent(), /2018 – 2019/);

  // a narrow window: nothing to scroll sideways
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(400);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scroll at 390");
  await shot("3-narrow");
  await page.setViewportSize({ width: 1280, height: 900 });

  // the phone: a number without its country is asked for, a good one is written one way
  assert.equal((await post("/api/profile", { resume_header: { name: "Lin Zhou", email: "lin.zhou@example.com", phone: "617555" } })).body.error, "phone_invalid");
  assert.equal((await post("/api/profile", { resume_header: { name: "Lin Zhou", email: "lin.zhou@example.com", phone: "6175550123" } })).status, 200);
  await page.goto(`${base}/profile?read=2#header`, { waitUntil: "load" });
  await page.waitForTimeout(1500);
  assert.match(await page.locator('[data-field="phone"]').first().inputValue().catch(() => page.locator('[data-field="phone"] input').first().inputValue()), /617 555 0123/);
  await shot("4-header");
  assert.deepEqual(errors, []);
});
