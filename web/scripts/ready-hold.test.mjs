// The "ready to apply" list after "I applied" (night-run rounds 3 and 4): the row stays exactly as it was (same content, same height), greyed,
// with its links and buttons off, for the 5 seconds of the Undo, so the next row does not move under the pointer and a second press cannot
// mark it too. A real server of its own (its own data folder and build folder) and a real browser, on a wide window and on a phone-wide one;
// the jobs are invented and written into this test's own database.
// Needs Playwright (NODE_PATH=~/.cache/open-jobhunt/playwright/node_modules); without it the browser part is skipped, which is not a pass.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { /* not installed */ }

const WEB = path.join(import.meta.dirname, "..");
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const JOBS = [
  ["greenhouse:lumenfield:101", "Lumenfield Analytics", "Data Analyst, New Grad"], ["greenhouse:quillstone:102", "Quillstone Software", "Product Analyst"],
  ["greenhouse:brightwater:105", "Brightwater Labs", "Junior Data Analyst"], ["greenhouse:lantern:106", "Lantern Cooperative", "Business Analyst"],
  ["greenhouse:redmaple:107", "Red Maple Retail Group", "Merchandising Analyst"],
];

test("after 'I applied' the row stays as it was for the Undo (same height); a second press at the same place does not mark the next row", { timeout: 600_000, skip: chromium ? false : "playwright is not installed" }, async (t) => {
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-ready-hold-"));
  fs.mkdirSync(path.join(WEB, "..", ".oj"), { recursive: true });
  const WORK = fs.mkdtempSync(path.join(WEB, "..", ".oj", "test-ready-hold-"));
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  let server = null;
  const start = async () => {
    server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
      cwd: WEB, env: { ...process.env, OJ_DATA_DIR: DATA, OJ_AUTO_REFRESH: "0", OJ_DEV_TOOLS: "1", OJ_NEXT_DIST: ".next-test-ready-hold", PORT: String(port) }, stdio: "ignore",
    });
    for (let i = 0; i < 150; i++) {
      if (await fetch(`${base}/privacy`, { headers: { connection: "close" } }).then((r) => r.ok, () => false)) return;
      await sleep(1000);
    }
    assert.fail("the server did not start");
  };
  const stop = () => new Promise((ok) => { if (!server || server.exitCode !== null) return ok(); server.once("exit", ok); server.kill("SIGTERM"); });
  t.after(async () => { await stop(); for (const d of [DATA, WORK]) fs.rmSync(d, { recursive: true, force: true }); });
  const ask = async (url, init = {}) => { for (let i = 0; ; i++) { try { return await fetch(url, { ...init, headers: { connection: "close", ...(init.headers ?? {}) } }); } catch (e) { if (i >= 4) throw e; await sleep(1500); } } };
  const post = (p, body) => ask(`${base}${p}`, { method: "POST", headers: { origin: base, "content-type": "application/json" }, body: JSON.stringify(body) });

  await start();
  assert.equal((await post("/api/dev/tools", { action: "sample_profile" })).status, 200);
  assert.equal((await post("/api/profile", { notice_read: true })).status, 200);
  const lib = path.join(WORK, "jobs.v1.jsonl.gz");
  fs.writeFileSync(lib, zlib.gzipSync(JOBS.map(([job_key, company, title]) => JSON.stringify({ job_key, group_key: `${company}|${title}`, company, title, url: `https://boards.example.com/${job_key.replace(/\W+/g, "-")}`,
    ats: job_key.split(":")[0], status: "open", first_seen: new Date().toISOString().slice(0, 10), jd_text: `Fictional posting for ${title} at ${company}. `.repeat(6), function: "data_analytics", seniority: "entry",
    employment_type: "full_time", states: ["NY"], board_location: "New York, NY", workplace: "onsite", sponsor_status: "jd_yes", skills: ["SQL"], majors: [] })).join("\n") + "\n"));
  const imported = spawnSync(process.execPath, [path.join(WEB, "..", "oj.mjs"), "jobs", "import", lib, "--json"], { env: { ...process.env, OJ_DATA_DIR: DATA, OJ_URL: base }, encoding: "utf8" });
  assert.equal(imported.status, 0, imported.stdout + imported.stderr);

  // ready jobs, written straight into this test's database
  await stop();
  const ids = [];
  {
    const pg = await PGlite.create(path.join(DATA, "pg"), { extensions: { pg_trgm } });
    const { rows: [u] } = await pg.query("select user_id from profiles limit 1");
    const { rows: [fact] } = await pg.query("select id from facts where user_id = $1 order by id limit 1", [u.user_id]);
    const resume = { education: [], experience: [{ org: "Maple Campus Store", title: "Data Assistant", location: null, start: "2025-01", end: null, bullets: [{ text: "Built weekly sales reports in SQL", fact_ids: [Number(fact?.id ?? 1)] }] }], projects: [], skills: [] };
    for (const [n, [key]] of JOBS.entries()) {
      const { rows: [c] } = await pg.query("insert into cards (user_id, job_key, source, decision, decided_at, prep, prep_started, prep_done, score) values ($1, $2, 'search', 'want', now() - ($3 || ' minutes')::interval, 'ready', now(), now(), 80) on conflict (user_id, job_key) do update set decision = 'want', decided_at = excluded.decided_at, prep = 'ready', prep_started = now(), prep_done = now() returning id", [u.user_id, key, String(n)]);
      ids.push(Number(c.id));
      const [ats, board, job_id] = key.split(":");
      const form = { ats, board, job_id, apply_url: "https://boards.example.com/form", read_at: new Date().toISOString(), questions: [] };
      await pg.query("insert into packs (card_id, user_id, mode, resume, form) values ($1, $2, 'agent', $3::jsonb, $4::jsonb)", [c.id, u.user_id, JSON.stringify(resume), JSON.stringify(form)]);
    }
    await pg.close();
  }
  await start();

  // the jobs the app has as applied to (the AI door's list: card numbers)
  const appliedCards = () => {
    const r = spawnSync(process.execPath, [path.join(WEB, "..", "oj.mjs"), "applied", "list", "--json"], { env: { ...process.env, OJ_DATA_DIR: DATA, OJ_URL: base }, encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return JSON.parse(r.stdout).jobs.map((j) => Number(j.card)).sort((a, b) => a - b);
  };

  const browser = await chromium.launch({ headless: true, args: ["--use-mock-keychain", "--password-store=basic", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"] });
  t.after(() => browser.close());
  // (the dev server compiles a route the first time it is asked: warm the one the press uses, with a harmless call, so that the timing below is the page's)
  assert.equal((await post(`/api/cards/${ids[0]}`, { action: "apply_click" })).status, 200);

  const alreadyApplied = [];
  for (const width of [1200, 375]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
    await ctx.addCookies([{ name: "lang", value: "zh", url: base }]);
    await ctx.route((u) => u.hostname !== "127.0.0.1", (r) => r.abort());
    const page = await ctx.newPage();
    page.setDefaultTimeout(30_000);
    const errors = [];
    page.on("pageerror", (x) => errors.push(String(x)));
    await page.goto(`${base}/apply`);
    await page.locator("[data-ready-row]").first().waitFor();
    const order = () => page.locator("[data-ready-row]").evaluateAll((x) => x.map((e) => Number(e.dataset.readyRow)));
    const before = await order();
    assert.equal(before.length, JOBS.length - alreadyApplied.length, `${width}: the jobs not applied to yet`);
    const [first, second] = before;
    const row = (id) => page.locator(`[data-ready-row="${id}"]`);
    const top = async (id) => (await row(id).boundingBox());
    const firstBox = await top(first), secondBox = await top(second);
    const button = await row(first).locator("[data-applied]").boundingBox();

    await row(first).locator("[data-applied]").click();
    await sleep(300);
    // 300 ms later: the first row is still there, in the first place, as tall as before, said as applied; the second has not moved at all
    assert.deepEqual(await order(), before, `${width}: the same rows in the same order`);
    assert.equal(await page.locator(`[data-ready-row="${first}"][data-ready-held]`).count(), 1, `${width}: the first row is held in place`);
    assert.match(await row(first).innerText(), /已投/);
    const firstNow = await top(first), secondNow = await top(second);
    assert.ok(Math.abs(firstNow.height - firstBox.height) <= 2, `${width}: the held row is as tall as before (${firstBox.height} -> ${firstNow.height})`);
    assert.ok(Math.abs(secondNow.y - secondBox.y) <= 2, `${width}: the second row did not move (${secondBox.y} -> ${secondNow.y})`);
    assert.equal(await row(second).locator("[data-applied]").isEnabled(), true, `${width}: the second row is untouched`);
    // a second press where the first row's button was, and one on the company name of the row now under the pointer's old place: nothing is marked, no other page opens
    await sleep(250);
    await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2);
    await page.mouse.click(secondBox.x + 20, secondBox.y + 12);   // (the pointer is where the second row's first line was)
    await sleep(600);
    assert.match(page.url(), /\/apply\/?$/, `${width}: still on the list (no job page opened by a second press)`);
    assert.deepEqual(await order(), before, `${width}: still the same rows`);
    assert.equal(await page.locator(`[data-ready-row="${second}"][data-ready-held]`).count(), 0);
    assert.deepEqual(appliedCards(), [...alreadyApplied, first].sort((a, b) => a - b), `${width}: only the first job is marked applied, the second is not`);
    // when the Undo is over the held row goes, and the others stay
    await page.locator(`[data-ready-row="${first}"]`).waitFor({ state: "detached", timeout: 15_000 });
    assert.deepEqual(await order(), before.slice(1));
    assert.deepEqual(errors, []);
    alreadyApplied.push(first);
    await ctx.close();
  }
});
