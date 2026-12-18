// An address that names a group of the settings page (/settings#group-ai) opens every section of that group and brings the group's
// title into view; the sections of the other groups stay as they were. Real dev server and headless browser, own port, data folder
// and build folder; nothing leaves this computer.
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

test("/settings#group-ai opens every section of the group and scrolls to its title", { timeout: 300_000, skip: chromium ? false : "playwright is not installed" }, async (t) => {
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-group-"));
  t.after(() => fs.rmSync(DATA, { recursive: true, force: true }));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
    cwd: WEB, env: { ...process.env, OJ_AUTO_REFRESH: "0", OJ_DATA_DIR: DATA, OJ_NEXT_DIST: ".next-test-group", PORT: String(port) }, stdio: "ignore",
  });
  t.after(() => server.kill("SIGTERM"));
  for (let i = 0; i < 150; i++) {
    if (await fetch(`${base}/privacy`, { headers: { connection: "close" } }).then((r) => r.ok, () => false)) break;
    await sleep(1000);
  }
  const browser = await chromium.launch({ headless: true, args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "--use-mock-keychain", "--password-store=basic"] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1000, height: 500 } });
  const state = () => page.evaluate(() => {
    const open = (g) => [...document.querySelectorAll(`#${g} details[data-section]`)].map((d) => d.open);
    const r = document.getElementById("group-ai").getBoundingClientRect();
    return { ai: open("group-ai"), applying: open("group-applying"), other: open("group-other"), top: r.top };
  });

  await page.goto(`${base}/settings`, { waitUntil: "load" });
  await page.waitForSelector("details[data-section]");
  await page.waitForTimeout(3000);   // hydration
  const before = await state();
  assert.ok(before.ai.length >= 3 && before.applying.length >= 2 && before.other.length >= 2, "the three groups are there");
  assert.ok(before.ai.some((x) => !x), "not every section of the group is open to begin with");

  // the address names the group
  await page.goto(`${base}/settings#group-ai`, { waitUntil: "load" });
  await page.waitForTimeout(3000);
  let now = await state();
  assert.ok(now.ai.every(Boolean), "every section of the group is open");
  assert.deepEqual(now.applying, before.applying, "the other groups stay as they were");
  assert.deepEqual(now.other, before.other);
  assert.ok(Math.abs(now.top) < 120, `the group's title is at the top of the window (${now.top})`);

  // a link on the page to a group works again when the address has not changed
  await page.evaluate(() => { for (const d of document.querySelectorAll("#group-ai details[data-section]")) d.open = false; window.scrollTo(0, 0); });
  await page.evaluate(() => { const a = document.createElement("a"); a.href = "#group-ai"; a.id = "go"; a.textContent = "go"; document.body.prepend(a); });
  await page.evaluate(() => document.getElementById("go").click());   // the first-use notice covers the page for a new user
  await page.waitForTimeout(500);
  now = await state();
  assert.ok(now.ai.every(Boolean), "a click on a link to the group opens it too");

  // one section's own anchor still opens just that section (the group did not take its place)
  await page.goto(`${base}/settings#billing`, { waitUntil: "load" });
  await page.waitForTimeout(3000);
  assert.equal(await page.evaluate(() => document.getElementById("billing").open), true);
});
