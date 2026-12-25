// In a headless browser: Settings › Your answers › expected salary, the user's own rule (a place in the posted range, a percentage of their own, a floor, a figure
// for postings with no range, the worked example, a refused value), and the amber box for someone on F-1 whose profile says "no sponsorship needed" (Settings and
// Profile: one button changes it, nothing changes before). Real dev server, own port, data folder and build folder; invented data only; nothing leaves this
// computer. Skipped when Playwright is not installed. OJ_SHOTS=<folder> also saves pictures of the pages.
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
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

test("the expected salary by the user's own rule, and sponsorship on F-1, on the page", { timeout: 400_000, skip: chromium ? false : "playwright is not installed" }, async (t) => {
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-salary-ui-"));
  t.after(() => fs.rmSync(DATA, { recursive: true, force: true }));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
    cwd: WEB, env: { ...process.env, OJ_AUTO_REFRESH: "0", OJ_DATA_DIR: DATA, OJ_NEXT_DIST: ".next-test-salary-ui", PORT: String(port) }, stdio: "ignore",
  });
  t.after(() => server.kill("SIGTERM"));
  for (let i = 0; i < 150; i++) {
    if (await fetch(`${base}/privacy`, { headers: { connection: "close" } }).then((r) => r.ok, () => false)) break;
    await sleep(1000);
  }
  const browser = await chromium.launch({ headless: true, args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "--use-mock-keychain", "--password-store=basic"] });
  t.after(() => browser.close());
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "zh-CN", deviceScaleFactor: process.env.OJ_SHOTS ? 2 : 1 });
  await ctx.addCookies([{ name: "lang", value: "zh", url: base }]);
  const page = await ctx.newPage();
  const shot = async (sel, name) => { if (process.env.OJ_SHOTS) await page.locator(sel).first().screenshot({ path: path.join(process.env.OJ_SHOTS, `${name}.png`) }); };
  await page.goto(`${base}/settings`, { waitUntil: "load" });
  await page.waitForTimeout(2000);
  const profile = (body) => page.evaluate(async (b) => (await fetch("/api/profile", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) })).status, body);
  let read = 0;
  for (let i = 0; i < 10 && read !== 200; i++) { read = await profile({ notice_read: true }); if (read !== 200) await sleep(1000); }
  assert.equal(read, 200);
  assert.equal(await profile({ visa_status: "f1_opt", needs_sponsor: false }), 200);
  // the sections are folded until their address is opened
  const open = async (url) => { await page.goto("about:blank"); await page.goto(base + url, { waitUntil: "load" }); };
  await open("/settings#your-answers");

  // ---- the salary
  const salary = () => page.evaluate(async () => (await (await fetch("/api/answers")).json()).items.find((i) => i.key === "salary"));
  const row = page.locator('[data-answer="salary"]'), form = page.locator('[data-answer-form="salary"]');
  // (the first press may come before the page is live)
  for (let i = 0; i < 20 && !(await form.isVisible()); i++) { await row.locator('[data-change="salary"]').click(); await page.waitForTimeout(500); }
  await form.locator('input[value="range"]').check();
  assert.equal(await form.locator("[data-salary-at]").inputValue(), "50", "the median to begin with");
  assert.match(await form.locator("[data-salary-example]").innerText(), /\$100,000–\$140,000，会填 \$120,000/);
  await form.locator("[data-salary-fallback]").selectOption("fixed");
  await form.getByLabel("最低（美元）").fill("115,000");
  await shot('[data-answer-form="salary"]', "salary-median");
  await form.getByRole("button", { name: "保存" }).click();
  await row.locator("[data-saved]").waitFor();
  assert.deepEqual((await salary()).data, { mode: "range", at: 50, fallback: "fixed", min: 115000, period: "year" });
  assert.equal(await row.locator("[data-answer-value]").innerText(), "原帖范围的中位数；原帖没写范围时填每年 $115,000");
  await shot('[data-answer="salary"]', "salary-saved");

  // a percentage of their own: the box stays while a number with a name (50) is typed; a floor under the example; a wrong value says why
  await row.locator('[data-change="salary"]').click();
  assert.equal(await form.locator("[data-salary-fallback]").inputValue(), "fixed", "the saved rule is what the form shows");
  await form.locator("[data-salary-at]").selectOption("own");
  const percent = form.locator("[data-salary-percent]");
  await percent.pressSequentially("50");
  assert.equal(await percent.inputValue(), "50");
  await percent.fill("150");
  assert.equal(await form.locator("[data-salary-example]").count(), 0, "no example of a rule that cannot be");
  await form.getByRole("button", { name: "保存" }).click();
  assert.match(await form.getByRole("alert").innerText(), /0 到 100/);
  await percent.fill("60");
  await form.locator("[data-salary-adjust]").fill("5");
  assert.match(await form.locator("[data-salary-example]").innerText(), /会填 \$130,000|会填 \$130,500/);
  await form.locator("[data-salary-floor]").fill("135000");
  assert.match(await form.locator("[data-salary-example]").innerText(), /会填 \$135,000（不低于你设的数）/);
  await form.locator("[data-salary-fallback]").selectOption("self");
  await shot('[data-answer-form="salary"]', "salary-own");
  await form.getByRole("button", { name: "保存" }).click();
  await row.locator("[data-saved]").waitFor();
  assert.deepEqual((await salary()).data, { mode: "range", at: 60, adjust: 5, fallback: "self", floor: 135000, period: "year" });
  // Undo after Remove brings the rule back
  await row.locator('[data-remove="salary"]').click();
  await row.locator('[data-undo="salary"]').click();
  await row.locator("[data-answer-value]").waitFor();
  assert.equal((await salary()).data.at, 60);

  // ---- sponsorship on F-1
  for (const [url, name] of [["/settings#form-answers", "sponsor-settings"], ["/profile#conditions", "sponsor-profile"]]) {
    await open("/settings");
    await profile({ needs_sponsor: false });
    await open(url);
    const fix = page.locator("[data-sponsor-fix]").first();
    await fix.waitFor();
    assert.match(await fix.innerText(), /F-1/);
    await shot("[data-sponsor-fix]", name);
    for (let i = 0; i < 20 && (await fix.locator("[data-sponsor-yes]").count()); i++) { await fix.locator("[data-sponsor-yes]").click({ timeout: 2000 }).catch(() => {}); await page.waitForTimeout(500); }
    await open(url);
    assert.equal(await page.locator("[data-sponsor-fix]").count(), 0, `${url}: changed with one press`);
  }
  // no such box for another status that needs none
  assert.equal(await profile({ visa_status: "green_card", needs_sponsor: false }), 200);
  await open("/settings#form-answers");
  assert.equal(await page.locator("[data-sponsor-fix]").count(), 0);
});
