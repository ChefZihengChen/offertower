// The AI activity page, the "what changed" page and the export on a real server (its own port, data folder and build folder), then in a real
// browser without a window, in both languages, wide and phone-wide. The runs are written into the test's own database through the same guard the
// app uses; the user and the jobs are invented. The browser part needs Playwright (NODE_PATH=~/.cache/open-jobhunt/playwright/node_modules);
// without it that part is skipped, which is not a pass. OJ_SHOTS=<folder>: keep the pictures there.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AsyncLocalStorage } from "node:async_hooks";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { createGuard } from "../src/lib/guard/core.ts";

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { /* not installed */ }
const WEB = path.join(import.meta.dirname, "..");
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function freePort() {
  const from = Math.floor(Math.random() * 10);   // (two runs at once do not both begin at the same one)
  for (let k = 0, p = 3420 + from; k < 10; k++, p = 3420 + ((from + k) % 10)) if (await new Promise((res) => { const s = net.createServer(); s.once("error", () => res(false)); s.listen(p, "127.0.0.1", () => s.close(() => res(true))); })) return p;
  throw new Error("no free port in 3420-3429");
}

test("the AI activity page, what a run changed, and the export", { timeout: 600_000 }, async (t) => {
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-ai-log-ui-")), MAIL = fs.mkdtempSync(path.join(os.tmpdir(), "oj-ai-log-mail-"));
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  let server = null, cookie = "";
  const ask = async (p, init = {}) => { for (let i = 0; ; i++) { try { return await fetch(`${base}${p}`, { ...init, headers: { connection: "close", ...(init.headers ?? {}) } }); } catch (e) { if (i >= 4) throw e; await sleep(1000); } } };
  const start = async () => {
    server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
      cwd: WEB, stdio: "ignore", env: { ...process.env, OJ_DATA_DIR: DATA, OJ_MAIL_DIR: MAIL, OJ_AUTO_REFRESH: "0", OJ_DEV_TOOLS: "1", OJ_NEXT_DIST: ".next-test-ai-log", PORT: String(port) } });
    for (let i = 0; i < 150; i++) { if (await fetch(`${base}/privacy`, { headers: { connection: "close" } }).then((r) => r.ok, () => false)) break; await sleep(1000); }
    const nav = { connection: "close", "sec-fetch-dest": "document", "sec-fetch-mode": "navigate", "sec-fetch-site": "none", accept: "text/html" };
    cookie = await new Promise((ok, no) => http.get(`${base}/privacy`, { headers: nav }, (r) => { r.resume(); r.on("end", () => ok((r.headers["set-cookie"] ?? []).map((c) => c.split(";")[0]).join("; "))); }).on("error", no));
    assert.ok(cookie, "the page cookie");
  };
  const stop = () => new Promise((ok) => { if (!server || server.exitCode !== null) return ok(); server.once("exit", ok); server.kill("SIGTERM"); });
  t.after(async () => { await stop(); for (const d of [DATA, MAIL]) fs.rmSync(d, { recursive: true, force: true }); });
  const inDb = async (f) => {
    await stop();
    const pg = await PGlite.create(path.join(DATA, "pg"), { extensions: { pg_trgm } }), als = new AsyncLocalStorage();
    const db = { q: async (sql, p = []) => (await (als.getStore() ?? pg).query(sql, p)).rows, tx: (fn) => (als.getStore() ? fn() : pg.transaction((x) => als.run(x, fn))) };
    try { return await f(db); } finally { await pg.close(); await start(); }
  };
  const html = async (p, lang = "zh", code = 200) => { const r = await ask(p, { headers: { cookie: `${cookie}; lang=${lang}` } }); assert.equal(r.status, code, p); return (await r.text()).replaceAll("<!-- -->", ""); };
  const rowOf = (page, id) => { const k = page.indexOf(`data-log-row="${id}"`); assert.ok(k > 0, `row ${id}`); return page.slice(k, page.indexOf("data-log-row=", k + 20) > 0 ? page.indexOf("data-log-row=", k + 20) : undefined); };

  await start();
  assert.equal((await ask("/api/dev/tools", { method: "POST", headers: { origin: base, "content-type": "application/json" }, body: JSON.stringify({ action: "sample_profile" }) })).status, 200);
  // (the first-use notice would lie over the page in the browser)
  assert.equal((await ask("/api/profile", { method: "POST", headers: { origin: base, "content-type": "application/json" }, body: JSON.stringify({ notice_read: true }) })).status, 200);

  const S = await inDb(async (db) => {
    let clock = Date.now() - 3 * 3600_000;
    const G = createGuard({ db, dir: DATA, mailDirs: [], appendOnlyFlag: false, now: () => new Date(clock) });
    await G.ready();
    const [{ user_id: u }] = await db.q("select user_id from profiles limit 1");
    const job = async (company, title) => Number((await db.q("insert into cards (user_id, source, custom, decision) values ($1, 'paste', $2::jsonb, 'want') returning id", [u, JSON.stringify({ company, title })]))[0].id);
    const a = await job("Quillstone Software", "Product Analyst"), b = await job("Lumenfield 100%_Analytics", "Data Analyst");
    const resume = (text) => JSON.stringify({ education: [], experience: [{ org: "Maple Campus Store", title: "Data Assistant", location: null, start: "2025-01", end: null, bullets: [{ text, fact_ids: [1] }, { text: "Answered questions from the store team", fact_ids: [1] }] }], projects: [], skills: [] });
    const steps = async (id, list) => { for (const s of list) { clock += s.ms; assert.equal(await G.step(id, s), true); } };
    const m = "test-model-1";
    const good = await G.begin({ actor: "background_ai", action: "tailor", subject: `card:${a}`, tool: "claude", kind: "tailor", card: a, trigger: "button" });
    await steps(good.runId, [{ step: "prepare", ms: 12_000 }, { step: "write", ms: 58_000, tokens: 14_000, model: m }, { step: "review", ms: 31_000, tokens: 6_000, model: m, left: 2, status: "not_passed" }, { step: "fix", ms: 40_000, tokens: 5_000, model: m }, { step: "review", round: 2, ms: 20_000, tokens: 3_000, model: m }]);
    const watch = [{ table: "packs", where: "card_id = $1", params: [a] }];
    await G.commit(good.runId, good.epoch, () => db.q("insert into packs (card_id, user_id, mode, resume) values ($1, $2, 'agent', $3::jsonb)", [a, u, resume("Built weekly sales reports in SQL")]), { watch, user: u, card: a });
    await G.end(good.runId, { status: "ok", billing: "subscription" });
    clock += 60_000;
    const chat = await G.begin({ actor: "chat_ai", action: "task_submit", subject: `card:${a}`, tool: "oj", trigger: "chat", client: "codex" });
    await G.commit(chat.runId, chat.epoch, () => db.q("update packs set version = version + 1, resume = $2::jsonb where card_id = $1", [a, resume("Built weekly sales reports in SQL and Tableau")]), { watch, user: u, card: a });
    clock += 2000;
    await G.end(chat.runId, {});
    clock += 60_000;
    const quota = await G.begin({ actor: "background_ai", action: "tailor", subject: `card:${b}`, tool: "claude", kind: "tailor", card: b, trigger: "button" });
    await steps(quota.runId, [{ step: "prepare", ms: 9_000 }]);
    clock += 21_000; G.progress(quota.runId, "x", "write");
    await G.end(quota.runId, { status: "error", note: "quota", billing: "subscription" });
    clock += 60_000;
    const looks = [];
    for (let i = 0; i < 3; i++) { clock += 1000; const l = await G.begin({ actor: "chat_ai", action: "facts_get", subject: "facts", tool: "oj", trigger: "chat", client: "claude" }); await G.end(l.runId, {}); looks.push(l.runId); }
    // a run as an earlier version wrote it: no trigger, no steps
    clock += 60_000;
    const plain = await G.begin({ actor: "background_ai", action: "tailor", subject: `card:${b}`, tool: "claude", kind: "tailor", card: b });
    clock += 161_000;
    await G.end(plain.runId, { status: "ok", billing: "subscription" });
    const other = (await db.q("select seq::int from ai_log where run_id = $1 and event = 'step' order by seq limit 1", [good.runId]))[0].seq;
    return { a, b, good: good.runId, chat: chat.runId, quota: quota.runId, looks, plain: plain.runId, step: other };
  });

  await t.test("the lines: result, how long, the steps, what was changed, where it got stuck and what to do", async () => {
    const zh = await html("/ai-log");
    const good = rowOf(zh, S.good);
    for (const s of ['data-log-result="done"', "完成", "2 分 41 秒", "改了：简历和答案第 1 版", `/changes/${S.good}`, "test-model-1", "你点了【定制材料】", "读岗位", "写简历和答案", "对照经历检查", "2 处没过", "再检查一遍（第 2 遍）", S.good]) assert.ok(good.includes(s), s);
    assert.match(good, /data-log-rows="true">#\d+–#\d+</);
    const quota = rowOf(zh, S.quota);
    for (const s of ['data-log-result="failed"', "没做成", "卡在「写简历和答案」：Claude Code 的额度用完了。", "额度恢复后重新定制", `/apply/${S.b}`]) assert.ok(quota.includes(s), s);
    assert.ok(rowOf(zh, S.chat).includes("Codex（工具自己说的）") && rowOf(zh, S.chat).includes("改了：简历和答案第 1 → 2 版"));
    assert.match(zh, /data-log-fold="3"/);
    assert.ok(zh.includes("对话里的 AI 看了 3 次资料和岗位，什么都没改"));
    assert.match(zh, /data-log-sum[^>]*>这个范围：7 次运行 · 6 次完成 · 1 次没做成 · 有用量记录的 1 次共 2\.8 万 token</);
    assert.ok(!/【暂停】/.test(zh.slice(zh.indexOf("data-log-sum"))), "the record says stopped, never pause");
    const en = await html("/ai-log", "en");
    for (const s of ["2 min 41 s", "Write the resume and answers", "2 places did not pass", "See what changed", "Your Claude Code plan had run out."]) assert.ok(en.includes(s), s);
  });

  await t.test("search and filters: by company (its marks are plain letters), by number, by run id, by result and tool; nothing found says so", async () => {
    const has = (page, ...ids) => { for (const k of ["good", "chat", "quota", "plain"]) assert.equal(page.includes(`data-log-row="${S[k]}"`), ids.includes(k), k); };
    has(await html(`/ai-log?q=${encodeURIComponent("quillstone")}`), "good", "chat");
    has(await html(`/ai-log?q=${encodeURIComponent("analyst quillstone")}`), "good", "chat");
    has(await html(`/ai-log?q=${encodeURIComponent("100%_")}`), "quota", "plain");
    assert.ok((await html(`/ai-log?q=${encodeURIComponent("%")}`)).includes(`data-log-row="${S.quota}"`));
    has(await html(`/ai-log?q=${encodeURIComponent("%")}`), "quota", "plain");
    has(await html(`/ai-log?q=%23${S.step}`), "good");
    has(await html(`/ai-log?q=${S.step}&days=1`), "good");
    has(await html(`/ai-log?q=${S.quota}`), "quota");
    has(await html("/ai-log?result=failed"), "quota");
    has(await html("/ai-log?tool=codex"), "chat");
    has(await html("/ai-log?result=nonsense&tool=nonsense"), "good", "chat", "quota", "plain");
    assert.ok((await html(`/ai-log?q=${encodeURIComponent("Nowhere Inc")}`)).includes("没有找到。旧记录里没有的信息（比如模型）搜不出来。"));
    // what was typed comes back as text
    assert.ok(!(await html(`/ai-log?q=${encodeURIComponent('"><script>x</script>')}`)).includes("<script>x</script>"));
  });

  await t.test("what changed: before and after; an unknown run is not found", async () => {
    const zh = await html(`/changes/${S.chat}`);
    assert.match(zh, /data-pair="简历"/);
    assert.match(zh, /data-line="gone"[^>]*>(?:<span[^>]*>去掉<\/span>)• Built weekly sales reports in SQL</);
    assert.match(zh, /data-line="new"[^>]*>(?:<span[^>]*>新<\/span>)• Built weekly sales reports in SQL and Tableau</);
    assert.match(zh, /data-line="same"[^>]*>• Answered questions from the store team</);
    const first = await html(`/changes/${S.good}`, "en");
    assert.ok(first.includes("It wasn&#x27;t there") || first.includes("It wasn't there"));
    assert.ok(first.includes("data-later"), "a later version is there now, and the page says so");
    assert.ok((await html(`/changes/${S.quota}`)).includes("data-no-changes"));
    assert.ok(!/data-write/.test(await html("/changes/nosuchrun000", "zh", 404)));
  });

  await t.test("the export: this app's page only; codes, no names; it is a line of the log", async () => {
    const post = (headers, body = { format: "csv" }) => ask("/api/guard/export", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    assert.equal((await post({})).status, 403);
    assert.equal((await post({ origin: base, "sec-fetch-site": "same-origin" })).status, 403, "without the page's cookie");
    assert.equal((await post({ origin: base, "sec-fetch-site": "same-origin", cookie, "x-oj-token": "x" })).status, 403, "the user's AI");
    const mine = { origin: base, "sec-fetch-site": "same-origin", cookie };
    assert.equal((await post(mine, { format: "xml" })).status, 400);
    const r = await post(mine), csv = await r.text();
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-disposition"), /^attachment; filename="ai-log-\d{4}-\d\d-\d\d\.csv"$/);
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.ok(csv.includes(S.good) && csv.trim().split("\r\n").slice(1).every((l) => l.endsWith(",ok")));
    assert.doesNotMatch(csv, /Quillstone|Lumenfield|Maple|SQL|@/);
    assert.ok((await html("/ai-log")).includes("导出了 AI 记录"));
  });

  await t.test("in a browser without a window: both languages, wide and phone-wide", { skip: chromium ? false : "playwright is not installed" }, async () => {
    const shots = process.env.OJ_SHOTS;
    const browser = await chromium.launch({ headless: true, args: ["--use-mock-keychain", "--password-store=basic"] });
    try {
      for (const lang of ["zh", "en"]) for (const [size, width] of [["wide", 1280], ["narrow", 375]]) {
        const ctx = await browser.newContext({ viewport: { width, height: 900 }, acceptDownloads: true });
        await ctx.addCookies([{ name: "lang", value: lang, url: base }]);
        const page = await ctx.newPage(), errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        const shot = async (n) => { if (shots) await page.screenshot({ path: path.join(shots, `${n}-${lang}-${size}.png`), fullPage: true }); };
        const fits = async (n) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${n} ${lang} ${size}: no sideways scrolling`);
        await page.goto(`${base}/ai-log`, { waitUntil: "networkidle" });
        // the row's own details (each run's details also has "Export this run", a details of its own)
        await page.locator(`[data-log-row="${S.good}"] details:not([data-export]) > summary`).first().click();
        await page.locator(`[data-log-row="${S.good}"] [data-log-steps]`).waitFor({ state: "visible" });
        assert.equal(await page.locator(`[data-log-row="${S.good}"] [data-step]`).count(), 5);
        assert.equal(await page.locator(`[data-log-row="${S.looks[0]}"]`).isVisible(), false);
        await page.locator("[data-log-fold] > details > summary").click();
        assert.equal(await page.locator(`[data-log-row="${S.looks[0]}"]`).isVisible(), true);
        await fits("log"); await shot("log");
        await page.locator('input[name="q"]').fill("Quillstone");
        await page.locator('select[name="result"]').selectOption("done");
        await page.locator('[data-log-filters] button[type="submit"]').click();
        await page.waitForURL(/q=Quillstone/);
        assert.equal(await page.locator("[data-log-row]").count(), 2);
        assert.equal(await page.locator('input[name="q"]').inputValue(), "Quillstone");
        await page.locator(`[data-log-see="${S.chat}"]`).click();
        await page.locator("[data-pair]").first().waitFor();
        await fits("changes"); await shot("changes");
        if (size === "wide") {
          await page.goto(`${base}/ai-log`, { waitUntil: "networkidle" });
          // the page's own export (a period); each run's details has one of its own too
          await page.locator('[data-export="period"] summary').click();
          await shot("export");
          await page.locator('[data-export="period"] select[name="span"]').selectOption("3650");
          const [file] = await Promise.all([page.waitForEvent("download"), page.locator('[data-export="period"] [data-export-as="json"]').click()]);
          assert.match(file.suggestedFilename(), /^ai-log-.*\.json$/);
          const all = JSON.parse(fs.readFileSync(await file.path(), "utf8"));
          assert.equal(all.check.ok, true);
          assert.ok(!all.fields.includes("company"), "no company names unless ticked");
          assert.doesNotMatch(JSON.stringify(all), /Quillstone/);
        }
        assert.deepEqual(errors, []);
        await ctx.close();
      }
    } finally { await browser.close(); }
  });

  await t.test("a row that was changed: the red bar leads to it, also when it is a step inside a run", async () => {
    await inDb(async (db) => { await db.q("alter table ai_log disable trigger all"); await db.q("update ai_log set tokens = 1 where seq = $1", [S.step]); await db.q("alter table ai_log enable trigger all"); });
    const page = await html("/ai-log");
    assert.match(page, /data-verify="bad"/);
    assert.ok(page.includes(`/ai-log?q=%23${S.step}`), "the link names the row");
    const there = await html(`/ai-log?q=%23${S.step}`);
    assert.ok(rowOf(there, S.good).includes("从这里开始对不上"));
  });
});
