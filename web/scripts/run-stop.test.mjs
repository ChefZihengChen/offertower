// "End this run" (a task of a kind the list does not know): that one run ends and nothing else does.
//   1. the list's own rows (components/AiRunning.tsx source) never send an empty scope
//   2. the guard (core.ts) on an embedded database
//   3. a server of its own with two tailorings held by a stand-in AI: the address, then a real browser without a window
// No real AI is started. Everybody here is invented.
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { createGuard } from "../src/lib/guard/core.ts";
import { stage, temp } from "./fixtures/ai-stage.mjs";
import { pageHeaders } from "./fixtures/page.mjs";

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { /* not installed */ }
const WEB = path.join(import.meta.dirname, "..");
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (fn, what, ms = 90_000) => { for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; assert.ok(Date.now() < end, `waited too long: ${what}`); await sleep(100); } };

test("the page has no way to send an empty scope by mistake", () => {
  const src = (p) => fs.readFileSync(path.join(WEB, "src/components", p), "utf8");
  assert.match(src("guard-client.ts"), /export const stopAllAi = \(ms = 3000\) => send\("\/api\/guard\/stop", \{\}, ms\);/);
  assert.match(src("guard-client.ts"), /scope\.kind \|\| scope\.card \? send\(/, "a pause with nothing to pause sends nothing");
  assert.match(src("AiStop.tsx"), /stopAllAi\(3000\)/);
  assert.doesNotMatch(src("AiRunning.tsx"), /stopAllAi|某个岗位的所有 AI/);
});

test("the guard: one run ends, the others go on; no stop is left; its write is refused; one end row", async () => {
  const pg = await PGlite.create({ extensions: { pg_trgm } });
  const SQL = path.join(WEB, "..", "db");
  for (const f of ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => path.join("parts", n))]) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
  const als = new AsyncLocalStorage();
  const db = { q: async (sql, p = []) => (await (als.getStore() ?? pg).query(sql, p)).rows, tx: (fn) => (als.getStore() ? fn() : pg.transaction((t) => als.run(t, fn))) };
  const g = createGuard({ db, dir: temp("oj-run-stop-core-"), mailDirs: [], appendOnlyFlag: false });
  const a = await g.begin({ actor: "background_ai", action: "tailor", subject: "card:1" }), b = await g.begin({ actor: "background_ai", action: "tailor", subject: "card:2" });
  const one = spawn("/bin/sleep", ["60"], { detached: true }), two = spawn("/bin/sleep", ["60"], { detached: true });
  g.child(a.runId, one); g.child(b.runId, two);
  try {
    assert.equal(await g.stopRun("nosuchrun"), false);
    assert.equal(g.openRuns(), 2, "a number that is nobody's stops nothing");
    // a write under way when the run is ended is rolled back
    // (the run is ended from outside the write, as a request of the page is)
    let inside, release;
    const writing = new Promise((ok) => (inside = ok)), pressed = new Promise((ok) => (release = ok));
    const late = g.commit(a.runId, a.epoch, async () => { inside(); await pressed; await db.q("update ai_settings set api_daily_cap = 33"); });
    await writing;
    const ending = g.stopRun(a.runId);
    release();
    assert.equal(await ending, true);
    assert.deepEqual(await late, { ok: false, code: "stopped" });
    assert.equal((await db.q("select api_daily_cap as n from ai_settings"))[0].n, 10);
    await until(() => !alive(one.pid), "its program is gone", 5000);
    assert.ok(alive(two.pid), "the other run's program lives");
    assert.equal(g.runEnded(a.runId), true);
    const st = g.stopState();
    assert.deepEqual([st.stopped, (st.items ?? []).filter((i) => i.stopped)], [false, []], "no stop, whole or single, is left behind");
    assert.equal((await g.commit(a.runId, a.epoch, async () => 1)).code, "stopped");
    assert.equal(await g.step(a.runId, { step: "write" }), false);
    assert.equal(await g.end(a.runId, { status: "ok" }), true);
    assert.deepEqual(await db.q("select event, status, note from ai_log where run_id = $1 and event <> 'begin'", [a.runId]), [{ event: "end", status: "stopped", note: "ended_run" }]);
    assert.equal((await g.commit(b.runId, b.epoch, async () => 1)).ok, true, "the other run can still write");
    assert.equal(await g.stopRun(a.runId), false, "a run that has ended");
    assert.equal((await db.q("select count(*)::int as n from ai_log where event = 'stop'"))[0].n, 0);
    assert.equal((await g.verify()).ok, true);
  } finally {
    for (const p of [one, two]) { try { process.kill(-p.pid, "SIGKILL"); } catch { /* gone */ } }
    await pg.close();
  }
});

const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });

test("on the server: the address refuses a bad request, and the list's button ends that task alone", { timeout: 600_000, skip: process.platform === "win32" }, async (t) => {
  const s = stage(), DATA = temp("oj-run-stop-");
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], { cwd: WEB, detached: true, stdio: "ignore",
    env: { ...process.env, OJ_DATA_DIR: DATA, OJ_MAIL_DIR: path.join(DATA, "mail"), OJ_AUTO_REFRESH: "0", OJ_MAIL_AUTO: "0", OJ_DEV_TOOLS: "1", OJ_SAMPLE_TASKS: "1", OJ_NEXT_DIST: ".next-test-run-stop", PORT: String(port), OJ_AI_CLAUDE: s.at("claude"), OJ_AI_CODEX: s.at("codex") } });
  const gone = new Promise((ok) => server.once("exit", ok));
  t.after(async () => { try { process.kill(-server.pid, "SIGTERM"); } catch { /* gone */ } await Promise.race([gone, sleep(15_000)]); try { process.kill(-server.pid, "SIGKILL"); } catch { /* gone */ } });
  await until(() => fetch(`${base}/api/guard/state`, { headers: { connection: "close" } }).then((r) => r.ok, () => false), "the server", 150_000);
  const headers = await pageHeaders(base);
  const post = async (p, body) => { const r = await fetch(`${base}${p}`, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
  const state = async () => (await fetch(`${base}/api/guard/state`)).json();
  const html = await (await fetch(`${base}/library?q=a&place=any&sponsor=any&fn=any&level=all`)).text();
  const keys = [...new Set([...html.matchAll(/data-job-key="(sample:[^"]+)"/g)].map((m) => decodeURIComponent(m[1])))];
  await post("/api/dev/tools", { action: "sample_profile" });
  await post("/api/profile", { notice_read: true });
  s.script({ writer: ["hold"] });
  const a = (await post("/api/cards", { job_key: keys[0], action: "tailor", force: true })).cardId, b = (await post("/api/cards", { job_key: keys[1], action: "tailor", force: true })).cardId;
  await until(() => s.calls("writer").length === 2, "both are being written");
  const runs = (await state()).running, runA = runs.find((r) => r.card === a), runB = runs.find((r) => r.card === b);
  assert.ok(runA && runB && runA.startedAt);

  for (const bad of [{ run: "" }, { run: null }, { run: 5 }, { run: "a b" }, { run: runA.runId, kind: "tailor" }, { run: runA.runId, card: a }, { run: runA.runId, kind: null }]) assert.equal((await post("/api/guard/stop", bad)).status, 400, JSON.stringify(bad));
  assert.deepEqual(await post("/api/guard/stop", { run: "nosuchrun123" }), { status: 200, ok: true, ended: false });
  const before = await state();
  assert.deepEqual([before.stopped, before.stoppedItems, before.running.length], [false, [], 2], "none of those stopped anything");

  await t.test("in a browser without a window", { skip: chromium ? false : "playwright is not installed" }, async () => {
    const browser = await chromium.launch({ headless: true, args: ["--use-mock-keychain", "--password-store=basic"] });
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } }), page = await ctx.newPage(), errors = [], sent = [];
      await ctx.addCookies([{ name: "lang", value: "zh", url: base }]);
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("request", (r) => { if (r.method() === "POST" && r.url().endsWith("/api/guard/stop")) sent.push(r.postData()); });
      // the server lists no run of an unknown kind today: job A's row is handed to the page as one
      await page.route("**/api/guard/state", async (route) => {
        const res = await route.fetch(), body = await res.json();
        body.running = body.running.map((r) => (r.runId === runA.runId ? { ...r, kind: null, who: "system" } : r));
        await route.fulfill({ response: res, json: body });
      });
      await page.goto(`${base}/privacy`, { waitUntil: "networkidle" });
      await page.locator("[data-ai-count]").click();
      const panel = page.locator("[data-ai-running]");
      await panel.locator('[data-ai-group="other"]').waitFor();
      assert.match(await panel.innerText(), /其他 AI 任务/);
      assert.doesNotMatch(await panel.innerText(), /某个岗位的所有 AI/);
      assert.equal(await panel.locator('[data-ai-group="other"] button', { hasText: "暂停" }).count(), 0);
      await panel.locator("[data-end-run]").click();
      await panel.getByText("已结束这一次，别的 AI 照常。").waitFor();
      assert.deepEqual(sent.map((x) => JSON.parse(x)), [{ run: runA.runId }]);
      assert.equal(await page.locator("[data-stopped-bar]").count(), 0, "no red bar");
      assert.equal(await page.evaluate(() => document.activeElement?.id), "oj-ai-running-title");
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });
  if (!chromium) await post("/api/guard/stop", { run: runA.runId });

  const after = await until(async () => { const st = await state(); return st.running.length === 1 && st.tailorPaused.length === 1 ? st : null; }, "one is left");
  assert.deepEqual([after.stopped, after.stoppedItems, after.running[0].runId, after.tailorPaused[0].card], [false, [], runB.runId, a]);
  assert.equal(s.calls("writer").filter((c) => alive(c.pid)).length, 1);

  // the paused job's own "撤销" in the list: that job's tailoring is taken back, the other one goes on being written
  await t.test("撤销 on a paused job takes back that job alone", { skip: chromium ? false : "playwright is not installed" }, async () => {
    const browser = await chromium.launch({ headless: true, args: ["--use-mock-keychain", "--password-store=basic"] });
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } }), page = await ctx.newPage(), errors = [];
      await ctx.addCookies([{ name: "lang", value: "zh", url: base }]);
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(`${base}/privacy`, { waitUntil: "networkidle" });
      await page.locator("[data-ai-count]").click();
      const panel = page.locator("[data-ai-running]");
      await panel.locator(`[data-undo-tailor="${a}"]`).waitFor();
      assert.equal(await panel.locator(`[data-undo-tailor="${b}"]`).count(), 1, "the running one has it too");
      await panel.locator(`[data-undo-tailor="${a}"]`).click();
      await panel.getByText(/已撤销「.+」，不再定制。别的 AI 照常。/).waitFor();
      assert.equal(await panel.locator(`[data-undo-tailor="${a}"]`).count(), 0, "its line is gone");
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
    const st = await state();
    assert.deepEqual([st.stopped, st.stoppedItems, st.tailorPaused, st.running.map((r) => r.runId)], [false, [], [], [runB.runId]], "nothing else was stopped or paused");
    assert.notEqual((await (await fetch(`${base}/api/cards/${a}`)).json()).stage, "tailoring");
  });
  s.go();
  await until(async () => (await (await fetch(`${base}/api/cards/${b}`)).json()).stage === "ready", "the other one finishes and is kept");
  const log = (await (await fetch(`${base}/api/guard/log?days=3650`)).json()).items.filter((i) => i.action === "tailor");
  assert.deepEqual(log.map((i) => [i.jobId, i.result, i.why ?? null]).sort((x, y) => x[0] - y[0]), [[a, "stopped", "ended_run"], [b, "ok", null]].sort((x, y) => x[0] - y[0]));
});
