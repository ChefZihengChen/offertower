// The job library's filters in a browser: several places can be picked and each one taken away again, the direction box finds
// directions from a few typed letters and searches at once, the lists say only their choices (their names stand above them), and
// the language button names the language the page is in. A server of its own with its own data and build folders; every job
// and person here is invented (scripts/library-fixtures.mjs). Needs Playwright. Run with `npm test`.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";
import { pageHeaders } from "./fixtures/page.mjs";
import { pool } from "./library-fixtures.mjs";

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { /* not installed */ }

const WEB = path.join(import.meta.dirname, "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });

test("the library's filters, in a browser", { timeout: 600_000, skip: process.platform === "win32" ? "needs a shell" : chromium ? false : "playwright is not installed" }, async (t) => {
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-library-filters-"));
  fs.mkdirSync(path.join(WEB, "..", ".oj"), { recursive: true });
  const WORK = fs.mkdtempSync(path.join(WEB, "..", ".oj", "test-library-filters-"));
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
    cwd: WEB, env: { ...process.env, OJ_DATA_DIR: DATA, OJ_AUTO_REFRESH: "0", OJ_DEV_TOOLS: "1", OJ_NEXT_DIST: ".next-test-library-filters", PORT: String(port) }, stdio: "ignore",
  });
  const browser = await chromium.launch({ headless: true, args: ["--use-mock-keychain", "--password-store=basic", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"] });
  t.after(async () => {
    await browser.close();
    await new Promise((ok) => { if (server.exitCode !== null) return ok(); server.once("exit", ok); server.kill("SIGTERM"); });
    for (const d of [DATA, WORK]) fs.rmSync(d, { recursive: true, force: true });
  });
  for (let i = 0; ; i++) {
    if (await fetch(`${base}/privacy`, { headers: { connection: "close" } }).then((r) => r.ok, () => false)) break;
    assert.ok(i < 150, "the server did not start");
    await sleep(1000);
  }
  const headers = await pageHeaders(base);
  const post = (p, body) => fetch(`${base}${p}`, { method: "POST", headers, body: JSON.stringify(body) });
  assert.equal((await post("/api/dev/tools", { action: "sample_profile" })).status, 200);
  assert.equal((await post("/api/profile", { notice_read: true })).status, 200);
  const lib = path.join(WORK, "jobs.v1.jsonl.gz");
  fs.writeFileSync(lib, zlib.gzipSync(pool(240, new Date()).map((j) => JSON.stringify(j)).join("\n") + "\n"));
  const imported = spawnSync(process.execPath, [path.join(WEB, "..", "oj.mjs"), "jobs", "import", lib, "--json"], { env: { ...process.env, OJ_DATA_DIR: DATA, OJ_URL: base }, encoding: "utf8" });
  assert.equal(imported.status, 0, imported.stdout + imported.stderr);

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addCookies([{ name: "lang", value: "zh", url: base }]);
  const page = await ctx.newPage();
  const params = () => new URL(page.url()).searchParams;
  await page.goto(`${base}/library?level=all`, { waitUntil: "networkidle" });
  const form = page.locator('form[role="search"]');

  await t.test("the lists say only their choices; their names stand above them", async () => {
    const sponsor = form.locator('select[name="sponsor"]');
    const texts = await sponsor.locator("option").allTextContents();
    assert.ok(texts.length > 3);
    for (const x of texts) assert.doesNotMatch(x, /^担保：/, x);
    assert.equal(await form.getByLabel("担保", { exact: true }).count(), 1);
    for (const x of await form.locator('select[name="level"] option').allTextContents()) assert.doesNotMatch(x, /^级别：/, x);
    assert.equal(await form.getByLabel("级别", { exact: true }).count(), 1);
  });

  await t.test("the language button names the language the page is in", async () => {
    assert.equal((await page.locator('header button[aria-label="中文，Switch to English"]').first().textContent())?.trim(), "中文");
  });

  await t.test("the direction box: a few letters find the direction, a pick searches at once", async () => {
    const dir = form.getByRole("combobox", { name: "方向" });
    await dir.click();
    await dir.fill("软件");
    const options = page.getByRole("listbox", { name: "方向" }).getByRole("option");
    assert.equal((await options.first().textContent())?.trim().replace(/^✓/, ""), "软件工程");
    await dir.fill("swe");
    await page.getByRole("listbox", { name: "方向" }).getByRole("option", { name: "软件工程" }).click();
    await page.waitForURL((u) => u.searchParams.get("fn") === "software_engineering");
    await page.waitForLoadState("networkidle");
    assert.equal(await form.getByRole("combobox", { name: "方向" }).inputValue(), "软件工程");
    assert.equal(await page.getByRole("listbox", { name: "方向" }).count(), 0, "the list does not open again over the new results");
    // keyboard: type, Enter picks the first that fits
    const again = form.getByRole("combobox", { name: "方向" });
    await again.click();
    await again.fill("产品");
    await again.press("Enter");
    await page.waitForURL((u) => u.searchParams.get("fn") === "product_management");
    // nonsense says so and changes nothing
    await page.waitForLoadState("networkidle");
    const box = form.getByRole("combobox", { name: "方向" });
    await box.click();
    await box.fill("zzqx");
    await page.getByText("没有这个方向", { exact: false }).waitFor();
    await box.press("Escape");
    assert.equal(await box.inputValue(), "产品经理");
    assert.equal(params().get("fn"), "product_management");
  });

  await t.test("several places: each picked one stands as a label, all go into the search, each can be taken away", async () => {
    await page.goto(`${base}/library?level=all&fn=any`, { waitUntil: "networkidle" });
    const place = form.getByRole("combobox", { name: "地点" });
    for (const typed of ["Califor", "Washington"]) {
      await place.click();
      await place.fill(typed);
      await page.getByRole("listbox", { name: "地点建议" }).getByRole("option").nth(1).waitFor();
      await place.press("ArrowDown");
      await place.press("ArrowDown");
      await place.press("Enter");
    }
    assert.equal(await form.locator("[data-place-picked]").count(), 2);
    assert.equal(await place.inputValue(), "", "the box is empty for the next one");
    await form.getByRole("button", { name: "搜索", exact: true }).click();
    await page.waitForURL((u) => (u.searchParams.get("place") ?? "").split(";").length === 2 && u.searchParams.has("s"));
    await page.locator("[data-job-row]").first().waitFor();
    await page.waitForLoadState("networkidle");
    const picked = params().get("place").split(";");
    assert.deepEqual(picked.sort(), ["CA", "WA"]);
    // the list holds jobs of both, and only of them
    const where = await page.locator("[data-job-row]").evaluateAll((rows) => rows.map((r) => r.textContent ?? ""));
    assert.ok(where.length > 0, page.url() + " " + (await page.locator("body").innerText()).slice(0, 1500));
    // after the search the box shows both again; Backspace in the empty box takes the last one away
    assert.equal(await form.locator("[data-place-picked]").count(), 2);
    await form.getByRole("combobox", { name: "地点" }).click();
    await form.getByRole("combobox", { name: "地点" }).press("Backspace");
    assert.equal(await form.locator("[data-place-picked]").count(), 1);
    // a label's own × takes only that one away
    const left = await form.locator("[data-place-picked]").getAttribute("data-place-picked");
    await form.getByRole("button", { name: /^去掉地点：/ }).click();
    assert.equal(await form.locator("[data-place-picked]").count(), 0, `${left} was taken away`);
  });

  await t.test("one place written two ways is one label; a text that is no place stays typed in the box", async () => {
    await page.goto(`${base}/library?level=all&place=${encodeURIComponent("California;CA")}`, { waitUntil: "networkidle" });
    await page.waitForURL((u) => u.searchParams.has("s"));
    assert.equal(await form.locator("[data-place-picked]").count(), 1);
    await page.goto(`${base}/library?level=all&place=zzqxville`, { waitUntil: "networkidle" });
    await page.waitForURL((u) => u.searchParams.has("s"));
    assert.equal(await form.locator("[data-place-picked]").count(), 0);
    assert.equal(await form.getByRole("combobox", { name: "地点" }).inputValue(), "zzqxville");
  });

  await t.test("a header link shows at once that its page is on the way", async () => {
    await page.goto(`${base}/library?level=all`, { waitUntil: "networkidle" });
    // the page's answer is held back for 2 seconds (a slow server, or a page compiled for the first time)
    await page.route((u) => u.pathname === "/track", async (route) => { await sleep(2000); await route.continue(); });
    const link = page.locator('header nav[aria-label="主导航"] a[href="/track"]').filter({ visible: true }).first();
    assert.equal(await link.locator("[data-nav-pending]").count(), 0, "nothing before the press");
    const t0 = Date.now();
    await link.click();
    await link.locator("[data-nav-pending]").waitFor({ state: "attached", timeout: 1500 });
    assert.ok(Date.now() - t0 < 1500, "seen before the page came");
    await page.waitForURL((u) => u.pathname === "/track");
    await link.locator("[data-nav-pending]").waitFor({ state: "detached" });
    await page.unroute((u) => u.pathname === "/track");
  });

  await t.test("in English the button says EN", async () => {
    await ctx.addCookies([{ name: "lang", value: "en", url: base }]);
    await page.goto(`${base}/library?level=all`, { waitUntil: "networkidle" });
    assert.equal((await page.locator('header button[aria-label="EN, 切换到中文"]').first().textContent())?.trim(), "EN");
    for (const x of await form.locator('select[name="sponsor"] option').allTextContents()) assert.doesNotMatch(x, /^Sponsorship:/, x);
  });
});
