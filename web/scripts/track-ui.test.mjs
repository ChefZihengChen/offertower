// The "Applications" page (/track) as the user reads it: what each reminder and record line says, the filters, the dates in
// the user's time zone (app/track/track-text.ts); then the pages themselves on a real server of their own (own port, data
// folder and build folder), in Chinese and English. Everyone and everything here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import * as X from "../src/app/track/track-text.ts";

const zh = (z) => z;
const en = (_z, e) => e;
const item = (o = {}) => ({ stage: "applied", due_on: null, reminder: null, company: "Quillstone Software", title: "Product Analyst", ...o });

test("each reminder says what to do, in both languages", () => {
  const today = "2026-12-20";
  assert.equal(X.reminderText(zh, item({ reminder: { kind: "quiet", days: 16 } }), today), "投了 16 天，没有消息");
  assert.equal(X.reminderText(en, item({ reminder: { kind: "quiet", days: 16 } }), today), "Applied 16 days ago, no news");
  assert.equal(X.reminderText(zh, item({ stage: "assessment", due_on: "2026-12-22", reminder: { kind: "due_soon", days: 2 } }), today), "测评 12/22 截止，还有 2 天");
  assert.equal(X.reminderText(zh, item({ stage: "assessment", due_on: today, reminder: { kind: "due_soon", days: 0 } }), today), "测评今天截止");
  assert.equal(X.reminderText(zh, item({ stage: "assessment", due_on: "2026-12-12", reminder: { kind: "due_past", days: 8 } }), today), "测评截止日 12/12 已过：做完了吗？");
  assert.equal(X.reminderText(zh, item({ stage: "interview", due_on: "2026-12-21", reminder: { kind: "due_soon", days: 1 } }), today), "面试在明天（12/21）");
  assert.equal(X.reminderText(en, item({ stage: "interview", due_on: today, reminder: { kind: "due_soon", days: 0 } }), today), "Interview today");
  assert.equal(X.reminderText(zh, item({ stage: "interview", due_on: "2026-12-12", reminder: { kind: "due_past", days: 8 } }), today), "面试（12/12）过了，有结果吗？");
  assert.equal(X.reminderText(en, item({ stage: "offer", due_on: "2026-12-23", reminder: { kind: "due_soon", days: 3 } }), today), "Offer reply due 12/23, 3 days left");
  assert.equal(X.reminderText(zh, item(), today), "", "no reminder, no words");
  assert.equal(X.shortDate("2025-11-02", today), "2025/11/02", "another year keeps its year");
});

test("the filters: open by default leaves out rejected and dropped; the search looks in company and title", () => {
  const items = [item({ stage: "applied" }), item({ stage: "rejected", company: "Red Maple Retail Group", title: "Store Operations Analyst" }),
    item({ stage: "interview", reminder: { kind: "due_soon", days: 1 }, company: "Lumenfield Analytics", title: "Data Analyst" }), item({ stage: "dropped" })];
  assert.equal(X.visible(items, "active", "").length, 2);
  assert.equal(X.visible(items, "all", "").length, 4);
  assert.equal(X.visible(items, "remind", "").length, 1);
  assert.equal(X.visible(items, "rejected", "").length, 1);
  assert.equal(X.visible(items, "all", "  red maple ").length, 1);
  assert.equal(X.visible(items, "all", "analyst").length, 4);
  assert.equal(X.FILTERS[1], "active");
  assert.equal(X.emptyText(zh, "interview", ""), "没有状态是「面试」的岗位。");
  assert.equal(X.emptyText(en, "all", "zzz"), 'No jobs match "zzz".');
});

test("the record says who made each change; an email change shows its date, subject and one sentence (DEC-007)", () => {
  const h = [
    { id: 1, from_stage: null, to_stage: "applied", source: "daily_ask", status: "confirmed", summary: null, email_subject: null, email_date: null, created_at: "2026-12-14 15:00:00+00", undone: false },
    { id: 2, from_stage: "applied", to_stage: "assessment", source: "user", status: "confirmed", summary: null, email_subject: null, email_date: null, created_at: "2026-12-15 02:00:00+00", undone: true },
    { id: 3, from_stage: "applied", to_stage: "interview", source: "ai_email", status: "confirmed", summary: "They invite you to a phone interview.", email_subject: "Interview invitation", email_date: "2026-12-16", created_at: "2026-12-16 20:00:00+00", undone: false },
    { id: 4, from_stage: "interview", to_stage: "offer", source: "ai_email", status: "proposed", summary: "x", email_subject: null, email_date: null, created_at: "2026-12-17 20:00:00+00", undone: false },
  ];
  // applied (by the daily question) the day the apply page was opened, in the user's time zone
  const lines = X.recordLines(zh, h, { applied_at: "2026-12-13 03:30:00+00" }, "America/Chicago", "2026-12-20");
  assert.deepEqual(lines.map((l) => l.text), ["12/12 投了（你在「这几个投了吗」里答的）", "12/14 改成测评（你改的）", "12/16 改成面试（你的 AI 读邮件建议，你确认的）"]);
  assert.equal(lines[1].undone, true);
  // "Undo" on the record sits on the newest change still standing (what POST undo takes back), never on the applied line
  assert.deepEqual(lines.map((l) => l.undo), [false, false, true]);
  // a change the user told their AI in the chat is recorded at once, and is the one to undo when it is the newest
  const chat = X.recordLines(zh, [...h.slice(0, 3), { ...h[1], id: 5, from_stage: "interview", to_stage: "offer", source: "ai_chat", undone: false, created_at: "2026-12-18 20:00:00+00" }],
    { applied_at: "2026-12-13 03:30:00+00" }, "America/Chicago", "2026-12-20");
  assert.equal(chat.at(-1).text, "12/18 改成 offer（你在对话里告诉 AI 的）", "a space before a Latin stage name");
  assert.deepEqual(chat.map((l) => l.undo), [false, false, false, true]);
  assert.equal(lines[2].evidence, "依据：12/16 的邮件「Interview invitation」 · “They invite you to a phone interview.”");
  assert.equal(X.evidenceText(en, { email_date: "2026-12-16", email_subject: null, summary: null }, "2026-12-20"), "From an email of 12/16");
  // old data with no record still shows the day it was applied
  assert.deepEqual(X.recordLines(en, [], { applied_at: "2026-12-01 12:00:00+00" }, "UTC", "2026-12-20").map((l) => l.text), ["12/01 applied"]);
  assert.equal(X.dayOf("2026-12-13 03:30:00.123456+00", "Asia/Shanghai"), "2026-12-13");
  assert.equal(X.dayOf("not a time", "UTC"), "not a time");
});

test("a stage name after Chinese words gets a space only when it is a Latin word", () => {
  assert.equal(`改成${X.stageAfter(zh, "offer")}`, "改成 offer");
  assert.equal(`改成${X.stageAfter(zh, "interview")}`, "改成面试");
  assert.equal(X.stageAfter(en, "offer"), "Offer");
  // no Chinese line glues a stage name straight onto Chinese words
  const src = ["Proposals.tsx", "TrackList.tsx"].map((f) => fs.readFileSync(path.join(import.meta.dirname, "../src/app/track", f), "utf8")).join("\n");
  assert.doesNotMatch(src, /t\(`[^`]*[\u4e00-\u9fff]\$\{(to|stageName\([^)]*\))\}/);
});

test("the dropdown and the date box name the job for a screen reader", () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, "../src/app/track/TrackList.tsx"), "utf8");
  assert.match(src, /data-stage-select aria-label=\{t\(`状态：\$\{jobName\(t, i\)\}`/);
  assert.match(src, /label=\{`\$\{dateLabel\(t, i\.stage\)\}\$\{t\("：", ": "\)\}\$\{jobName\(t, i\)\}`\}/);
  assert.match(src, /type="date"[^>]*aria-label=\{label\}/);
  // the date box is not remade on every save (that drops the keyboard focus while typing)
  assert.match(src, /key=\{`due:\$\{i\.stage\}`\}/);
});

test("the page words never ask for a key and never name the code", () => {
  const files = ["../src/app/track/track-text.ts", "../src/app/track/TrackList.tsx", "../src/app/track/Proposals.tsx", "../src/app/track/EmailHelp.tsx",
    "../src/app/track/page.tsx", "../src/components/DailyAsk.tsx"].map((f) => fs.readFileSync(path.join(import.meta.dirname, f), "utf8"));
  // the words the user reads are the t("…", "…") pairs
  const words = files.flatMap((s) => [...s.matchAll(/t\(\s*(["`])([\s\S]*?)\1,\s*(["`])([\s\S]*?)\3\s*\)/g)].flatMap((m) => [m[2], m[4]]));
  assert.ok(words.length > 60, `found ${words.length}`);
  for (const w of words) assert.doesNotMatch(w, /API|token|OAuth|JSON|oj\.mjs|database|数据库|密钥/i, w);
  const help = files[3];
  assert.match(help, /看看邮件里投递有什么进展/);
  assert.match(help, /不存任何邮箱授权/);
  assert.match(help, /订阅额度/);
  assert.match(help, /邮件内容会经过它/);
});

// ------------------------------------------------------------------------------------------------ the pages on a server

const WEB = path.join(import.meta.dirname, "..");
const OJ = path.join(WEB, "..", "oj.mjs");
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

test("the pages show the applied jobs, the stage, the way to /track, in both languages", { timeout: 300_000 }, async (t) => {
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-track-ui-"));
  fs.mkdirSync(path.join(WEB, "..", ".oj"), { recursive: true });
  const WORK = fs.mkdtempSync(path.join(WEB, "..", ".oj", "test-track-ui-"));
  t.after(() => { for (const d of [DATA, WORK]) fs.rmSync(d, { recursive: true, force: true }); });
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let server = null;
  // (every request closes its connection. Most likely reason for the ECONNRESET seen under load: this test runs `oj.mjs` with spawnSync,
  // which blocks its own event loop; after about 6 seconds the server has closed the idle connection and the test still used it.
  // Not shown to come from restarting the server on the same port.)
  const start = async () => {
    server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
      cwd: WEB, env: { ...process.env, OJ_DATA_DIR: DATA, OJ_NEXT_DIST: ".next-test-track-ui", PORT: String(port) }, stdio: "ignore",
    });
    for (let i = 0; i < 150; i++) {
      if (await fetch(`${base}/privacy`, { headers: { connection: "close" } }).then((r) => r.ok, () => false)) break;
      await sleep(1000);
    }
  };
  const stop = () => new Promise((ok) => { if (!server || server.exitCode !== null) return ok(); server.once("exit", ok); server.kill("SIGTERM"); });
  t.after(() => server?.kill("SIGTERM"));
  await start();
  const oj = (...args) => {
    const r = spawnSync(process.execPath, [OJ, ...args, "--json"], { env: { ...process.env, OJ_DATA_DIR: DATA, OJ_URL: base }, encoding: "utf8", timeout: 160_000 });
    return JSON.parse(r.stdout);
  };
  const draft = (name, v) => { const f = path.join(WORK, name); fs.writeFileSync(f, JSON.stringify(v)); return f; };
  const post = (p, body) => fetch(`${base}${p}`, { method: "POST", headers: { origin: base, "content-type": "application/json", connection: "close" }, body: JSON.stringify(body) });
  const html = async (p, lang) => { const r = await fetch(`${base}${p}`, { headers: { cookie: `lang=${lang}`, connection: "close" } }); assert.equal(r.status, 200, p); return r.text(); };
  const JD = (c, tt) => `Company: ${c}\nTitle: ${tt}\n` + `Build weekly reports in SQL as a ${tt}. `.repeat(12);

  // nothing applied yet: the page says how jobs get here
  assert.match(await html("/track", "zh"), /还没有投过的岗位/);
  assert.match(await html("/track", "en"), /Nothing applied yet/);

  // "did you apply?" asks about a job whose apply page was opened before today: one wanted job, its click moved to
  // yesterday in this test's own database (server stopped meanwhile). The box is on all three pages.
  const asked = oj("jobs", "add", draft("c.json", { company: "Brightwater Labs", title: "Junior Data Analyst", jd_text: JD("Brightwater Labs", "Junior Data Analyst") })).card;
  await stop();
  {
    const pg = await PGlite.create(path.join(DATA, "pg"), { extensions: { pg_trgm } });
    await pg.query("update cards set decision = 'want', apply_clicked = now() - interval '1 day' where id = $1", [asked]);
    await pg.close();
  }
  await start();
  for (const p of ["/today", "/apply", "/track"]) {
    assert.match(await html(p, "zh"), /data-daily-ask[^>]*>[\s\S]*这个你投了吗？[\s\S]*Brightwater Labs/, `the daily question on ${p}`);
    assert.match(await html(p, "en"), /Did you apply to this one\?/, `the daily question on ${p} (en)`);
  }
  // "Didn't apply": the row stays with its undo; taking it back asks again
  assert.equal((await post("/api/track/ask", { action: "answer", card: asked, applied: false })).status, 200);
  assert.equal((await post("/api/track/ask", { action: "undo_no", card: asked })).status, 200);
  // "Applied" then take it back: the job is asked about again and its tailor task is open again; a second take-back is refused
  assert.equal((await post("/api/track/ask", { action: "answer", card: asked, applied: true })).status, 200);
  assert.ok(!oj("tasks").tasks.some((x) => x.card === asked), "applied: no tailor task");
  assert.equal((await post("/api/track/ask", { action: "undo_yes", card: asked })).status, 200);
  assert.ok(oj("tasks").tasks.some((x) => x.card === asked), "its tailor task is open again");
  assert.equal((await post("/api/track/ask", { action: "undo_yes", card: asked })).status, 409);

  const a = oj("jobs", "add", draft("a.json", { company: "Quillstone Software", title: "Product Analyst", jd_text: JD("Quillstone Software", "Product Analyst") })).card;
  const b = oj("jobs", "add", draft("b.json", { company: "Harborpoint Health", title: "Operations Analyst", jd_text: JD("Harborpoint Health", "Operations Analyst") })).card;
  for (const c of [a, b]) assert.equal((await post(`/api/cards/${c}`, { action: "applied" })).status, 200);
  assert.equal((await post(`/api/track/cards/${b}`, { action: "stage", to: "rejected" })).status, 200);

  let page = await html("/track", "zh");
  assert.match(page, /投递跟进/);
  assert.match(page, /已投 2 个 · 进行中 1 个/);
  assert.match(page, /Quillstone Software/);
  assert.match(page, /让你的 AI 帮你看邮件（可选）/);
  page = await html("/track", "en");
  assert.match(page, /2 applied · 1 still open/);
  assert.match(page, /To follow up/);

  // a suggestion from the AI waits on the page with what it rests on; the navigation counts it
  const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  oj("track", "submit", draft("s.json", [{ card: a, to_stage: "interview", source: "ai_email", summary: "They invite you to a phone interview.", email_subject: "Interview invitation", email_date: day }]));
  page = await html("/track", "zh");
  assert.match(page, /待你确认（1）/);
  assert.match(page, /Interview invitation/);
  assert.match(page, /对，改成面试/);
  assert.match(page, /data-nav-count[^>]*>1</);

  // the to-apply list points to /track instead of listing applied jobs; a job's own page says its stage
  page = await html("/apply", "zh");
  assert.match(page, /已投 2 个，之后的测评、面试、结果在「投递跟进」里记/);
  page = await html(`/apply/${b}`, "en");
  assert.match(page, /Now: Rejected/);
  assert.match(page, /Change it in Applications/);
  // the profile explains email tracking and links to it; the old three choices are gone
  page = await html("/profile", "zh");
  assert.match(page, /怎么做见「投递跟进」页底部/);
  assert.doesNotMatch(page, /name="email_alerts"/);
  await html("/today", "en");
});
