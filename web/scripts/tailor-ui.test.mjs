// "Tailor materials" in a browser, from a job in the job library to the form that opens: the buttons, what they turn into, the
// saved list, "open link" and "auto-fill application". A server of its own with its own data folder; a stand-in for the AI
// (fixtures/fake-ai.mjs) and one for the browser extension (fixtures/pretend-extension.mjs); a request to a hiring site is
// answered by fixtures/offline-preload.cjs. Every job and person here is invented. Needs Playwright.
// OJ_UI_SHOTS=<folder> also saves pictures of the pages there. Run with `npm test`.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";
import { stage, temp } from "./fixtures/ai-stage.mjs";
import { pageHeaders } from "./fixtures/page.mjs";
import { pretendExtension } from "./fixtures/pretend-extension.mjs";

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { /* not installed */ }

const WEB = path.join(import.meta.dirname, "..");
const SHOTS = process.env.OJ_UI_SHOTS;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (fn, what, ms = 60_000) => { for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; assert.ok(Date.now() < end, `waited too long: ${what}`); await sleep(100); } };
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });

// the first one's form can be read (by the preload's invented form), the last one's cannot, nor Fernhill Retail's: the two answers
// of our own (why this company, why this role) are written only for a form that cannot be read
const UNREAD = [7];
const NAMES = ["Harbor Analytics A", "Lantern Cooperative", "Maple Tools", "Brightwater Labs", "Quillstone Software", "Cedar Point Data", "Juniper Freight", "Fernhill Retail", "Northgate Foods", "Unreadable Forms Co"];
const JOBS = NAMES.map((company, i) => ({
  job_key: i === NAMES.length - 1 ? "greenhouse:unreadable:900" : UNREAD.includes(i) ? `greenhouse:unreadable:${100 + i}` : `greenhouse:co${i}:${100 + i}`, group_key: `${company}|Data Analyst`, company, title: "Data Analyst, New Grad", url: `https://boards.example.com/co${i}/${100 + i}`,
  ats: "greenhouse", status: "open", first_seen: new Date().toISOString().slice(0, 10), jd_text: `Fictional posting for a data analyst at ${company}. `.repeat(8), function: "data_analytics", seniority: "entry",
  employment_type: "full_time", states: ["CA"], board_location: "San Francisco, CA", workplace: "onsite", sponsor_status: "jd_yes", skills: ["Python", "SQL"], majors: [],
}));

test("from a job to its open form, in a browser", { timeout: 900_000, skip: process.platform === "win32" ? "needs a shell" : chromium ? false : "playwright is not installed" }, async (t) => {
  const s = stage();
  fs.mkdirSync(path.join(WEB, "..", ".oj"), { recursive: true });
  const DATA = temp("oj-tailor-ui-"), WORK = fs.mkdtempSync(path.join(WEB, "..", ".oj", "test-tailor-ui-")), NET_LOG = path.join(WORK, "net.log");
  process.on("exit", () => fs.rmSync(WORK, { recursive: true, force: true }));
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], { cwd: WEB, stdio: process.env.OJ_TEST_LOG ? ["ignore", fs.openSync(process.env.OJ_TEST_LOG, "w"), fs.openSync(process.env.OJ_TEST_LOG, "a")] : "ignore",
    env: { ...process.env, OJ_DATA_DIR: DATA, OJ_AUTO_REFRESH: "0", OJ_DEV_TOOLS: "1", OJ_NEXT_DIST: ".next-test-tailor-ui", PORT: String(port), OJ_AI_CLAUDE: s.at("claude"), OJ_AI_CODEX: s.at("codex"),
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require ${path.join(import.meta.dirname, "fixtures", "offline-preload.cjs")}`.trim(), OJ_TEST_NET_LOG: NET_LOG } });
  t.after(() => new Promise((ok) => { if (server.exitCode !== null) return ok(); server.once("exit", ok); server.kill("SIGTERM"); }));
  await until(() => fetch(`${base}/privacy`, { headers: { connection: "close" } }).then((r) => r.ok, () => false), "the server", 150_000);

  // connection: close: spawnSync (oj.mjs) stops this process for a while, and a connection kept from before it may be closed by then
  const ask = async (url, init) => { for (let i = 0; ; i++) { try { return await fetch(url, { ...init, headers: { connection: "close", ...init?.headers } }); } catch (e) { if (i >= 4) throw e; await sleep(1000); } } };
  // as the user's page calls: with the cookie a page the browser opened was handed (what only the user may do asks for it, lib/guard pageOnly)
  let user = null;
  const post = async (p, body = {}) => { const r = await ask(`${base}${p}`, { method: "POST", headers: user ??= await pageHeaders(base), body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  const status = async () => (await ask(`${base}/api/apply/status`)).json();
  const cards = async () => (await status()).cards;
  const ids = {};   // company -> card
  const at = async (id) => (await cards()).find((c) => c.id === id)?.stage ?? null;
  const reach = (id, want) => until(async () => (await at(id)) === want, `job ${id}: ${want}`);

  // no real keychain is touched, no window opens, and no name but this computer's resolves
  const browser = await chromium.launch({ headless: true, args: ["--use-mock-keychain", "--password-store=basic", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"] });
  t.after(() => browser.close());
  const open = async (o = {}) => {
    const ctx = await browser.newContext({ viewport: { width: o.width ?? 1200, height: 900 }, reducedMotion: "reduce" });
    await ctx.addCookies([{ name: "lang", value: o.lang ?? "zh", url: base }]);
    const outside = [];
    await ctx.route((u) => u.hostname !== "127.0.0.1", (r) => { outside.push(r.request().url()); return r.abort(); });
    if (o.ext) await ctx.addInitScript(pretendExtension, o.ext);
    const page = await ctx.newPage();
    page.setDefaultTimeout(15_000);
    const errors = [];
    page.on("pageerror", (x) => errors.push(String(x)));
    return { ctx, page, outside, errors };
  };
  const shot = async (page, name) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    await page.addStyleTag({ content: "nextjs-portal{display:none}" });
    await page.screenshot({ path: path.join(SHOTS, `t-${name}.png`), fullPage: true });
  };
  // after a change of size the page may still be laying itself out: it has 3 seconds, and when something does stick out,
  // the message names the last element that reaches past the edge
  const fits = async (page, where) => {
    let wide = null;
    for (const end = Date.now() + 3000; ;) {
      wide = await page.evaluate(() => {
        const w = window.innerWidth;
        if (document.documentElement.scrollWidth <= w) return null;
        const out = [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > w + 1);
        const e = out.at(-1);
        return e ? `<${e.tagName.toLowerCase()} class="${String(e.className).slice(0, 80)}"> "${(e.textContent || "").trim().slice(0, 50)}"` : "?";
      });
      if (!wide || Date.now() > end) break;
      await sleep(100);
    }
    assert.equal(wide, null, `${where}: nothing sticks out on a phone`);
  };
  const sent = (page, type) => page.evaluate((x) => window.__sent.filter((m) => m.type === x), type);
  const job = (page, company) => page.locator("[data-job-row]").filter({ hasText: company });
  const ready = (page, id) => page.locator(`[data-ready-row="${id}"]`), making = (page, id) => page.locator(`[data-making-row="${id}"]`);
  /** The tab that a click opens. When none does: what the page says instead. */
  const opens = async (ctx, link) => {
    const [tab] = await Promise.all([ctx.waitForEvent("page", { timeout: 10_000 }).catch(() => null), link.click()]);
    return tab ?? assert.fail(`no tab opened; the page says: ${JSON.stringify(await link.page().locator('[role="alert"], [data-auto][aria-busy="true"]').allInnerTexts())}`);
  };
  const press = (box, name) => box.getByRole("button", { name });
  /** The page's own code runs this box. Words put in before that make React wake up in the middle of the input event and set the
   *  box to its first words again: the box then holds both. After a (re)load, wait for this before the first fill. */
  const awake = (box) => until(() => box.evaluate((e) => Object.keys(e).some((k) => k.startsWith("__reactProps"))), "the page's code runs the box", 15_000);
  /** The first answer that counts as "look it over" is the one meant, and can be seen: below the bar, its top in the window. */
  const lookedAt = async (page, label, where) => {
    const box = page.locator("#look-first");
    assert.equal(await box.count(), 1, where);
    assert.match(await box.innerText(), label, where);
    await until(() => box.evaluate((e) => {
      const r = e.getBoundingClientRect(), bar = document.querySelector("header"), under = bar && getComputedStyle(bar).position !== "static" ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;
      return r.height > 0 && r.top >= under && r.top + Math.min(r.height, 100) <= window.innerHeight;
    }), `${where}: in view`, 5000);
  };

  assert.equal((await post("/api/dev/tools", { action: "sample_profile" })).status, 200);
  assert.equal((await post("/api/profile", { notice_read: true, pref_view: "list" })).status, 200);

  await t.test("a sample job: it says so, can be kept, and is never written for", async () => {
    const { ctx, page } = await open();
    try {
      await page.goto(`${base}/library`);
      const rows = page.locator("[data-job-row]");
      await rows.first().waitFor();
      const n = await rows.count();
      assert.equal(await page.locator('[data-tailor-state="sample"]').count(), n, "all of them are samples here");
      assert.equal(await page.locator("[data-tailor]").count(), 0, "no button that would be refused");
      assert.equal(await page.locator("[data-skip]").count(), 0, "a sample is not marked not a fit either");
      assert.match(await rows.first().innerText(), /样例，不定制/);
      const key = await rows.first().getAttribute("data-job-row");
      await rows.first().locator("[data-save]").click();
      await rows.first().getByText("已收藏").waitFor();
      const id = await until(async () => (await cards()).find((c) => c.job_key === key && c.stage === "saved")?.id, "saved");
      await shot(page, "today-sample-zh");
      await page.goto(`${base}/saved`);
      await page.locator(`[data-saved-row="${id}"]`).getByText("样例，不定制").waitFor();
      assert.equal(await page.locator("[data-tailor], [data-tailor-all]").count(), 0);
      await page.goto(`${base}/apply/${id}`);
      await page.getByText("这是样例岗位，只用来熟悉操作，不会生成简历。").waitFor();
      assert.equal(await page.locator("[data-tailor], [data-auto]").count(), 0);
      await shot(page, "sample-zh");
      assert.equal((await status()).tailoring, 0);
      assert.equal(s.calls().length, 0, "no AI was started");
      await until(async () => (await post(`/api/cards/${id}`, { action: "unsave" })).status === 200, "taken out again");
    } finally { await ctx.close(); }
  });

  const lib = path.join(WORK, "jobs.v1.jsonl.gz");
  fs.writeFileSync(lib, zlib.gzipSync(JOBS.map((j) => JSON.stringify(j)).join("\n") + "\n"));
  const imported = spawnSync(process.execPath, [path.join(WEB, "..", "oj.mjs"), "jobs", "import", lib, "--json"], { env: { ...process.env, OJ_DATA_DIR: DATA, OJ_URL: base }, encoding: "utf8" });
  assert.equal(imported.status, 0, imported.stdout + imported.stderr);
  assert.equal((await post("/api/dev/tools", { action: "new_feed" })).status, 200);
  {
    // the job library lists the jobs of the new feed with their cards
    const html = await (await ask(`${base}/library`)).text();
    for (const [, id, rest] of html.matchAll(/data-card="(\d+)"([\s\S]*?)(?=data-card="|$)/g)) {
      const c = NAMES.filter((n) => rest.includes(n)).sort((a, b) => rest.indexOf(a) - rest.indexOf(b))[0];   // the last row has the rest of the page behind it
      if (c) ids[c] = Number(id);
    }
    for (const n of NAMES.slice(0, 8)) assert.ok(ids[n], `the job library holds ${n}: ${JSON.stringify(ids)}`);
  }
  const A = NAMES[0], B = NAMES[1], C = NAMES[2], D = NAMES[3], E = NAMES[4], LAST = NAMES.at(-1);

  await t.test("no AI tool on this computer: said under the button and in the profile, nothing is started; found again, the same button works", async () => {
    s.away();
    const { ctx, page } = await open();
    try {
      await page.goto(`${base}/library`);
      const row = job(page, A);
      await press(row, /^定制材料/).click();
      await row.getByRole("alert").waitFor();
      assert.match(await row.innerText(), /这台电脑上没找到 Claude Code 或 Codex。装好其中一个并登录，再点一次。/);
      assert.equal(await press(row, /^定制材料/).count(), 1, "the button is the retry: not said twice");
      assert.equal(await press(row, /再试一次/).count(), 0);
      assert.equal(await at(ids[A]), null, "nothing was kept");
      // the reason under the button makes that side taller: the three buttons still stand on one line
      const line = await row.evaluate((li) => ["[data-skip]", "[data-save]", "[data-tailor]"].map((q) => { const r = li.querySelector(q).getBoundingClientRect(); return r.top + r.height / 2; }));
      assert.ok(Math.max(...line) - Math.min(...line) <= 1, `不合适, 收藏 and 定制材料 on one line: ${line}`);
      await shot(page, "today-no-tool-zh");
      await page.setViewportSize({ width: 375, height: 800 });
      await fits(page, "no tool");
      await page.setViewportSize({ width: 1200, height: 900 });
      await page.goto(`${base}/settings#ai`);
      await page.locator("#ai [data-ai-none]").waitFor();
      assert.match(await page.locator("#ai > summary").innerText(), /没找到/);
      await page.locator("#ai").getByRole("button", { name: "再找一次" }).click();
      await page.waitForTimeout(500);
      assert.equal(await page.locator("[data-ai-none]").count(), 1);
      s.back();
      await page.locator("#ai").getByRole("button", { name: "再找一次" }).click();
      await page.locator('[data-ai-tool="claude"]').waitFor();
      await shot(page, "settings-ai-zh");
      assert.equal(s.calls().length, 0);
    } finally { if (!fs.existsSync(s.at("claude"))) s.back(); await ctx.close(); }
  });

  await t.test("today: 定制材料 → being tailored → in the list of 等待投递 with its two buttons", async () => {
    s.script({ writer: ["hold"] });
    const { ctx, page, errors } = await open();
    try {
      await page.goto(`${base}/library`);
      const row = job(page, A), order = await page.locator("[data-job-row]").evaluateAll((x) => x.map((e) => e.dataset.jobRow));
      await press(row, /^定制材料/).click();
      await row.locator('[data-tailor-state="tailoring"]').waitFor();
      assert.match(await row.innerText(), /材料定制中|排队中/);
      assert.equal(await press(row, /^暂停/).count(), 1);
      assert.equal(await press(row, /^撤销/).count(), 1);
      assert.equal(await row.locator("[data-save], [data-tailor]").count(), 0);
      assert.deepEqual(await page.locator("[data-job-row]").evaluateAll((x) => x.map((e) => e.dataset.jobRow)), order, "no row moves away under the pointer");
      await page.locator("[data-stage-line]").getByText("材料定制中 1").waitFor();
      await shot(page, "today-tailoring-zh");
      await page.locator("[data-stage-line]").click();
      await page.waitForURL(`${base}/apply`);
      await making(page, ids[A]).waitFor();
      assert.match(await page.locator("#making-title").innerText(), /材料定制中（1）/);
      assert.match(await page.locator("[data-making]").innerText(), /用你的 Claude Code 额度/);
      assert.equal(await page.locator("[data-ready-row]").count(), 0);
      await making(page, ids[A]).getByText("正在写简历和答案").waitFor();
      await shot(page, "apply-tailoring-zh");
      // the job's own page: where it is, and no resume that is not finished
      await page.goto(`${base}/apply/${ids[A]}`);
      await page.locator('[data-tailor-card="tailoring"]').waitFor();
      await page.locator('[data-steps] [aria-current="step"]').getByText("写", { exact: true }).waitFor();
      assert.equal(await page.locator("[data-auto]").count(), 0);
      await shot(page, "job-tailoring-zh");
      await page.goto(`${base}/apply`);
      await making(page, ids[A]).waitFor();
      s.go();
      // it comes by itself, without a reload
      await ready(page, ids[A]).waitFor({ timeout: 30_000 });
      assert.match(await page.locator("#ready-title").innerText(), /写好了，可以投（1）/);
      assert.equal(await ready(page, ids[A]).locator("[data-fresh]").count(), 1);
      assert.equal(await ready(page, ids[A]).locator("[data-posting]").innerText(), "打开链接 ↗");
      assert.equal(await ready(page, ids[A]).locator("[data-auto]").innerText(), "自动申请");
      assert.equal(await ready(page, ids[A]).locator("[data-posting]").getAttribute("href"), JOBS[0].url);
      assert.match(await making(page, ids[A]).innerText(), /✓ 写好了，在下面/);
      await shot(page, "apply-ready-zh");
      await page.goto(`${base}/apply/${ids[A]}`);
      assert.equal(await page.locator("[data-posting]").count(), 1);
      assert.equal(await page.locator("[data-auto]").count(), 1);
      assert.equal(await page.locator("[data-tailor-card]").count(), 0);
      // opened again, the job library keeps it in its place, with where it stands
      await page.goto(`${base}/library`);
      await job(page, A).locator('[data-tailor-state="ready"]').waitFor();
      assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
  });

  await t.test("暂停, 继续, 撤销: on the list and on the job's row; the AI really stops", async () => {
    s.script({ writer: ["hold"] });
    const { ctx, page } = await open();
    try {
      await page.goto(`${base}/library`);
      await press(job(page, B), /^定制材料/).click();
      await press(job(page, C), /^定制材料/).click();
      await until(() => s.calls("writer").length === 2, "both are being written");
      await page.goto(`${base}/apply`);
      const b = making(page, ids[B]);
      await press(b, /^暂停/).click();
      await b.getByText("已暂停").waitFor();
      await reach(ids[B], "paused");
      await until(() => s.calls("writer").filter((c) => alive(c.pid)).length === 1, "the paused one's AI is gone, the other's is not", 8000);
      assert.equal(await making(page, ids[C]).getAttribute("data-stage"), "tailoring");
      await press(b, /^继续/).click();
      await press(b, /^暂停/).waitFor();
      await until(() => s.calls("writer").length === 3, "it goes on");
      // all at once
      await page.locator("[data-pause-all]").click();
      await page.locator("[data-resume-all]").waitFor();
      assert.equal(await page.locator("[data-resume-all]").innerText(), "全部继续（2 个）");
      await until(() => s.calls("writer").every((c) => !alive(c.pid)), "every AI is gone", 8000);
      await shot(page, "apply-paused-zh");
      await page.setViewportSize({ width: 375, height: 800 });
      await fits(page, "paused");
      await shot(page, "apply-paused-zh-375");
      await page.setViewportSize({ width: 1200, height: 900 });
      // taken back: gone from here, undecided again on today's page
      await press(b, /^撤销/).click();
      await page.locator("[data-toast]").getByText(`已撤销「${B}」，不再定制`).waitFor();
      await b.waitFor({ state: "detached" });
      assert.equal(await at(ids[B]), null);
      // "save it" in the note puts it into the saved list
      await page.locator("[data-toast]").getByRole("button", { name: "收藏起来" }).click();
      await reach(ids[B], "saved");
      await press(making(page, ids[C]), /^撤销/).click();
      await making(page, ids[C]).waitFor({ state: "detached" });
      await page.goto(`${base}/library`);
      assert.equal(await press(job(page, C), /^定制材料/).count(), 1, "it can be asked for again");
      assert.equal(s.calls("reviewer").length, 0, "nothing of it was used");
    } finally { await ctx.close(); }
  });

  await t.test("the plan has run out: the page says why once, and 'resume all' goes on", async () => {
    s.script({ writer: ["quota"] });
    const { ctx, page } = await open();
    try {
      await page.goto(`${base}/library`);
      await press(job(page, C), /^定制材料/).click();
      await page.locator("[data-stage-line]").getByText("额度用完，1 个停下了").waitFor();
      await page.goto(`${base}/apply`);
      await page.locator('[data-stopped="quota"]').waitFor();
      assert.equal((await page.locator("main, body").first().innerText()).split("订阅额度用完了").length - 1, 1, "said once");
      assert.equal(await page.locator("[data-switch]").innerText(), "换成 Codex 继续");
      await shot(page, "apply-quota-zh");
      s.script({});
      await page.locator("[data-resume-all]").click();
      await ready(page, ids[C]).waitFor({ timeout: 30_000 });
    } finally { await ctx.close(); }
  });

  await t.test("收藏 uses nothing; the saved list, 取消收藏 with its undo, and 全部定制", async () => {
    s.script({ writer: ["hold"] });
    const { ctx, page } = await open();
    try {
      await page.goto(`${base}/library`);
      for (const x of [D, E]) {
        await job(page, x).locator("[data-save]").click();
        await job(page, x).locator('[data-save][aria-pressed="true"]').waitFor();
      }
      await reach(ids[D], "saved"); await reach(ids[E], "saved");
      // pressed again it is out, pressed once more it is in
      await job(page, E).locator("[data-save]").click();
      await until(async () => (await at(ids[E])) === null, "out");
      await job(page, E).locator("[data-save]").click();
      await reach(ids[E], "saved");
      await page.goto(`${base}/saved`);
      const row = (x) => page.locator(`[data-saved-row="${ids[x]}"]`);
      await row(D).waitFor();
      assert.match(await page.locator("h1").innerText(), /收藏夹（3）/);
      await press(row(B), /^取消收藏/).click();
      await row(B).waitFor({ state: "detached" });
      await page.locator("[data-toast]").getByRole("button", { name: "撤销" }).click();
      await row(B).waitFor();
      await reach(ids[B], "saved");
      await press(row(B), /^取消收藏/).click();
      await until(async () => (await at(ids[B])) === null, "out for good");
      assert.equal(s.calls().length, 0, "keeping a job starts nothing");
      assert.equal(await page.locator("[data-past-goal]").count(), 0);
      await shot(page, "saved-zh");
      // how many and what it uses are said beside the button, not asked a second time; there is no daily goal to go past
      await page.reload();
      assert.equal(await page.locator("[data-past-goal]").count(), 0);
      assert.equal(await page.locator("[data-tailor-all]").innerText(), "全部定制（2 个）");
      await page.locator("[data-tailor-all]").click();
      await page.waitForURL(`${base}/apply`);
      await making(page, ids[D]).waitFor();
      await making(page, ids[E]).waitFor();
      assert.equal(await page.locator("[data-add-confirm]").count(), 0);
      await until(() => s.calls("writer").length === 2, "both are written");
      // undo of one from the saved list: back in it
      await press(making(page, ids[E]), /^撤销/).click();
      await page.locator("[data-toast]").getByText(`已撤销「${E}」，放回收藏夹了`).waitFor();
      await reach(ids[E], "saved");
      s.go();
      await ready(page, ids[D]).waitFor({ timeout: 30_000 });
      await page.goto(`${base}/saved`);
      await row(E).waitFor();
      assert.equal(await row(D).count(), 0, "a finished one is in the other list");
    } finally { await ctx.close(); }
  });

  await t.test("no daily goal: the third (and every later) press starts at once, nothing is asked", async () => {
    s.script({});
    const { ctx, page } = await open();
    try {
      await page.goto(`${base}/library`);
      await press(job(page, B), /^定制材料/).click();
      await reach(ids[B], "ready");
      assert.equal(await page.locator("[data-add-confirm]").count(), 0);
    } finally { await ctx.close(); }
  });

  await t.test("不合适 in the job library: the row stays where it was, Undo puts it back, 看不合适的 can put it back too", async () => {
    s.script({});
    const { ctx, page, errors } = await open();
    const order = () => page.locator("[data-job-row]").evaluateAll((x) => x.map((e) => e.dataset.jobRow));
    const X = NAMES[7], key = JOBS[7].job_key;
    try {
      await page.goto(`${base}/library`);
      const before = await order();
      assert.ok(before.includes(key), "the job is in the list");
      // the score block and the buttons (不合适 included) sit on the middle line of the card, not on its first line of
      // text (Zane 12-25); opening 详情 adds a panel under the row, so the score does not move
      const middles = () => job(page, X).evaluate((li) => {
        const mid = (e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; };
        const row = li.firstElementChild, skip = li.querySelector("[data-skip]");
        return { row: mid(row), score: mid(li.querySelector("[data-score]")), buttons: mid(skip.parentElement), skip: mid(skip), text: mid(li.querySelector("[data-details]")), scoreTop: li.querySelector("[data-score]").getBoundingClientRect().top - li.getBoundingClientRect().top };
      });
      const m = await middles();
      for (const k of ["score", "buttons", "skip", "text"]) assert.ok(Math.abs(m[k] - m.row) <= 1, `${k} on the card's middle line: ${m[k]} vs ${m.row}`);
      await shot(page, "library-card-middle-zh");
      await page.locator(`[data-details="${key}"]`).click();
      assert.ok(Math.abs((await middles()).scoreTop - m.scoreTop) < 1, "详情 open: the score stays where it was");
      // what the score is made of is said in words: no points to add up, nothing about the scale it is shown on (product owner, 2026-12-26)
      const how = await job(page, X).locator("[data-how-scored]").innerText();
      assert.match(how, /方向 (很符合|部分符合|不太符合|没有信息|你没限定)/);
      assert.doesNotMatch(how, /\d|合计|换算|刻度/, how);
      await shot(page, "library-how-scored-zh");
      await page.locator(`[data-details="${key}"]`).click();
      const skippedLink = () => page.locator("[data-skipped-link]").allInnerTexts();
      const linkBefore = await skippedLink();
      const tall = await job(page, X).evaluate((e) => e.getBoundingClientRect().height);
      const nextTop = () => page.evaluate((k) => { const r = document.querySelector(`[data-job-row="${k}"]`)?.nextElementSibling; return r ? r.getBoundingClientRect().top + window.scrollY : null; }, key);
      const under = await nextTop();
      await page.locator(`[data-skip="${key}"]`).click();
      await page.locator(`[data-undo="${key}"]`).waitFor();
      assert.deepEqual(await order(), before, "the row is in its place, as a bar");
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-undo")), key, "the keyboard is on Undo");
      assert.ok(await page.locator("[data-skipped-bar]").evaluate((e) => e.getBoundingClientRect().height) >= tall - 0.5, "the bar is as tall as the row was");
      if (under !== null) assert.ok(Math.abs((await nextTop()) - under) < 1, "the row under it does not move up");
      // the list head counts it at once, and counts it back on Undo
      await until(async () => (await skippedLink()).some((x) => /看不合适的（\d+）/.test(x) && Number(x.match(/（(\d+)）/)[1]) === Number((linkBefore[0] ?? "（0）").match(/（(\d+)）/)[1]) + 1), "看不合适的 +1", 5000);
      await page.locator("[data-skipped-bar]").getByRole("button", { name: "方向不对" }).click();
      await page.locator('[data-skipped-bar] [aria-pressed="true"]').waitFor();
      await page.waitForTimeout(500);
      await shot(page, "library-skipped-bar-zh");
      await page.locator(`[data-undo="${key}"]`).click();
      await page.locator(`[data-skip="${key}"]`).waitFor();
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-skip")), key, "and back on 不合适");
      assert.deepEqual(await order(), before);
      assert.deepEqual(await skippedLink(), linkBefore, "看不合适的 is back to what it was");
      // marked for good: gone the next time, and in 看不合适的, from where it goes back
      await page.locator(`[data-skip="${key}"]`).click();
      await page.locator(`[data-undo="${key}"]`).waitFor();
      await page.waitForTimeout(800);
      await page.goto(`${base}/library`);
      await page.locator("[data-job-row]").first().waitFor();
      assert.equal(await job(page, X).count(), 0, "not in the list");
      await page.getByRole("link", { name: /看不合适的/ }).click();
      await page.waitForURL(/view=skipped/);
      const row = page.locator("[data-skipped-row]").filter({ hasText: X });
      await row.waitFor();
      await row.getByRole("button", { name: /放回岗位库/ }).click();
      await row.waitFor({ state: "detached" });
      await page.goto(`${base}/library`);
      await job(page, X).waitFor();
      assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
  });

  await t.test("the job library by keyboard: keyword, company, place, 搜索; 收起 and Esc give the keyboard back; a narrow bar keeps its row's room", async () => {
    const active = (page) => page.evaluate(() => { const e = document.activeElement; return e ? (e.getAttribute("name") || e.getAttribute("role") || e.dataset.less || e.dataset.details || e.textContent?.trim() || e.tagName) : null; });
    {
      const { ctx, page, errors } = await open({ width: 1280 });
      try {
        await page.goto(`${base}/library`);
        await page.locator('input[name="q"]').focus();
        const seen = [];
        for (let i = 0; i < 3; i++) { await page.keyboard.press("Tab"); seen.push(await active(page)); }
        assert.deepEqual(seen, ["company", "combobox", "搜索"], "keyword → company → place → search");
        // 收起 at the bottom of the details: the keyboard goes back to the row's own button
        const key = await page.locator("[data-details]").first().getAttribute("data-details");
        await page.locator(`[data-details="${key}"]`).click();
        await page.locator(`[data-less="${key}"]`).focus();
        await page.keyboard.press("Enter");
        await page.locator(`[data-less="${key}"]`).waitFor({ state: "detached" });
        await until(async () => (await active(page)) === key, "the keyboard on the row's details button", 5000);
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); }
    }
    {
      const { ctx, page, errors } = await open({ width: 360 });
      try {
        await page.goto(`${base}/library`);
        const toggle = page.getByRole("button", { name: /^筛选/ });
        await toggle.click();
        await page.locator('input[name="company"]').focus();
        await page.keyboard.press("Escape");
        await until(() => page.evaluate(() => document.activeElement?.getAttribute("aria-expanded") === "false" && /筛选/.test(document.activeElement.textContent ?? "")), "Esc: the keyboard on 筛选", 5000);
        assert.equal(await page.locator('input[name="company"]').isVisible(), false, "the panel is folded away");
        // 不合适 in a narrow window: the bar takes the row's room, nothing under it moves up
        const row = page.locator("[data-job-row]:has([data-skip])").first();
        const key = await row.getAttribute("data-job-row");
        const tall = await row.evaluate((e) => e.getBoundingClientRect().height);
        const nextTop = () => page.evaluate((k) => { const r = document.querySelector(`[data-job-row="${k}"]`)?.nextElementSibling; return r ? r.getBoundingClientRect().top + window.scrollY : null; }, key);
        const under = await nextTop();
        await page.locator(`[data-skip="${key}"]`).click();
        await page.locator(`[data-undo="${key}"]`).waitFor();
        assert.ok(await page.locator(`[data-job-row="${key}"]`).evaluate((e) => e.getBoundingClientRect().height) >= tall - 0.5, "360: as tall as the row");
        if (under !== null) assert.ok((await nextTop()) >= under - 0.5, "360: the row under it does not move up");
        await fits(page, "360 with a bar");
        await page.locator(`[data-undo="${key}"]`).click();
        await page.locator(`[data-skip="${key}"]`).waitFor();
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); }
    }
  });

  await t.test("a pasted posting: 定制材料 from the add page", async () => {
    s.script({});
    const { ctx, page } = await open();
    try {
      await page.goto(`${base}/add`);
      await page.getByRole("button", { name: "没有链接，直接贴 JD" }).click();
      await page.getByRole("textbox", { name: "JD 全文" }).fill("Reporting Analyst at Willow Street Books\n" + "We need an analyst who writes SQL and keeps weekly reports. ".repeat(8));
      await page.getByRole("textbox", { name: "公司" }).fill("Willow Street Books");
      await page.getByRole("textbox", { name: "职位" }).fill("Reporting Analyst");
      await page.locator("[data-add-tailor]").click();
      await page.locator("[data-added]").getByText("Willow Street Books").waitFor();
      const id = await until(async () => (await cards()).find((c) => c.job_key === null || !Object.values(ids).includes(c.id))?.id, "its card");
      await reach(id, "ready");
      await page.goto(`${base}/apply`);
      const r = ready(page, id);
      await r.waitFor();
      assert.match(await r.innerText(), /没有链接/);
      assert.equal(await r.locator("[data-posting]").count(), 0);
      await r.locator("[data-auto]").click();
      await r.locator('[data-stop="cannot"]').getByText("这个岗位是贴文字加进来的，没有链接").waitFor();
    } finally { await ctx.close(); }
  });

  await t.test("without the extension: 打开链接 opens the posting; 自动申请 opens nothing and says how to add it", async () => {
    const { ctx, page, outside } = await open();
    try {
      await page.goto(`${base}/apply`);
      const r = ready(page, ids[A]);
      const tab = await opens(ctx, r.locator("[data-posting]"));
      await until(() => outside.length, "opened");
      assert.equal(outside[0], JOBS[0].url);
      await tab.close();
      outside.length = 0;
      await r.locator("[data-auto]").click();
      await r.locator('[data-stop="no_ext"]').waitFor();
      assert.match(await r.locator("[data-stop]").innerText(), /还没装浏览器插件，没法自动填。[\s\S]*chrome:\/\/extensions[\s\S]*开发者模式[\s\S]*extension 文件夹[\s\S]*装好了，刷新[\s\S]*打开链接，自己填/);
      await page.waitForTimeout(500);
      assert.equal(outside.length, 0, "no form that nobody fills");
      await shot(page, "apply-no-ext-zh");
      // one explanation at a time
      await ready(page, ids[C]).locator("[data-auto]").click();
      await ready(page, ids[C]).locator("[data-stop]").waitFor();
      assert.equal(await page.locator("[data-stop]").count(), 1);
      await page.setViewportSize({ width: 375, height: 800 });
      await fits(page, "no extension");
      assert.ok(await page.getByText("插件只能装在电脑的 Chrome 里。").isVisible());
      await shot(page, "apply-no-ext-zh-375");
    } finally { await ctx.close(); }
  });

  await t.test("with it: looking and 打开链接 hand nothing over; 自动申请 does, then the form opens", async () => {
    const { ctx, page, outside } = await open({ ext: "0.4.0" });
    // `next dev` compiles this address at its first use (0.6 to over 3 seconds), and the page gives an answer 3 seconds: past
    // that the user's first press is told "could not confirm". Known and reported; what is tested here is what comes after
    assert.equal((await ask(`${base}/api/cards/0/handoff`)).status, 404);
    try {
      for (const p of ["/apply", `/apply/${ids[A]}`]) {
        await page.goto(`${base}${p}`);
        const scope = p === "/apply" ? ready(page, ids[A]) : page;
        await page.waitForFunction(() => window.__sent.some((m) => m.type === "batch-get"));
        await page.waitForTimeout(500);
        const nothing = async (why) => assert.equal((await sent(page, "handoff")).length + (await sent(page, "batch-start")).length, 0, why);
        await nothing(`${p}: only looked at`);
        let tab = await opens(ctx, scope.locator("[data-posting]"));
        await until(() => outside.length, "the posting");
        assert.equal(outside.pop(), JOBS[0].url);
        await tab.close();
        await nothing(`${p}: its posting was opened`);
        let had = null;
        ctx.once("page", () => { had = sent(page, "handoff"); });
        tab = await opens(ctx, scope.locator("[data-auto]"));
        assert.equal((await had).length, 1, "handed over before the form opens");
        const pack = (await had)[0].payload;
        assert.deepEqual([pack.card_id, pack.questions.length > 0], [ids[A], true]);
        await until(() => outside.length, "the form");
        assert.equal(outside.pop(), pack.apply_url);
        await tab.close();
      }
      // an extension that never answers: said, and no form that nobody fills
      await page.evaluate(() => { window.__mute = true; });
      await page.locator("[data-auto]").click();
      await page.locator('[data-stop="failed"], [data-stop="unsure"]').waitFor();
      assert.equal(ctx.pages().length, 1);
      // a form that could not be read: not for the extension
      s.script({});
      const last = await post("/api/cards", { job_key: JOBS.at(-1).job_key, action: "tailor", force: true });
      assert.equal(last.status, 200, JSON.stringify(last));
      ids[LAST] = last.cardId;
      await reach(ids[LAST], "ready");
      await page.goto(`${base}/apply`);
      const r = ready(page, ids[LAST]);
      await r.locator('[data-by="other"]').waitFor();
      await r.locator("[data-auto]").click();
      await r.locator('[data-stop="cannot"]').getByText("插件填不了这家的表。").waitFor();
      assert.equal((await sent(page, "handoff")).length, 0);
    } finally { await ctx.close(); }
  });

  await t.test("answers that fell back to the user's own words: a tag on the row, yellow with the reason on the job's page", async () => {
    // the reviewer refuses "this role fits" and the form's written answer twice: the form's answer ends as a fact word for word.
    // This form was read, so no answer of our own was written: none to fall back, none marked among the common answers
    s.script({ writer: ["extra"], fixer: ["same"], lines: { answer: "I gladly take on this kind of work." }, refuse: ["This role fits", "gladly"] });
    const made = await post("/api/cards", { job_key: JOBS[8].job_key, action: "tailor", force: true }), id = made.cardId;
    assert.equal(made.status, 200, JSON.stringify(made));
    await reach(id, "ready");
    for (const [lang, tag, why, old] of [["zh", "有 1 条答案要先看一眼", "AI 两次都没写好，这里先用你的经历原话拼成，提交前请看一眼。", /AI 按你的事实答的|AI 写的，请核对/],
      ["en", "1 answer to look over first", "Your AI did not get this one right in two tries, so it is put together from your own words for now. Look it over before you submit.", /Answered by AI from your facts|Written by your AI/]]) {
      const { ctx, page, errors } = await open({ lang });
      try {
        await page.goto(`${base}/apply`);
        assert.equal(await ready(page, id).locator("[data-look]").innerText(), tag);
        assert.equal(await ready(page, ids[A]).locator("[data-look]").count(), 0, "only where there is something to look at");
        await shot(page, `apply-look-${lang}`);
        await ready(page, id).locator("[data-look]").click();
        await page.waitForURL(`${base}/apply/${id}#look-first`);
        assert.equal(await page.locator("h1 ~ p [data-look]").innerText(), tag);
        await lookedAt(page, /Describe a piece of analysis work you did\./, `${lang}, from the list`);
        // in the form's list; the answer the reviewer let pass is not marked
        const marked = page.locator('#answers [data-check="ai"]');
        assert.equal(await marked.count(), 1);
        for (const box of await marked.all()) {
          await box.getByText(why).waitFor();
          assert.equal(await box.getByText(why).count(), 1, "said once");
          assert.doesNotMatch(await box.innerText(), old);
          assert.ok((await box.locator("textarea").inputValue()).length > 10);
        }
        assert.match(await marked.first().innerText(), /Describe a piece of analysis work you did\./);
        assert.equal(await page.locator("[data-common] [data-check]").count(), 0);
        assert.equal(await page.locator("[data-common] textarea").count(), 0, "no why answer of our own (the only boxes of more than one line there) for a form that was read");
        await shot(page, `job-look-${lang}`);
        await page.setViewportSize({ width: 375, height: 800 });
        for (const p of ["/apply", `/apply/${id}`]) { await page.goto(`${base}${p}`); await page.locator("[data-look]").first().waitFor(); await fits(page, `${lang} ${p}`); await shot(page, `${p === "/apply" ? "apply" : "job"}-look-${lang}-375`); }
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); }
    }
  });

  await t.test("有 N 条答案要先看一眼 leads to the answer that counts when it is a common one, under the form, also when that list is folded away", async () => {
    // only the common answer falls back here: this form cannot be read, so the two answers of our own are written, and one falls back
    s.script({ refuse: ["This role fits"], fixer: ["same"] });
    const made = await post("/api/cards", { job_key: JOBS[7].job_key, action: "tailor", force: true }), id = made.cardId;
    assert.equal(made.status, 200, JSON.stringify(made));
    await reach(id, "ready");
    for (const width of [1200, 375]) {
      const { ctx, page, errors } = await open({ width });
      try {
        await page.goto(`${base}/apply`);
        assert.equal(await ready(page, id).locator("[data-look]").innerText(), "有 1 条答案要先看一眼");
        await ready(page, id).locator("[data-look]").click();
        await page.waitForURL(`${base}/apply/${id}#look-first`);
        await lookedAt(page, /为什么适合这个岗位/, `${width}, from the list`);
        // folded away by the user: the tag on the job's own page opens it again
        await page.locator("[data-common] > summary").click();
        await page.locator("#look-first").waitFor({ state: "hidden" });
        await page.locator("h1 ~ p [data-look]").click();
        await lookedAt(page, /为什么适合这个岗位/, `${width}, on the page`);
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); }
    }
  });

  await t.test("a wording that says more than the facts: once saved, the green sentence is gone, the line is named above and marked, and the PDF waits; put right, all of it is back", async () => {
    const id = ids[A];
    for (const lang of ["zh", "en"]) {
      const { ctx, page, errors } = await open({ lang });
      const passed = page.getByText(lang === "zh" ? "这份由你的 AI 按岗位定制，已按你的事实检查通过。" : "Tailored to this job by your AI, and checked against your facts."), pdf = page.locator(`h2 ~ a[href="/api/cards/${id}/pdf"]`);
      try {
        await page.goto(`${base}/apply/${id}`);
        await passed.waitFor();
        assert.equal(await pdf.count(), 1);
        const editor = page.locator("[data-resume-editor]"), save = press(editor, /保存并检查|Save and check/);
        await editor.locator("summary").click();
        const line = editor.locator("textarea").nth(1), old = await line.inputValue(), wrong = `${old.replace(/\.$/, "")}, 66 store managers.`;
        await line.fill(wrong);
        await page.evaluate(() => { window.__same = true; });
        await save.click();
        await page.locator("#issues").waitFor();
        assert.equal(await passed.count(), 0, "no green sentence beside it");
        assert.equal(await pdf.count(), 0);
        // which one: above, on its own line only, and under the button
        assert.match(await page.locator("#issues [data-said]").innerText(), /66 store managers/);
        assert.equal(await page.locator("#issues li").count(), 1, await page.locator("#issues").innerText());
        assert.equal(await editor.locator("[data-wrong]").count(), 1);
        assert.equal(await line.getAttribute("aria-invalid"), "true");
        assert.match(await editor.locator('[data-editor-says="saved"]').innerText(), lang === "zh" ? /已保存，但有 1 处对不上你的事实[\s\S]*66 store managers/ : /Saved, but 1 place does not match your facts[\s\S]*66 store managers/);
        assert.equal(await editor.getAttribute("open"), "");
        assert.equal(await line.inputValue(), wrong, "what was written is still there");
        await shot(page, `edit-bad-${lang}`);
        // the list says it too, before anything is pressed there, and leads to that line
        const list = await ctx.newPage();
        await list.goto(`${base}/apply`);
        const tagged = ready(list, id).locator("[data-wrong-tag]");
        assert.equal(await tagged.innerText(), lang === "zh" ? "简历有 1 处对不上" : "1 place in the resume does not match");
        assert.equal(await list.locator("[data-wrong-tag]").count(), 1, "on no other row");
        await shot(list, `row-wrong-${lang}`);
        await list.setViewportSize({ width: 375, height: 800 });
        await fits(list, `${lang}: the tag on the row`);
        await tagged.click();
        await list.waitForURL(`${base}/apply/${id}#wrong-first`);
        const there = list.locator("#wrong-first textarea");
        await until(async () => { const b = await there.boundingBox(); return b && b.y >= 0 && b.y < 800; }, "the line is on the screen");
        assert.equal(await there.inputValue(), wrong);
        await list.close();
        await page.setViewportSize({ width: 375, height: 800 });
        await fits(page, `${lang}: a line that does not match`);
        await page.setViewportSize({ width: 1200, height: 900 });
        await line.fill(old);
        await save.click();
        await passed.waitFor();
        await editor.getByText(lang === "zh" ? "已保存，检查通过。" : "Saved and checked.").waitFor();
        assert.equal(await page.locator("#issues, [data-wrong]").count(), 0);
        assert.equal(await pdf.count(), 1);
        assert.equal(await page.evaluate(() => window.__same), true, "without loading the page again");
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); }
    }
  });

  await t.test("a fact worded weaker: its line is red with the fact beside it; \"still right\" is one click, and the PDF is back without loading the page again", async () => {
    const id = ids[A];
    for (const lang of ["zh", "en"]) {
      const { ctx, page, errors } = await open({ lang }), name = lang === "zh" ? "这句还对" : "Still right";
      const put = async (f, statement) => assert.equal((await post("/api/facts", { id: f.id, kind: f.kind, org: f.content.org, role: f.content.role, start: f.content.start, end: f.content.end, statement })).status, 200);
      try {
        await page.goto(`${base}/apply/${id}`);
        const editor = page.locator("[data-resume-editor]"), old = await editor.locator("textarea").nth(1).inputValue();
        const fact = (await (await ask(`${base}/api/facts`)).json()).find((f) => f.content.statement === old), less = `Helped a colleague: ${old}`;
        assert.ok(fact, `test bug: no fact says ${old}`);
        await put(fact, less);
        await page.reload();
        const issues = page.locator("#issues"), pdf = page.locator(`h2 ~ a[href="/api/cards/${id}/pdf"]`);
        await issues.waitFor();
        assert.equal(await pdf.count(), 0);
        assert.equal(await issues.locator("li").count(), 1, await issues.innerText());
        assert.ok((await issues.locator("[data-fact-now]").innerText()).includes(less));
        assert.equal(await page.locator("[data-wrong-line]").count(), 1);
        assert.equal(await editor.getByRole("button", { name }).count(), 1, "and on its line in the editor");
        await shot(page, `still-right-${lang}`);
        await page.setViewportSize({ width: 375, height: 800 });
        await fits(page, `${lang}: a line to look at again`);
        await page.setViewportSize({ width: 1200, height: 900 });
        await page.evaluate(() => { window.__same = true; });
        await issues.getByRole("button", { name }).click();
        await pdf.waitFor();
        assert.equal(await page.locator("#issues, [data-wrong], [data-wrong-line]").count(), 0);
        assert.equal(await page.evaluate(() => window.__same), true);
        // it says so on the line, and can be taken back
        const noted = lang === "zh" ? "已记下：这句还对" : "Noted: still right", undo = lang === "zh" ? "撤销" : "Undo";
        const row = editor.locator("[data-just-kept]");
        await row.waitFor();
        assert.ok((await row.innerText()).includes(noted));
        await shot(page, `still-right-noted-${lang}`);
        await row.getByRole("button", { name: undo }).click();
        await issues.waitFor();
        assert.equal(await pdf.count(), 0);
        assert.equal(await page.locator("[data-just-kept]").count(), 0);

        // the line is being changed by hand: neither button can be pressed, and what was typed, on this line or another, is never lost
        const box = editor.locator("textarea").nth(1), other = editor.locator("textarea").nth(0), otherOld = await other.inputValue();
        const mine = `${old} (mine)`, theirs = `${otherOld} (typed)`, first2 = lang === "zh" ? "先点【保存并检查】" : "Press “Save and check” first";
        await other.fill(theirs);
        await box.fill(mine);
        for (const where of [issues, editor]) {
          const b = where.getByRole("button", { name });
          await until(() => b.isDisabled(), "it cannot be pressed");
          assert.ok((await where.innerText()).includes(first2), await where.innerText());
        }
        await shot(page, `still-right-unsaved-${lang}`);
        await box.fill(old);
        await until(() => issues.getByRole("button", { name }).isEnabled(), "back as it was: it can be pressed");
        await issues.getByRole("button", { name }).click();
        await pdf.waitFor();
        assert.equal(await other.inputValue(), theirs, "typed on another line and not saved: still there");
        // changed somewhere else in the meantime: refused, nothing of it kept, and the words stay
        await row.getByRole("button", { name: undo }).click();
        await issues.waitFor();
        assert.equal(await other.inputValue(), theirs);
        await put(fact, `${less} Twice.`);
        await issues.getByRole("button", { name }).click();
        await issues.getByRole("alert").waitFor();
        assert.equal(await other.inputValue(), theirs);
        assert.equal(await pdf.count(), 0);
        assert.equal(await page.evaluate(() => window.__same), true);
        await put(fact, less);
        assert.deepEqual(errors.filter((e) => !/409/.test(e)), []);
        await put(fact, old);
        // nothing is agreed to, and the fact says what it said: nothing to ask
        await page.reload();
        await pdf.waitFor();
        assert.equal(await issues.count(), 0);
      } finally { await ctx.close(); }
    }
  });

  await t.test("\"still right\" on an answer, and a line changed in another window: what was typed in any box stays", async () => {
    // a job whose form cannot be read: the one with the answers of our own
    const id = ids[LAST], { ctx, page, errors } = await open({ lang: "zh" });
    const put = async (f, statement) => assert.equal((await post("/api/facts", { id: f.id, kind: f.kind, org: f.content.org, role: f.content.role, start: f.content.start, end: f.content.end, statement })).status, 200);
    try {
      await page.goto(`${base}/apply/${id}`);
      const common = page.locator("[data-common]"), box = common.locator("textarea").first(), answer = await box.inputValue();
      const fact = (await (await ask(`${base}/api/facts`)).json()).find((f) => answer.includes(f.content.statement)), was = fact.content.statement;
      await put(fact, `Helped a colleague: ${was}`);
      await page.reload();
      const button = common.getByRole("button", { name: "这句还对：为什么想加入这家公司" }), lines = page.locator("[data-resume-editor] textarea"), issues = page.locator("#issues");
      await button.waitFor();
      const first = await lines.nth(0).inputValue(), typed = `${await lines.nth(2).inputValue()} (typed)`;
      // the answer's own box
      await awake(box);
      await box.fill(`${answer} (mine)`);
      await until(() => button.isDisabled(), "it speaks of the old words");
      await lines.nth(2).fill(typed);
      // the same line saved in another window: the mark shown here is of the old one, so it is refused, and nothing typed here goes
      const key = { group: "experience", g: 0, b: 0, heading: "Reporting work" };
      assert.equal((await post(`/api/cards/${id}/resume`, { edits: [{ ...key, text: `Helped a colleague: ${was}` }] })).status, 200);
      await issues.getByRole("button", { name: "这句还对" }).click();
      await until(async () => (await lines.nth(0).inputValue()).startsWith("Helped a colleague"), "the line as it was saved there");
      assert.deepEqual([await lines.nth(2).inputValue(), await box.inputValue()], [typed, `${answer} (mine)`]);
      await box.fill(answer);
      await button.click();
      await common.locator("[data-just-kept]").waitFor();
      assert.equal(await button.count(), 0);
      await box.fill(`${answer} (again)`);
      await common.getByRole("button", { name: "撤销" }).click();
      await button.waitFor();
      assert.deepEqual([await lines.nth(2).inputValue(), await box.inputValue()], [typed, `${answer} (again)`]);
      assert.deepEqual(errors.filter((e) => !/409/.test(e)), []);
      await put(fact, was);
      assert.equal((await post(`/api/cards/${id}/resume`, { edits: [{ ...key, text: first }] })).status, 200);
    } finally { await ctx.close(); }
  });

  await t.test("定制材料 and 收藏 while the server is slow: said at once, sent once, and sent even when the page is left", async () => {
    s.script({});
    const { ctx, page } = await open();
    const asked = [];
    let go = () => {};
    const slow = new Promise((ok) => { go = ok; });
    await ctx.addInitScript(() => { const f = window.fetch; window.__kept = []; window.fetch = (u, o) => { if (o?.method === "POST" && /\/api\/cards/.test(String(u))) window.__kept.push([String(u), !!o.keepalive]); return f(u, o); }; });   // only the card calls: every page also tells /api/mail/open it was opened
    await page.route(/\/api\/cards(\/\d+)?$/, async (r) => { if (r.request().method() !== "POST") return r.continue(); asked.push(r.request().postDataJSON().action); await slow; await r.abort(); });
    try {
      await page.goto(`${base}/jobs/${encodeURIComponent(JOBS[6].job_key)}`);
      assert.match(await page.locator("[data-cost]").innerText(), /^【定制材料】用你的 Claude Code 额度/);
      const button = page.locator("[data-tailor]"), star = page.locator("[data-save]");
      await button.click();
      assert.equal(await button.innerText(), "正在开始…");
      assert.equal(await button.isDisabled(), true);
      await button.click({ force: true });
      await star.click({ force: true });
      assert.deepEqual(asked, ["tailor"]);
      assert.deepEqual(await page.evaluate(() => window.__kept.map((x) => x[1])), [true]);
      go();
      await page.getByRole("alert").first().waitFor();
      await star.click();
      await until(() => asked.length === 2, "saved is asked for");
      assert.deepEqual([asked[1], (await page.evaluate(() => window.__kept.at(-1)))[1]], ["save", true]);
      await page.goto(`${base}/add`);
      assert.match(await page.locator("[data-cost]").innerText(), /^【定制材料】用你的 Claude Code 额度/);
    } finally { go(); await ctx.close(); }
  });

  await t.test("the user's own wording in Chinese: saved all the same, with a hint under that line only, in both languages", async () => {
    const id = ids[A];
    const { ctx, page, errors } = await open();
    try {
      await page.goto(`${base}/apply/${id}`);
      const editor = page.locator("[data-resume-editor]"), hints = editor.locator("[data-language-hint]");
      assert.equal(await editor.getAttribute("open"), null);
      assert.equal(await hints.count(), 0);
      await editor.locator("summary").click();
      const line = editor.locator("textarea").first(), old = await line.inputValue();
      const save = async (words) => {
        await awake(line);
        await line.fill(words);
        const [r] = await Promise.all([page.waitForResponse((x) => x.url().endsWith(`/api/cards/${id}/resume`)), press(editor, /保存并检查|Save and check/).click()]);
        assert.equal(r.status(), 200);   // not refused; the page loads again when nothing else is wrong, so its body is not read
      };
      await save(`${old} 每周一次`);
      await hints.first().waitFor();
      for (const [lang, says] of [["zh", "这一行有中文，简历和申请表一般要用英文"], ["en", "This line has Chinese in it. Resumes and application forms are usually in English."]]) {
        await ctx.addCookies([{ name: "lang", value: lang, url: base }]);
        await page.goto(`${base}/apply/${id}`);
        // kept, and seen without opening anything
        await hints.first().waitFor();
        assert.deepEqual(await hints.allInnerTexts(), [says]);
        assert.ok((await line.inputValue()).includes("每周一次"), "what the user wrote is kept");
        assert.equal(await line.getAttribute("aria-describedby"), await hints.first().getAttribute("id"));
        await shot(page, `own-words-${lang}`);
      }
      await save(old);
      await hints.first().waitFor({ state: "detached" });
      assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
  });

  await t.test("我已投 and 移除, each with its undo", async () => {
    s.script({});
    const { ctx, page } = await open();
    try {
      await page.goto(`${base}/apply`);
      const r = ready(page, ids[C]);
      for (const [button, stage] of [["[data-applied]", "applied"], ["[data-remove]", null]]) {
        await r.locator(button).click();
        // "I applied": the row stays where it is for the 5 seconds of the undo (said as applied, nothing to press); "remove": the row goes at once
        if (stage === "applied") await page.locator(`[data-ready-row="${ids[C]}"][data-ready-held]`).waitFor();
        else await r.waitFor({ state: "detached" });
        await until(async () => (await at(ids[C])) === stage, `${button}: ${stage}`);
        await page.locator("[data-toast]").getByRole("button", { name: "撤销" }).click();
        await r.waitFor();
        // back as a row that can be pressed, no longer held
        await page.locator(`[data-ready-row="${ids[C]}"][data-ready-held]`).waitFor({ state: "detached" });
        if (stage === "applied") assert.equal(await r.locator("[data-applied]").isEnabled(), true, "the button works again after the undo");
        await reach(ids[C], "ready");
      }
      assert.equal(s.calls().length, 0, "put back, not written again");
    } finally { await ctx.close(); }
  });

  await t.test("no page says 想投 or 要投的 any more, in either language; /resume leads to the profile", async () => {
    const key = encodeURIComponent(JOBS[5].job_key);
    for (const lang of ["zh", "en"]) {
      const { ctx, page, errors } = await open({ lang });
      try {
        for (const p of ["/library", "/library?view=skipped", "/settings", "/add", "/saved", "/apply", `/apply/${ids[A]}`, `/apply/${ids[E]}`, `/jobs/${key}`, "/track", "/profile", "/onboarding", "/privacy"]) {
          await page.goto(`${base}${p}`);
          const text = (await page.locator("body").innerText()) + (await page.locator("[aria-label], [title]").evaluateAll((x) => x.map((e) => `${e.getAttribute("aria-label")} ${e.title}`).join(" ")));
          assert.doesNotMatch(text, lang === "zh" ? /想投|(?<!要不)要投的/ : /\bto-apply\b|my list|I want (?:this|it)|\bWant\b/, `${lang} ${p}`);
        }
        await page.setViewportSize({ width: 375, height: 800 });
        for (const p of ["/library", "/settings", "/saved", "/apply", `/apply/${ids[A]}`]) { await page.goto(`${base}${p}`); await fits(page, `${lang} ${p}`); await shot(page, `${p.slice(1).replace("/", "-")}-${lang}-375`); }
        await page.setViewportSize({ width: 1200, height: 900 });
        await page.goto(`${base}/resume`);
        await page.waitForURL(`${base}/profile#resume`);
        await page.locator("#resume[open]").waitFor();
        assert.deepEqual(errors, [], lang);
      } finally { await ctx.close(); }
    }
  });

  await t.test("the profile: 去回答 opens the F-1 question, opened sections stay so, and only the resume is printed", async () => {
    assert.equal((await post("/api/profile", { visa_status: "f1_student", f1_work: null })).status, 200);
    assert.equal((await post("/api/resume")).status, 200);
    const { ctx, page, errors } = await open();
    const isOpen = (id) => page.locator(`details#${id}`).evaluate((d) => d.open);
    try {
      await page.goto(`${base}/profile`);
      const f1 = page.locator("[data-f1-work]"), section = page.locator("details[data-section]").filter({ has: page.locator("#f1-work") });
      await f1.waitFor();
      await section.locator("> summary").click();   // closed by the user: the link opens it again, each time it is pressed
      for (let i = 0; i < 2; i++) {
        await until(async () => !(await f1.isVisible()), "the section is closed");
        await page.locator('[data-f1-work-notice] a[href="#f1-work"]').click();
        await f1.waitFor({ state: "visible" });
        await until(() => page.evaluate(() => !!document.activeElement?.closest("#f1-work")), "the keyboard is on the question");
        if (!i) await section.locator("> summary").click();
      }
      // what the user opened is open the next time, what was closed is closed
      for (const id of ["header", "facts"]) if (await isOpen(id)) await page.locator(`details#${id} > summary`).click();
      await page.locator("details#header > summary").click();
      assert.deepEqual([await isOpen("header"), await isOpen("facts")], [true, false]);
      await page.reload();
      await page.locator("details#header[open]").waitFor();
      assert.equal(await isOpen("facts"), false);
      await page.locator("details#header > summary").click();
      await page.reload();
      await page.locator("details#header:not([open])").waitFor();
      // the settings page remembers its own: what is open there does not open anything here
      await page.goto(`${base}/settings`);
      if (!(await page.locator("details#language").evaluate((d) => d.open))) await page.locator("details#language > summary").click();
      await page.goto(`${base}/settings`);
      await page.locator("details#language[open]").waitFor();
      await page.goto(`${base}/profile`);
      // on paper: the resume, even while its section is closed, and nothing else of the page
      if (await isOpen("resume")) await page.locator("details#resume > summary").click();
      await page.emulateMedia({ media: "print" });
      // the page listens for printing once it has loaded its scripts, which can come after the page is drawn on a busy computer:
      // "about to print" is said again until it is heard (the page opens the resume once, so saying it twice changes nothing)
      await until(() => page.evaluate(() => { window.dispatchEvent(new Event("beforeprint")); return document.querySelector("details#resume")?.open; }), "the resume opens for printing");
      const paper = await page.locator("body").innerText();
      assert.match(paper, /EXPERIENCE|Experience/);
      for (const words of ["我的档案", "每天的目标", "求职条件", "去回答", "等待投递", "下载", "打印"]) assert.equal(paper.includes(words), false, words);
      assert.equal(await page.locator("header, summary, button").evaluateAll((x) => x.filter((e) => e.checkVisibility() && !e.closest("nextjs-portal")).length), 0, "no bar, title or button");
      await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
      assert.equal(await isOpen("resume"), false, "closed again afterwards");
      assert.deepEqual(errors, []);
    } finally { await ctx.close(); await post("/api/profile", { f1_work: "approved" }); }
  });

  await t.test("nothing left this computer but the reads of the invented jobs' forms", () => {
    const tried = fs.existsSync(NET_LOG) ? fs.readFileSync(NET_LOG, "utf8").split("\n").filter(Boolean) : [];
    assert.ok(tried.length > 0);
    // the two other lines are what `next dev` itself asks npm (its own newest version, security advisories); they never carry user data
    for (const x of tried) assert.match(x, /^(?:GET https:\/\/boards-api\.greenhouse\.io\/v1\/boards\/(?:co\d|unreadable)\/jobs\/\d+\?|GET https:\/\/registry\.npmjs\.org\/-\/package\/next\/dist-tags$|POST https:\/\/registry\.npmjs\.org\/-\/npm\/v1\/security\/advisories\/bulk$)/, x);
  });
});
