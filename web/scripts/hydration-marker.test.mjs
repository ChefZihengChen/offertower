// The browser extension puts a data-jh-ext mark on <html> before the page's scripts run (extension/site.js, run_at document_start). The server's HTML
// does not have it, so React would report a hydration mismatch and Next's dev mode would show a red "1 Issue" badge to everyone with the extension.
// This opens the real dev server in a headless browser with that mark added before hydration and checks there is no hydration error and no badge.
// Everything here is invented; own port, data folder and build folder; nothing leaves this computer.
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

test("the extension's mark on <html> before hydration gives no hydration error and no Issue badge", { timeout: 300_000, skip: chromium ? false : "playwright is not installed" }, async (t) => {
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-hydration-"));
  t.after(() => fs.rmSync(DATA, { recursive: true, force: true }));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
    cwd: WEB, env: { ...process.env, OJ_DATA_DIR: DATA, OJ_NEXT_DIST: ".next-test-hydration", PORT: String(port) }, stdio: "ignore",
  });
  t.after(() => server.kill("SIGTERM"));
  for (let i = 0; i < 150; i++) {
    if (await fetch(`${base}/privacy`, { headers: { connection: "close" } }).then((r) => r.ok, () => false)) break;
    await sleep(1000);
  }
  const browser = await chromium.launch({ headless: true, args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "--use-mock-keychain", "--password-store=basic"] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const seen = [];
  page.on("console", (m) => seen.push(`${m.type()}: ${m.text()}`));
  page.on("pageerror", (e) => seen.push(`pageerror: ${e.message}`));
  // what extension/site.js does, before any script of the page
  await page.addInitScript(() => {
    const mark = () => { if (document.documentElement) { document.documentElement.dataset.jhExt = "0.0.0-test"; return true; } return false; };
    if (!mark()) new MutationObserver((_m, o) => { if (mark()) o.disconnect(); }).observe(document, { childList: true });
  });
  for (const p of ["/privacy", "/library", "/settings"]) {
    await page.goto(base + p, { waitUntil: "load" });
    await page.waitForTimeout(6000);   // hydration and the dev overlay need a moment
    assert.equal(await page.evaluate(() => document.documentElement.dataset.jhExt), "0.0.0-test", `${p}: the mark is on <html>`);
    const hydration = seen.filter((x) => /hydrat|did not match|server rendered html|data-jh-ext/i.test(x));
    assert.deepEqual(hydration, [], `${p}: no hydration report in the console`);
    const badge = await page.evaluate(() => {
      const root = document.querySelector("nextjs-portal")?.shadowRoot;
      return root ? (root.textContent ?? "") : "";
    });
    assert.doesNotMatch(badge, /\b\d+\s+Issues?\b/i, `${p}: no Issue badge (${badge.slice(0, 120)})`);
  }
});
