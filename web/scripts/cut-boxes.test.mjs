// The yellow boxes on "Ready to apply" say which job was stopped and when: the forms "stop all AI" cut off, and the materials
// that were paused with it.
//   1. the words (guard-text.ts stoppedWhen, stage-text.ts)
//   2. a server of its own with two tailorings held by a stand-in AI, then a real browser without a window
// No real AI is started. Everybody here is invented.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { stage, temp } from "./fixtures/ai-stage.mjs";
import { pageHeaders } from "./fixtures/page.mjs";

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { /* not installed */ }
const WEB = path.join(import.meta.dirname, "..");
const G = await import("../src/components/guard-text.ts");
const S = await import("../src/components/stage-text.ts");
const zh = (a) => a, en = (_, b) => b;
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (fn, what, ms = 90_000) => { for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; assert.ok(Date.now() < end, `waited too long: ${what}`); await sleep(100); } };

test("when it was stopped: today, an earlier day, another year, no time", () => {
  const now = new Date("2026-12-21T20:00:00Z"), zone = "UTC";
  const say = (t, lang, iso) => G.stoppedWhen(t, lang, iso, zone, now);
  assert.equal(say(zh, "zh", "2026-12-21T14:32:00Z"), "今天 14:32 停的");
  assert.equal(say(en, "en", "2026-12-21T14:32:00Z"), "stopped today at 2:32 PM");
  assert.equal(say(zh, "zh", "2026-12-20T21:05:00Z"), "12 月 20 日 21:05 停的");
  assert.equal(say(en, "en", "2026-12-20T21:05:00Z"), "stopped Dec 20, 9:05 PM");
  assert.equal(say(zh, "zh", "2025-12-21T09:00:00Z"), "2025 年 12 月 21 日 9:00 停的");
  assert.equal(say(en, "en", "2025-12-21T09:00:00Z"), "stopped Dec 21, 2025, 9:00 AM");
  for (const none of [null, "", "x"]) assert.deepEqual([say(zh, "zh", none), say(en, "en", none)], ["没记下什么时候停的", "stop time not recorded"]);
  // the day is this computer's, not UTC's
  assert.equal(G.stoppedWhen(zh, "zh", "2026-12-20T23:30:00Z", "Asia/Shanghai", now), "12 月 21 日 7:30 停的");
});

test("the sentences around the list, and a single job's pause", () => {
  assert.equal(S.batchCutLead(zh, 2), "停下所有 AI 时，有 2 份申请表填到一半被打断了：");
  assert.equal(S.batchCutLead(en, 1), "1 application form was cut off when all AI was stopped:");
  assert.match(S.batchCutText(zh, 2), /^已填的留在各自的标签页上，没有提交/);
  const why = S.whyNotMade(zh, "cut_all", { count: 2 });
  assert.equal(why.lead, "你停下了所有 AI，这 2 份跟着暂停了：");
  assert.match(why.rest, /^要接着写：.*不会自己接着写。$/);
  assert.equal(S.whyNotMade(en, "cut_all", { count: 1 }).lead, "This one was paused because you stopped all AI:");
  assert.equal(S.whyNotMade(zh, "quota").lead, undefined);
  assert.match(S.pausedFillText(zh, "Quillstone Software · Product Analyst", "row", "14:32"), /^已暂停「Quillstone Software · Product Analyst」的填表（14:32）。/);
  assert.match(S.fillStopped(zh, { level: "job", by: "web" }, { time: "14:32", job: "Larkmoor Labs · Data Analyst" }).text, /^「Larkmoor Labs · Data Analyst」的 AI 已暂停（14:32）。所以没有把资料交给插件/);
  assert.match(S.fillStopped(en, { level: "all", by: "web" }, { time: "2:32 PM" }).text, /^All AI is stopped \(2:32 PM\)\./);
});

const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });

test("on the page: both boxes name each job and when it was stopped", { timeout: 600_000, skip: !chromium ? "playwright is not installed" : process.platform === "win32" }, async (t) => {
  const s = stage(), DATA = temp("oj-cut-boxes-");
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], { cwd: WEB, detached: true, stdio: "ignore",
    env: { ...process.env, OJ_DATA_DIR: DATA, OJ_MAIL_DIR: path.join(DATA, "mail"), OJ_AUTO_REFRESH: "0", OJ_MAIL_AUTO: "0", OJ_DEV_TOOLS: "1", OJ_SAMPLE_TASKS: "1", OJ_NEXT_DIST: ".next-test-cut-boxes", PORT: String(port), OJ_AI_CLAUDE: s.at("claude"), OJ_AI_CODEX: s.at("codex") } });
  const gone = new Promise((ok) => server.once("exit", ok));
  t.after(async () => { try { process.kill(-server.pid, "SIGTERM"); } catch { /* gone */ } await Promise.race([gone, sleep(15_000)]); try { process.kill(-server.pid, "SIGKILL"); } catch { /* gone */ } });
  await until(() => fetch(`${base}/api/guard/state`, { headers: { connection: "close" } }).then((r) => r.ok, () => false), "the server", 150_000);
  const headers = await pageHeaders(base);
  const post = async (p, body) => { const r = await fetch(`${base}${p}`, { method: "POST", headers, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
  const state = async () => (await fetch(`${base}/api/guard/state`)).json();
  const html = await (await fetch(`${base}/library?q=a&place=any&sponsor=any&fn=any&level=all`)).text();
  const keys = [...new Set([...html.matchAll(/data-job-key="(sample:[^"]+)"/g)].map((m) => decodeURIComponent(m[1])))];
  await post("/api/dev/tools", { action: "sample_profile" });
  await post("/api/profile", { notice_read: true });
  s.script({ writer: ["hold"] });
  for (const job_key of keys.slice(0, 2)) await post("/api/cards", { job_key, action: "tailor", force: true });
  await until(() => s.calls("writer").length === 2, "both are being written");
  assert.equal((await post("/api/guard/stop", {})).status, 200);
  const paused = await until(async () => { const st = await state(); return st.tailorPaused.length === 2 ? st.tailorPaused : null; }, "both are paused");

  const browser = await chromium.launch({ headless: true, args: ["--use-mock-keychain", "--password-store=basic"] });
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } }), page = await ctx.newPage(), errors = [];
    await ctx.addCookies([{ name: "lang", value: "zh", url: base }]);
    page.on("pageerror", (e) => errors.push(e.message));

    // the materials box: the real state of the guard
    await page.goto(`${base}/apply`);
    const box = page.locator('[data-stopped="cut_all"]');
    await box.locator("[data-cut-job]").first().waitFor();
    assert.match(await box.innerText(), /你停下了所有 AI，这 2 份跟着暂停了：[\s\S]*要接着写：/);
    assert.equal(await box.locator("[data-cut-job]").count(), 2);
    for (const p of paused) {
      const row = box.locator(`[data-cut-job="${p.card}"]`);
      assert.ok((await row.innerText()).includes(`${p.company} · ${p.title}`), "the job by company and title");
      assert.match(await row.innerText(), /今天 \d{1,2}:\d{2} 停的/);
      assert.equal(await row.locator("a").getAttribute("href"), `/apply/${p.card}`);
    }

    // the forms box: the state is handed to the page with seven cut-off forms, one of a removed job, over two days
    const day = (d, h) => new Date(Date.now() - d * 86_400_000 - h * 60_000).toISOString();
    let cut = [1, 2, 3, 4, 5, 6].map((i) => ({ kind: "fill", card: 900 + i, at: day(i === 1 ? 0 : 1, i), company: "Quillstone Software", title: `Analyst ${i}` }));
    cut.push({ kind: "fill", card: 999, at: day(3, 0), company: null, title: null });
    await page.route("**/api/guard/state", async (route) => {
      const res = await route.fetch(), body = await res.json();
      body.interrupted = cut;
      await route.fulfill({ response: res, json: body });
    });
    await page.goto(`${base}/apply`);
    const forms = page.locator("[data-batch-cut]");
    await forms.waitFor();
    assert.match(await forms.innerText(), /有 7 份申请表填到一半被打断了：/);
    assert.equal(await forms.locator("[data-cut-job]:visible").count(), 5, "five at first");
    assert.match(await forms.locator('[data-cut-job="901"]').innerText(), /Quillstone Software · Analyst 1[\s\S]*今天/);
    assert.match(await forms.locator('[data-cut-job="902"]').innerText(), /月 \d+ 日 \d{1,2}:\d{2} 停的/);
    assert.match(await forms.locator("[data-cut-job]").first().innerText(), /Analyst 1/, "the newest first");
    assert.equal(await forms.locator('[data-cut-job="901"] a').getAttribute("aria-label"), "看材料：Quillstone Software · Analyst 1");
    await forms.locator("[data-cut-more]").click();
    assert.equal(await forms.locator("[data-cut-job]:visible").count(), 7);
    assert.match(await forms.locator('[data-cut-job="999"]').innerText(), /岗位 #999（已删除）/);
    assert.equal(await forms.locator('[data-cut-job="999"] a').count(), 0, "no dead link");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "nothing pushes the narrow page wide");
    // "Got it" closes each line on the app (the stand-in list drops the ones it is told to close), and the box goes once the list is empty.
    // (The list was once emptied before the click: the page asks for the state every 3 s, so the box could vanish before it was clicked.)
    const closed = [];
    await page.route("**/api/guard/interrupted", async (route) => {
      const b = JSON.parse(route.request().postData() ?? "{}");
      closed.push(b.card);
      cut = cut.filter((c) => !(c.kind === b.kind && c.card === b.card));
      await route.fulfill({ response: await route.fetch() });
    });
    await forms.locator("[data-cut-got-it]").click();
    await forms.waitFor({ state: "detached" });
    assert.deepEqual(closed.sort(), [901, 902, 903, 904, 905, 906, 999], "every line is closed on the app");
    assert.equal(await page.evaluate(() => /^(H1|H2)$/.test(document.activeElement?.tagName ?? "")), true, "the focus stays on a heading");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
