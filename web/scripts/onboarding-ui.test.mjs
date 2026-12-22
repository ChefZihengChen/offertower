// The onboarding page in a headless browser (own port 3400-3409, data folder and build folder; invented data): the status as eight cards,
// "not sure" about sponsorship stored as needed and said so, the directions in four groups; the phone's country code, its error right under
// the box and the switch to +86; the common form questions at step 3, saved to the same list as Settings, none of them required.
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
  for (const p of [3405, 3406, 3404, 3407, 3403, 3408]) {
    const ok = await new Promise((res) => { const s = net.createServer(); s.once("error", () => res(false)); s.listen(p, "127.0.0.1", () => s.close(() => res(true))); });
    if (ok) return p;
  }
  throw new Error("no free port in 3403-3408");
}

test("onboarding: cards, the phone, the common questions", { timeout: 400_000, skip: chromium ? false : "playwright is not installed" }, async (t) => {
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-onboarding-ui-"));
  t.after(() => fs.rmSync(DATA, { recursive: true, force: true }));
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
    cwd: WEB, detached: true, env: { ...process.env, OJ_AUTO_REFRESH: "0", OJ_DATA_DIR: DATA, OJ_NEXT_DIST: ".next-test-onboarding-ui", PORT: String(port) }, stdio: "ignore",
  });
  t.after(() => { try { process.kill(-server.pid, "SIGTERM"); } catch { /* gone */ } });
  for (let i = 0; i < 150; i++) { if (await fetch(`${base}/privacy`, { headers: { connection: "close" } }).then((r) => r.ok, () => false)) break; await sleep(1000); }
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

  // step 1
  assert.equal(await page.locator("[data-visa]").count(), 8);
  const tops = await page.locator("[data-visa]").evaluateAll((l) => l.map((e) => Math.round(e.getBoundingClientRect().top)));
  assert.equal(new Set(tops).size, 4, "two columns in a narrow window");
  assert.deepEqual(await page.locator("[data-role-group]").evaluateAll((l) => l.map((e) => e.getAttribute("data-role-group"))), ["tech", "product", "business", "engineering"]);
  await page.locator('[data-sponsor="unsure"]').click();
  assert.match(await page.locator("[data-sponsor-unsure]").innerText(), /先按「需要」记/);
  assert.deepEqual(await page.locator("[data-sponsor]").evaluateAll((l) => l.map((e) => e.getAttribute("aria-pressed"))), ["false", "false", "true"], "one of the three");
  await page.locator('[data-visa="f1_student"]').click();
  await page.locator("[data-f1-work]").waitFor();
  await page.locator('[data-visa="citizen"]').click();
  assert.equal(await page.locator("[data-f1-work]").count(), 0, "a citizen is not asked about CPT or OPT");
  await page.locator('[data-visa="f1_student"]').click();
  await page.locator("[data-f1-work]").getByRole("button", { name: "还没批" }).click();
  await page.locator('input[type="month"]').fill("2027-05");
  await page.getByRole("button", { name: "实习", exact: true }).click();
  await page.getByRole("button", { name: "数据分析", exact: true }).click();
  await page.getByRole("button", { name: "Remote", exact: true }).click();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scroll at 390");
  await shot("5-onboarding-step1");
  await page.getByRole("button", { name: "保存，下一步" }).click();

  // step 2: the phone
  const phone = page.locator("#header-phone"), problem = page.locator("[data-phone-problem]");
  await phone.waitFor();
  await page.getByPlaceholder("Lin Zhou").fill("Lin Zhou");
  await page.getByPlaceholder("lin.zhou@example.edu").fill("lin.zhou@example.com");
  await phone.fill("617555");
  await phone.blur();
  assert.match(await problem.innerText(), /美国号码要 10 位/);
  await shot("6-onboarding-phone");
  await phone.fill("13800138000");
  await phone.blur();
  assert.match(await problem.innerText(), /像是中国手机号/);
  await problem.getByRole("button", { name: "改成中国号码 +86" }).click();
  const dial = page.locator('[data-field="phone"] select'), shownAs = page.locator("[data-phone-shown]");
  assert.deepEqual([await dial.inputValue(), await phone.inputValue()], ["86", "138 0013 8000"], "the dropdown says +86, the box does not repeat it");
  assert.equal(await problem.count(), 0);
  // pasted, or filled in by the browser, with its own country code: recognised at once, whatever the dropdown said
  for (const [text, code, box] of [["+1 (617) 555-0123", "1", "617 555 0123"], ["+86 138 0013 8000", "86", "138 0013 8000"], ["0016175550123", "1", "617 555 0123"], ["+91 98765 43210", "91", "98765 43210"]]) {
    await phone.fill(text);
    assert.deepEqual([await dial.inputValue(), await phone.inputValue()], [code, box], text);
  }
  await page.locator("[data-said]").getByText("国家码已切到 +91 印度").waitFor();
  // typed by hand: nothing moves until the number is whole
  await phone.fill("");
  await dial.selectOption("1");
  await phone.pressSequentially("+86 138 0013 800");
  assert.deepEqual([await dial.inputValue(), await phone.inputValue()], ["1", "+86 138 0013 800"]);
  await phone.press("0");
  assert.deepEqual([await dial.inputValue(), await phone.inputValue()], ["86", "138 0013 8000"]);
  // +1 with too few digits: the code goes to the dropdown, the rest stays
  await phone.fill("+1 617 555");
  await phone.blur();
  assert.deepEqual([await dial.inputValue(), await phone.inputValue()], ["1", "617 555"]);
  assert.match(await problem.innerText(), /美国号码要 10 位/);
  // another country, and from +1 to it without jumping back
  await phone.fill("+44 20 7946 0958");
  await phone.blur();
  assert.deepEqual([await dial.inputValue(), await phone.inputValue()], ["other", "+44 20 7946 0958"]);
  await phone.fill("+1 617 555 0123");
  await dial.selectOption("other");
  assert.deepEqual([await dial.inputValue(), await phone.inputValue()], ["other", "617 555 0123"]);
  // 1-617-555-0123, and eleven digits that can be read two ways
  await dial.selectOption("1");
  await phone.fill("1-617-555-0123");
  await phone.blur();
  assert.equal(await phone.inputValue(), "617 555 0123");
  await phone.fill("16175550123");
  await phone.blur();
  assert.deepEqual(await problem.locator("[data-phone-read]").allInnerTexts(), ["美国 +1 617 555 0123", "中国 +86 161 7555 0123"]);
  await shot("6b-onboarding-phone-either");
  await problem.locator('[data-phone-read="1"]').click();
  assert.deepEqual([await dial.inputValue(), await phone.inputValue()], ["1", "617 555 0123"]);
  assert.match(await shownAs.innerText(), /简历和申请表上写成 \+1 617 555 0123/);
  await phone.fill("(617) 555-0123");
  await phone.blur();
  assert.equal(await phone.inputValue(), "617 555 0123");
  await page.locator("form").getByRole("button").last().click();

  // step 3: the common questions
  const Q = page.locator("[data-common-questions]");
  await Q.waitFor();
  assert.deepEqual(await Q.locator("[data-answer]").evaluateAll((l) => l.map((e) => e.getAttribute("data-answer"))), ["salary", "start_date", "relocate", "return_school"]);
  await Q.locator('[data-change="relocate"]').click();
  await Q.getByText("是（Yes）").click();
  await Q.getByRole("button", { name: "保存", exact: true }).click();
  await Q.locator('[data-answer="relocate"][data-set="yes"]').waitFor();
  await shot("7-onboarding-step3");
  const saved = (await call("/api/answers")).body.items.filter((i) => i.set).map((i) => [i.key, i.answer]);
  assert.deepEqual(saved, [["relocate", "Yes"]], "only what was answered is stored, in the list Settings shows");
  assert.equal(await page.getByRole("link", { name: /岗位库/ }).count() > 0, true, "the way on does not wait for the answers");

  // what was stored; an old number is shown as it is with a one-click fix on the profile page (not tried here: the check refuses to store one)
  await page.goto(`${base}/profile`, { waitUntil: "load" });
  await page.waitForTimeout(1500);
  assert.match(await page.locator("#conditions").innerText(), /需要担保/);
  assert.equal(await phone.inputValue(), "617 555 0123");
  assert.equal(await page.locator('[data-field="phone"] select').inputValue(), "1");
  // saving something else leaves the phone as it was
  await page.goto(`${base}/profile?s=1#header`, { waitUntil: "load" });
  await page.waitForTimeout(1500);
  await page.locator('#header input[placeholder="Boston, MA"]').fill("Boston, MA");
  await page.locator("#header").getByRole("button", { name: "保存抬头" }).click();
  await page.locator("#header").getByRole("status").first().waitFor();
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(1500);
  assert.equal(await phone.inputValue(), "617 555 0123");
  assert.match(await page.locator("#header [data-phone-shown]").textContent(), /\+1 617 555 0123/);
  assert.deepEqual(errors, []);
});
