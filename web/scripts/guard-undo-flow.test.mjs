// Taking back a job the AI added, through a real server (its own port, data folder and build folder; invented data): the job is added with
// `node oj.mjs jobs add`, the app makes the resume pack, the form draft and the task by itself, and the user touches nothing: the take-back
// removes all of it, a change of mind puts back every row as it was. When the user changed one word of the resume, the take-back refuses as
// a whole (job and task stay, nothing is half done, "failed", 0 restored) and the record can be taken back later. The database is read
// with the server stopped (the same folder, opened by the test), so the rows are looked at, not guessed.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";

const WEB = path.join(import.meta.dirname, "..");
const OJ = path.join(WEB, "..", "oj.mjs");
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-undo-flow-"));
const MAIL = fs.mkdtempSync(path.join(os.tmpdir(), "oj-undo-mail-"));
process.on("exit", () => { fs.rmSync(DATA, { recursive: true, force: true }); fs.rmSync(MAIL, { recursive: true, force: true }); });

async function freePort() {
  for (let p = 3660 + Math.floor(Math.random() * 10); ; p = 3660 + ((p - 3660 + 1) % 10)) {
    const ok = await new Promise((res) => { const s = net.createServer(); s.once("error", () => res(false)); s.listen(p, "127.0.0.1", () => s.close(() => res(true))); });
    if (ok) return p;
  }
}
const fetch = (url, init = {}) => globalThis.fetch(url, { ...init, headers: { connection: "close", ...(init.headers ?? {}) } });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const write = (name, v) => { const f = path.join(DATA, name); fs.writeFileSync(f, JSON.stringify(v)); return f; };

/** A server on the test's data folder; `stop()` waits until it is gone, so that the test can open the database. */
async function startServer() {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const proc = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
    cwd: WEB, detached: true, stdio: "ignore",
    env: { ...process.env, OJ_DATA_DIR: DATA, OJ_MAIL_DIR: MAIL, OJ_AUTO_REFRESH: "0", OJ_NEXT_DIST: ".next-test-undo-flow", OJ_DEV_TOOLS: "1", PORT: String(port) },
  });
  const exited = new Promise((ok) => proc.once("exit", ok));
  for (let i = 0; i < 180; i++) { if (await fetch(`${base}/api/guard/state`).then((x) => x.ok, () => false)) break; await sleep(1000); }
  const nav = { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate", "sec-fetch-site": "none", accept: "text/html" };
  const cookie = await new Promise((ok, no) => http.get(`${base}/privacy`, { headers: { connection: "close", ...nav } }, (res) => { res.resume(); res.on("end", () => ok((res.headers["set-cookie"] ?? []).find((c) => c.startsWith("oj_page="))?.split(";")[0])); }).on("error", no));
  assert.ok(cookie, "the page cookie");
  const web = (p, init = {}) => fetch(`${base}${p}`, { ...init, headers: { origin: base, "sec-fetch-site": "same-origin", "content-type": "application/json", cookie, ...(init.headers ?? {}) } });
  const oj = (args) => {
    const r = spawnSync(process.execPath, [OJ, ...args, "--json"], { env: { ...process.env, OJ_DATA_DIR: DATA, OJ_MAIL_DIR: MAIL, OJ_URL: base }, encoding: "utf8", timeout: 120_000 });
    let out = null; try { out = JSON.parse(r.stdout); } catch { /* not JSON */ }
    return { code: r.status, out, text: r.stdout + r.stderr };
  };
  const stop = async () => { try { process.kill(-proc.pid, "SIGTERM"); } catch { /* gone */ } await Promise.race([exited, sleep(15_000)]); try { process.kill(-proc.pid, "SIGKILL"); } catch { /* gone */ } await sleep(1500); };
  return { base, web, oj, stop };
}

/** Every row of the tables this is about, as JSON, read with no server running. */
async function rows() {
  const pg = await PGlite.create(path.join(DATA, "pg"), { extensions: { pg_trgm } });
  try {
    const out = {};
    for (const t of ["cards", "tasks", "packs", "form_drafts", "card_updates"])
      out[t] = (await pg.query(`select to_jsonb(t) as r from public.${t} t order by to_jsonb(t)::text`)).rows.map((x) => x.r);
    return out;
  } finally { await pg.close(); }
}
const of = (snap, card) => ({
  cards: snap.cards.filter((c) => c.id === card), tasks: snap.tasks.filter((x) => x.card_id === card), packs: snap.packs.filter((x) => x.card_id === card),
  form_drafts: snap.form_drafts.filter((x) => x.card_id === card), card_updates: snap.card_updates.filter((x) => x.card_id === card),
});
const JD = (c, t) => `Company: ${c}\nTitle: ${t}\n` + `Build weekly reports in SQL as a ${t}. Work with Tableau and Python every day. `.repeat(10);
const addJob = (s, company, title) => {
  const r = s.oj(["jobs", "add", write(`${title.replace(/\W/g, "")}.json`, { company, title, jd_text: JD(company, title) })]);
  assert.equal(r.code, 0, r.text);
  return r.out.card;
};
/** The app has made the pack (the page's download address stops answering "no pack yet"). */
async function waitForPack(s, card) {
  for (let i = 0; i < 120; i++) { const r = await fetch(`${s.base}/api/cards/${card}/pdf`, { redirect: "manual" }); if (r.status !== 303) return; await sleep(1000); }
  assert.fail(`no pack for job ${card}`);
}
const runOf = async (s, action, nth = 0) => {
  const list = await (await fetch(`${s.base}/api/guard/log?days=3650`)).json();
  return list.items.filter((i) => i.action === action)[nth];
};

test("a job the AI added, with what the app made by itself: untouched goes whole, touched stays whole", { timeout: 900_000 }, async () => {
  // 1. the profile and two jobs; the app makes a pack (and a draft and a task) for each
  let s = await startServer();
  assert.equal((await s.web("/api/dev/tools", { method: "POST", body: JSON.stringify({ action: "sample_profile" }) })).status, 200);
  const untouched = addJob(s, "Quillstone Software", "Product Analyst");
  const edited = addJob(s, "Brightline Retail", "Data Analyst");
  await waitForPack(s, untouched); await waitForPack(s, edited);
  await sleep(3000);   // (the draft of the form answers is written a little after the pack)
  // the user changes one word of the resume of the second job
  const edit = await s.web(`/api/cards/${edited}/resume`, { method: "POST", body: JSON.stringify({ edits: [{ group: "experience", g: 0, b: 0, heading: "Reporting", text: "Built weekly reports in SQL for the team." }] }) });
  assert.equal(edit.status, 200, await edit.text());
  await s.stop();
  const A = await rows();
  for (const c of [untouched, edited]) {
    const r = of(A, c);
    assert.equal(r.cards.length, 1); assert.equal(r.tasks.length, 1, "the task the app made"); assert.equal(r.packs.length, 1, "the pack the app made"); assert.equal(r.form_drafts.length, 1, "the draft the app made");
  }
  assert.equal(of(A, untouched).packs[0].version, 1);
  assert.equal(of(A, edited).packs[0].version, 2, "the user's edit is a new version");
  assert.ok(of(A, edited).cards[0].user_touched_at, "and the job is marked as touched");
  assert.equal(of(A, untouched).cards[0].user_touched_at, null, "nobody touched the other");

  // 2. take both back: the untouched job goes with its task, pack and draft; the edited one stays whole, and the answer says failed / 0
  s = await startServer();
  const runU = await runOf(s, "jobs_add", 1), runE = await runOf(s, "jobs_add", 0);   // (newest first)
  assert.ok(runU && runE, "both runs are in the log");
  const jobOfRun = (r) => r.jobId;
  const [ru, re] = jobOfRun(runU) === untouched ? [runU, runE] : [runE, runU];
  assert.equal(jobOfRun(ru), untouched); assert.equal(jobOfRun(re), edited);

  const blocked = await (await s.web(`/api/guard/undo/${re.id}`, { method: "POST" })).json();
  assert.equal(blocked.done, 0, JSON.stringify(blocked));
  assert.ok(blocked.partial.some((p) => p.why === "has_later_work"), JSON.stringify(blocked.partial));
  const line = (await (await s.web("/api/guard/log?days=3650")).json()).items.find((i) => i.targetRun === re.id && i.action === "undo");
  assert.deepEqual([line.result, line.restored, line.why], ["failed", 0, "has_later_work"]);
  assert.ok((await (await s.web("/api/guard/log?days=3650&undoable=1")).json()).items.some((i) => i.id === re.id), "not marked as taken back: it can still be taken back later");

  const gone = await (await s.web(`/api/guard/undo/${ru.id}`, { method: "POST" })).json();
  assert.ok(gone.done >= 1 && gone.partial.length === 0, JSON.stringify(gone));
  assert.equal((await fetch(`${s.base}/api/cards/${untouched}/pdf`, { redirect: "manual" })).status, 303, "the pack is gone");
  await s.stop();
  const B = await rows();
  assert.deepEqual(of(B, untouched), { cards: [], tasks: [], packs: [], form_drafts: [], card_updates: [] }, "job, task, pack and draft are all gone");
  assert.deepEqual(of(B, edited), of(A, edited), "the edited job: every row as it was, nothing half done");

  // 3. a change of mind within twelve seconds puts every row back as it was
  s = await startServer();
  const again = addJob(s, "Cedarpoint Systems", "Operations Analyst");
  await waitForPack(s, again); await sleep(3000);
  await s.stop();
  const C = await rows();
  s = await startServer();
  const runA = await runOf(s, "jobs_add", 0);
  assert.equal(runA.jobId, again);
  const u = await (await s.web(`/api/guard/undo/${runA.id}`, { method: "POST" })).json();
  assert.ok(u.done >= 1 && u.partial.length === 0, JSON.stringify(u));
  const back = await (await s.web(`/api/guard/undo/${runA.id}/cancel`, { method: "POST" })).json();
  assert.ok(back.restored >= 1 && !back.failed, JSON.stringify(back));
  await s.stop();
  assert.deepEqual(await rows(), C, "every row as it was before the take-back, the pack, the draft and the task too");
});
